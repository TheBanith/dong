import type { PoolClient } from "pg";

import { systemClock, type Clock } from "@/adapters/clock";
import { groupInvitationEmail } from "@/adapters/email/templates";
import { withPrivilegedTransaction, withUserTransaction } from "@/db/transactions";
import { t } from "@/i18n";
import { enqueueEmail } from "@/jobs/email-outbox";
import { ApiError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { writeAuditEvent } from "@/modules/groups/audit";
import {
  ADMIN_ROLES,
  findMemberInGroup,
  groupNotFound,
  isUniqueViolation,
  memberNotFound,
  MEMBER_COLUMNS,
  requireRole,
  resolveMembership,
  type MemberRow,
} from "@/modules/groups/membership";
import { normalizeEmail } from "@/modules/auth/validation";
import { aggregateGroupBalances } from "@/modules/balances/service";
import { createNotificationsForEvent } from "@/modules/notifications/service";

import { consumeInvitation, findInvitation, issueInvitation } from "./invitations";

/**
 * Membership service (GRP-2..6): guests, invitations & claim, roles,
 * ownership transfer, deactivation. Group-scoped operations run in the
 * caller's user transaction (RLS, ADR-007) after membership resolution;
 * invitation acceptance is an auth-boundary token flow and runs on the
 * privileged path (the accepting user is not a member yet).
 */

/** CLARIFY C4: at most 50 non-INACTIVE members per group. */
export const MAX_MEMBERS_PER_GROUP = 50;

export interface PublicMember {
  id: string;
  group_id: string;
  user_id: string | null;
  display_name: string;
  member_type: string;
  role: string;
  status: string;
  created_at: string;
}

export function toPublicMember(row: MemberRow): PublicMember {
  // AUTH-6 / P10: member emails are NEVER part of any response — the
  // membership row does not even carry one; only display names are shared.
  return {
    id: row.id,
    group_id: row.group_id,
    user_id: row.user_id,
    display_name: row.display_name,
    member_type: row.member_type,
    role: row.role,
    status: row.status,
    created_at: row.created_at.toISOString(),
  };
}

function appBaseUrl(): string {
  return (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

async function assertMemberCap(client: PoolClient, groupId: string): Promise<void> {
  const { rows } = await client.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM group_members WHERE group_id = $1 AND status <> 'INACTIVE'",
    [groupId],
  );
  if (rows[0].n >= MAX_MEMBERS_PER_GROUP) {
    throw new ApiError("LIMIT_EXCEEDED", t("errors.limitExceeded"), 422);
  }
}

export async function listMembers(userId: string, groupId: string): Promise<PublicMember[]> {
  return withUserTransaction(userId, async (client) => {
    await resolveMembership(client, groupId, userId);
    const { rows } = await client.query<MemberRow>(
      `SELECT ${MEMBER_COLUMNS} FROM group_members WHERE group_id = $1 ORDER BY created_at ASC`,
      [groupId],
    );
    return rows.map(toPublicMember);
  });
}

/** GRP-2: add a guest member (display name only, no account) — Admin+. */
export async function addGuestMember(
  userId: string,
  groupId: string,
  input: { displayName: string },
): Promise<PublicMember> {
  const member = await withUserTransaction(userId, async (client) => {
    const actor = await resolveMembership(client, groupId, userId);
    requireRole(actor, ...ADMIN_ROLES);
    await assertMemberCap(client, groupId);
    let rows: MemberRow[];
    try {
      ({ rows } = await client.query<MemberRow>(
        `INSERT INTO group_members (group_id, user_id, display_name, member_type, role, status)
         VALUES ($1, NULL, $2, 'GUEST', 'MEMBER', 'ACTIVE') RETURNING ${MEMBER_COLUMNS}`,
        [groupId, input.displayName],
      ));
    } catch (err) {
      if (isUniqueViolation(err, "group_members_group_name_unique")) {
        throw new ApiError("MEMBER_NAME_TAKEN", t("errors.memberNameTaken"), 409);
      }
      throw err;
    }
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: actor.id,
      eventType: "MEMBER_ADDED",
      entityType: "member",
      entityId: rows[0].id,
      summary: { display_name: input.displayName },
    });
    return rows[0];
  });
  return toPublicMember(member);
}

/**
 * GRP-3/4: invite a guest member by email. Creates the one-time invitation
 * (7 days) and queues the email through the outbox in the same transaction;
 * the member's status becomes INVITED until the claim.
 */
export async function inviteMember(
  userId: string,
  groupId: string,
  memberId: string,
  input: { email: string },
  clock: Clock = systemClock,
): Promise<{ member: PublicMember; expires_at: string }> {
  const email = normalizeEmail(input.email);
  const result = await withUserTransaction(userId, async (client) => {
    const actor = await resolveMembership(client, groupId, userId);
    requireRole(actor, ...ADMIN_ROLES);
    const target = await findMemberInGroup(client, groupId, memberId);
    if (!target) throw memberNotFound();
    if (target.member_type !== "GUEST" || target.status === "INACTIVE") {
      throw new ApiError("INVITE_NOT_APPLICABLE", t("errors.inviteNotApplicable"), 422);
    }
    const { rows: groupRows } = await client.query<{ name: string }>(
      "SELECT name FROM groups WHERE id = $1",
      [groupId],
    );
    const issued = await issueInvitation(client, {
      groupId,
      memberId: target.id,
      email,
      clock,
    });
    if (target.status === "ACTIVE") {
      await client.query(
        "UPDATE group_members SET status = 'INVITED', updated_at = now() WHERE id = $1",
        [target.id],
      );
      target.status = "INVITED";
    }
    const link = `${appBaseUrl()}/accept-invite?token=${encodeURIComponent(issued.raw)}`;
    await enqueueEmail(client, groupInvitationEmail(email, groupRows[0].name, link));
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: actor.id,
      eventType: "MEMBER_INVITED",
      entityType: "member",
      entityId: target.id,
      summary: { member_id: target.id },
    });
    return { member: target, expiresAt: issued.expiresAt };
  });
  logger.info("member invited", { group_id: groupId, member_id: memberId });
  return { member: toPublicMember(result.member), expires_at: result.expiresAt.toISOString() };
}

export interface InvitationPreview {
  group_id: string;
  group_name: string;
  email: string;
}

/**
 * Public preview behind the invite landing page (seamless invite flow).
 * The one-time token IS the credential (7-day TTL), so an unauthenticated
 * holder may learn the group name and the invited email — no more than the
 * invitation email itself already told them. Runs on the privileged path
 * like acceptance and NEVER consumes the token, so previewing is safe to
 * repeat and the link stays usable until it is accepted or expires.
 */
export async function previewInvitation(
  rawToken: string,
  clock: Clock = systemClock,
): Promise<InvitationPreview> {
  const preview = await withPrivilegedTransaction(async (client) => {
    const invitation = await findInvitation(client, rawToken, clock);
    const { rows } = await client.query<{ id: string; name: string; deleted_at: Date | null }>(
      "SELECT id, name, deleted_at FROM groups WHERE id = $1",
      [invitation.group_id],
    );
    if (rows.length === 0 || rows[0].deleted_at) throw groupNotFound();
    return { group_id: rows[0].id, group_name: rows[0].name, email: invitation.email };
  });
  return preview;
}

/**
 * GRP-5: accept an invitation as the logged-in user.
 * - Invitation bound to a guest member → CLAIM: the same member row gets
 *   the user_id (member_id and history are preserved), type → REGISTERED.
 * - Generic invitation → a new REGISTERED membership is created.
 * - The user already having another membership in the group rejects the
 *   claim (GRP-5) with 409 ALREADY_MEMBER.
 */
export async function acceptInvitation(
  userId: string,
  input: { token: string },
  clock: Clock = systemClock,
): Promise<{ member: PublicMember; group_id: string }> {
  const result = await withPrivilegedTransaction(async (client) => {
    const invitation = await consumeInvitation(client, input.token, clock);

    const { rows: groupRows } = await client.query<{ id: string; deleted_at: Date | null }>(
      "SELECT id, deleted_at FROM groups WHERE id = $1",
      [invitation.group_id],
    );
    if (groupRows.length === 0 || groupRows[0].deleted_at) throw groupNotFound();

    const { rows: existing } = await client.query<MemberRow>(
      `SELECT ${MEMBER_COLUMNS} FROM group_members WHERE group_id = $1 AND user_id = $2`,
      [invitation.group_id, userId],
    );
    if (existing.length > 0 && existing[0].id !== invitation.member_id) {
      throw new ApiError("ALREADY_MEMBER", t("errors.alreadyMember"), 409);
    }

    let member: MemberRow;
    if (invitation.member_id) {
      const target = await findMemberInGroup(client, invitation.group_id, invitation.member_id);
      if (!target) throw memberNotFound();
      if (target.user_id !== null) {
        throw new ApiError("ALREADY_MEMBER", t("errors.alreadyMember"), 409);
      }
      const { rows } = await client.query<MemberRow>(
        `UPDATE group_members
            SET user_id = $2, member_type = 'REGISTERED', status = 'ACTIVE', updated_at = now()
          WHERE id = $1 RETURNING ${MEMBER_COLUMNS}`,
        [target.id, userId],
      );
      member = rows[0];
    } else {
      if (existing.length > 0) {
        throw new ApiError("ALREADY_MEMBER", t("errors.alreadyMember"), 409);
      }
      await assertMemberCap(client, invitation.group_id);
      const { rows: userRows } = await client.query<{ display_name: string }>(
        "SELECT display_name FROM users WHERE id = $1",
        [userId],
      );
      if (userRows.length === 0) {
        throw new ApiError("UNAUTHENTICATED", t("errors.unauthenticated"), 401);
      }
      try {
        const { rows } = await client.query<MemberRow>(
          `INSERT INTO group_members (group_id, user_id, display_name, member_type, role, status)
           VALUES ($1, $2, $3, 'REGISTERED', 'MEMBER', 'ACTIVE') RETURNING ${MEMBER_COLUMNS}`,
          [invitation.group_id, userId, userRows[0].display_name],
        );
        member = rows[0];
      } catch (err) {
        if (isUniqueViolation(err, "group_members_group_user_unique")) {
          throw new ApiError("ALREADY_MEMBER", t("errors.alreadyMember"), 409);
        }
        if (isUniqueViolation(err, "group_members_group_name_unique")) {
          throw new ApiError("MEMBER_NAME_TAKEN", t("errors.memberNameTaken"), 409);
        }
        throw err;
      }
    }

    await writeAuditEvent(client, {
      groupId: invitation.group_id,
      actorUserId: userId,
      actorMemberId: member.id,
      eventType: "MEMBER_CLAIMED",
      entityType: "member",
      entityId: member.id,
      summary: { member_id: member.id, claimed: invitation.member_id !== null },
    });
    // Phase 9 (NTF-1): the in-app MEMBER_INVITED event fires on the claim —
    // the plain invite already reached the invitee by email (that email IS
    // the invitation), so what the group can learn in-app is that the
    // invited member has now joined. Actor = the accepting user, who is
    // excluded from the recipients by the fan-out. Runs on this privileged
    // transaction; a rolled-back claim notifies nobody.
    await createNotificationsForEvent(client, {
      groupId: invitation.group_id,
      actorUserId: userId,
      type: "MEMBER_INVITED",
      payload: { member_id: member.id, member_name: member.display_name },
    });
    return { member, groupId: invitation.group_id };
  });
  logger.info("invitation accepted", { user_id: userId, group_id: result.groupId });
  return { member: toPublicMember(result.member), group_id: result.groupId };
}

/** Role change (Owner only, spec §2). OWNER itself never changes here. */
export async function changeMemberRole(
  userId: string,
  groupId: string,
  memberId: string,
  input: { role: "OWNER" | "ADMIN" | "MEMBER" },
): Promise<PublicMember> {
  const member = await withUserTransaction(userId, async (client) => {
    const actor = await resolveMembership(client, groupId, userId);
    requireRole(actor, "OWNER");
    const target = await findMemberInGroup(client, groupId, memberId);
    if (!target) throw memberNotFound();
    if (target.role === "OWNER" || input.role === "OWNER") {
      // The sole owner cannot be demoted and OWNER is never granted here —
      // ownership moves only through transfer-ownership (spec §2).
      throw new ApiError("OWNER_ROLE_LOCKED", t("errors.ownerRoleLocked"), 422);
    }
    if (target.member_type === "GUEST" && input.role === "ADMIN") {
      throw new ApiError("GUEST_CANNOT_BE_ADMIN", t("errors.guestCannotBeAdmin"), 422);
    }
    if (target.status === "INACTIVE") {
      throw new ApiError("MEMBER_INACTIVE", t("errors.memberInactive"), 422);
    }
    const { rows } = await client.query<MemberRow>(
      `UPDATE group_members SET role = $2, updated_at = now() WHERE id = $1 RETURNING ${MEMBER_COLUMNS}`,
      [target.id, input.role],
    );
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: actor.id,
      eventType: "MEMBER_ROLE_CHANGED",
      entityType: "member",
      entityId: target.id,
      summary: { from: target.role, to: input.role },
    });
    return rows[0];
  });
  return toPublicMember(member);
}

/**
 * Ownership transfer (Owner only): atomic — demote the old owner to ADMIN
 * first, then promote the target, then repoint groups.owner_user_id, all
 * in one transaction (the order also keeps the one-active-owner partial
 * unique index satisfied at every step).
 */
export async function transferOwnership(
  userId: string,
  groupId: string,
  input: { memberId: string },
): Promise<{ group_id: string; owner_member_id: string; previous_owner_member_id: string }> {
  const result = await withUserTransaction(userId, async (client) => {
    const actor = await resolveMembership(client, groupId, userId);
    requireRole(actor, "OWNER");
    const target = await findMemberInGroup(client, groupId, input.memberId);
    if (!target) throw memberNotFound();
    if (
      target.id === actor.id ||
      target.status !== "ACTIVE" ||
      target.member_type !== "REGISTERED" ||
      target.user_id === null
    ) {
      throw new ApiError("INVALID_TRANSFER_TARGET", t("errors.invalidTransferTarget"), 422);
    }
    await client.query(
      "UPDATE group_members SET role = 'ADMIN', updated_at = now() WHERE id = $1",
      [actor.id],
    );
    await client.query(
      "UPDATE group_members SET role = 'OWNER', updated_at = now() WHERE id = $1",
      [target.id],
    );
    await client.query("UPDATE groups SET owner_user_id = $2, updated_at = now() WHERE id = $1", [
      groupId,
      target.user_id,
    ]);
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: actor.id,
      eventType: "OWNERSHIP_TRANSFERRED",
      entityType: "group",
      entityId: groupId,
      summary: { from_member_id: actor.id, to_member_id: target.id },
    });
    return { group_id: groupId, owner_member_id: target.id, previous_owner_member_id: actor.id };
  });
  logger.info("group ownership transferred", { group_id: groupId });
  return result;
}

/**
 * Deactivate a member (Admin+; the Owner can never be deactivated).
 * Phase 4 balance rule (feature 004, T4.4): a member whose computed
 * balance is non-zero cannot be deactivated — 422 MEMBER_HAS_BALANCE with
 * the exact balance in `fields.balance`; the member must settle first.
 * (Recorded tension: docs/spec.md line 30 phrases the rule as "a member
 * with a non-zero balance may only be deactivated, never removed"; the
 * Phase 4 brief's operational rule is implemented here and flagged in
 * PHASE4-REPORT.md for owner ratification.)
 */
export async function deactivateMember(
  userId: string,
  groupId: string,
  memberId: string,
): Promise<PublicMember> {
  const member = await withUserTransaction(userId, async (client) => {
    const actor = await resolveMembership(client, groupId, userId);
    requireRole(actor, ...ADMIN_ROLES);
    const target = await findMemberInGroup(client, groupId, memberId);
    if (!target) throw memberNotFound();
    if (target.role === "OWNER") {
      throw new ApiError("CANNOT_DEACTIVATE_OWNER", t("errors.cannotDeactivateOwner"), 422);
    }
    if (target.status === "INACTIVE") return target; // idempotent
    const { balances } = await aggregateGroupBalances(client, groupId);
    const balance = balances.get(target.id) ?? 0n;
    if (balance !== 0n) {
      throw new ApiError("MEMBER_HAS_BALANCE", t("errors.memberHasBalance"), 422, {
        balance: balance.toString(),
      });
    }
    const { rows } = await client.query<MemberRow>(
      `UPDATE group_members SET status = 'INACTIVE', updated_at = now()
        WHERE id = $1 RETURNING ${MEMBER_COLUMNS}`,
      [target.id],
    );
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: actor.id,
      eventType: "MEMBER_DEACTIVATED",
      entityType: "member",
      entityId: target.id,
      summary: { member_id: target.id },
    });
    return rows[0];
  });
  return toPublicMember(member);
}
