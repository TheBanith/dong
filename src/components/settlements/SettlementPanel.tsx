"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import JalaliDatePicker from "@/components/dates/JalaliDatePicker";
import { useGroupTabs, type SettlementPrefill } from "@/components/groups/group-tabs-context";
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  Field,
  IconCheck,
  IconExchange,
  Input,
  MoneyInput,
  Select,
} from "@/components/ui";
import { t } from "@/i18n";
import { formatToman, normalizeDigits } from "@/lib/digits";
import { fieldErrorMessage, focusFirstFieldError } from "@/lib/field-errors";
import { formatJalaliDate } from "@/lib/jalali";
import type { PublicSettlement } from "@/modules/settlements/service";

export interface PanelMember {
  id: string;
  display_name: string;
  status: string;
}

interface Props {
  groupId: string;
  members: PanelMember[];
  /** member_id → balance (Toman; negative = debtor). */
  balances: { member_id: string; balance: number }[];
  settlements: PublicSettlement[];
  myMemberId: string;
  myRole: string;
  /** Today (YYYY-MM-DD, Asia/Tehran) — the default settlement date. */
  today: string;
}

const EMPTY_FIELD_ERRORS: Record<string, string> = {};

/** Parses a Toman amount typed with Latin/Persian/Arabic digits; null when invalid. */
function parseAmount(raw: string): bigint | null {
  const normalized = normalizeDigits(raw.trim());
  if (!/^\d+$/.test(normalized)) return null;
  try {
    return BigInt(normalized);
  } catch {
    return null;
  }
}

/**
 * Settlements tab of the group page (T5.4/T6.3; Redesign R2; R3: Jalali
 * date picker + Jalali history dates, MoneyInput, field-level errors):
 * the record-settlement form (with the BAL-3 over-debt warning) and the
 * settlements history with void actions. The Simplify-Debts suggestions
 * live in the «بالانس‌ها» tab (SettlementSuggestions); their
 * «ثبت به‌عنوان تسویه» action arrives here as a one-shot prefill through
 * the group-tabs context and is applied on mount. Settlements are
 * immutable — the only mutation offered here is void-with-reason
 * (creator or Admin+).
 */
export default function SettlementPanel({
  groupId,
  members,
  balances,
  settlements,
  myMemberId,
  myRole,
  today,
}: Props) {
  const router = useRouter();
  const tabs = useGroupTabs();
  const formRef = useRef<HTMLFormElement>(null);
  const nameOf = (memberId: string) =>
    members.find((m) => m.id === memberId)?.display_name ?? memberId;
  const balanceOf = (memberId: string) =>
    balances.find((b) => b.member_id === memberId)?.balance ?? 0;
  const adminPlus = myRole === "OWNER" || myRole === "ADMIN";
  // Parties of a NEW settlement must not be INACTIVE (server enforces too).
  const parties = members.filter((m) => m.status !== "INACTIVE");

  const [payerId, setPayerId] = useState("");
  const [receiverId, setReceiverId] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{
    key: string;
    errors: Record<string, string>;
  }>({ key: "", errors: {} });
  const [busy, setBusy] = useState(false);
  const [idemKey, setIdemKey] = useState(() => crypto.randomUUID());

  // Redesign R3: field errors are tagged with a fingerprint of the form
  // state they were produced for and stop applying the moment the user
  // edits (derived state — no clearing effect needed).
  const formKey = JSON.stringify([payerId, receiverId, amount, date, note]);
  const fieldErrors = errorState.key === formKey ? errorState.errors : EMPTY_FIELD_ERRORS;
  function setFieldErrors(errors: Record<string, string>) {
    setErrorState({ key: formKey, errors });
  }

  const parsedAmount = amount ? parseAmount(amount) : null;
  // BAL-3: settling MORE than the current debt is allowed, but warned.
  const payerDebt = payerId ? Math.max(0, -balanceOf(payerId)) : 0;
  const overDebt = parsedAmount !== null && payerId !== "" && parsedAmount > BigInt(payerDebt);

  // Redesign R2: a «ثبت به‌عنوان تسویه» click in the «بالانس‌ها» tab
  // arrives as a context prefill (fresh object per request). Apply it via
  // the render-adjustment pattern — each prefill identity is applied once.
  const prefill = tabs?.settlementPrefill ?? null;
  const [appliedPrefill, setAppliedPrefill] = useState<SettlementPrefill | null>(null);
  if (prefill && prefill !== appliedPrefill) {
    setAppliedPrefill(prefill);
    setPayerId(prefill.from_member_id);
    setReceiverId(prefill.to_member_id);
    setAmount(String(prefill.amount));
    setError(null);
  }
  useEffect(() => {
    if (appliedPrefill) {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [appliedPrefill]);

  // Redesign R3: after a failed submit the first errored field is
  // scrolled into view and focused.
  useEffect(() => {
    focusFirstFieldError(formRef.current, Object.keys(fieldErrors));
  }, [fieldErrors]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Client-side required/format checks land on their fields (R3); the
    // server re-validates everything regardless.
    const clientErrors: Record<string, string> = {};
    if (payerId === "") {
      clientErrors.payer_member_id = fieldErrorMessage("required");
    }
    if (receiverId === "") {
      clientErrors.receiver_member_id = fieldErrorMessage("required");
    }
    if (amount.trim() === "") {
      clientErrors.amount = fieldErrorMessage("required");
    } else if (parseAmount(amount) === null) {
      clientErrors.amount = fieldErrorMessage("amount_invalid");
    }
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      return;
    }
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      const res = await fetch(`/api/v1/groups/${groupId}/settlements`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idemKey },
        body: JSON.stringify({
          payer_member_id: payerId,
          receiver_member_id: receiverId,
          amount,
          settled_on: date || undefined,
          note: note || null,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        const fields = data?.error?.fields as Record<string, string> | undefined;
        if (fields && Object.keys(fields).length > 0) {
          // Settlement body paths are exactly the form's field ids.
          const mapped: Record<string, string> = {};
          let unmapped = false;
          for (const [key, code] of Object.entries(fields)) {
            if (
              ["payer_member_id", "receiver_member_id", "amount", "settled_on", "note"].includes(
                key,
              )
            ) {
              mapped[key] = fieldErrorMessage(code);
            } else {
              unmapped = true;
            }
          }
          setFieldErrors(mapped);
          setError(unmapped ? (data?.error?.message ?? t("common.error")) : null);
        } else {
          setError(data?.error?.message ?? t("common.error"));
        }
        return;
      }
      setAmount("");
      setNote("");
      setIdemKey(crypto.randomUUID());
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <form
        ref={formRef}
        onSubmit={onSubmit}
        noValidate
        className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4 shadow-card"
      >
        <h3 className="text-base font-semibold">{t("settlements.add")}</h3>
        <Field
          label={t("settlements.payer")}
          className="text-sm"
          error={fieldErrors.payer_member_id}
          fieldId="payer_member_id"
        >
          <Select
            className="w-full text-sm"
            value={payerId}
            invalid={!!fieldErrors.payer_member_id}
            onChange={(e) => setPayerId(e.target.value)}
            required
          >
            <option value="" />
            {parties.map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={t("settlements.receiver")}
          className="text-sm"
          error={fieldErrors.receiver_member_id}
          fieldId="receiver_member_id"
        >
          <Select
            className="w-full text-sm"
            value={receiverId}
            invalid={!!fieldErrors.receiver_member_id}
            onChange={(e) => setReceiverId(e.target.value)}
            required
          >
            <option value="" />
            {parties.map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={t("settlements.amount")}
          className="text-sm"
          error={fieldErrors.amount}
          fieldId="amount"
        >
          <MoneyInput
            className="w-full text-sm"
            value={amount}
            invalid={!!fieldErrors.amount}
            onChange={setAmount}
            required
          />
        </Field>
        {overDebt ? (
          <p className="text-sm text-warning">{t("settlements.overDebtWarning")}</p>
        ) : null}
        <Field
          label={t("settlements.date")}
          className="text-sm"
          error={fieldErrors.settled_on}
          fieldId="settled_on"
        >
          <JalaliDatePicker
            className="w-full text-sm"
            value={date}
            onChange={setDate}
            today={today}
            maxDate={today}
            invalid={!!fieldErrors.settled_on}
          />
        </Field>
        <Field
          label={t("settlements.note")}
          className="text-sm"
          error={fieldErrors.note}
          fieldId="note"
        >
          <Input
            className="w-full text-sm"
            value={note}
            invalid={!!fieldErrors.note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
          />
        </Field>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <Button type="submit" className="text-sm" disabled={busy}>
          <IconCheck className="size-4" />
          {t("settlements.submit")}
        </Button>
      </form>

      <section className="flex flex-col gap-3">
        <h3 className="text-base font-semibold">{t("settlements.title")}</h3>
        {settlements.length === 0 ? (
          <EmptyState
            icon={<IconExchange className="size-6" />}
            title={t("settlements.noSettlements")}
            hint={t("settlements.noSettlementsHint")}
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {settlements.map((s) => (
              <li
                key={s.id}
                className="rounded-card border border-border bg-surface px-4 py-3 shadow-card"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex items-center gap-1.5">
                    <Avatar seed={s.payer_member_id} name={nameOf(s.payer_member_id)} size="sm" />
                    {nameOf(s.payer_member_id)} {t("settlements.to")}{" "}
                    <Avatar
                      seed={s.receiver_member_id}
                      name={nameOf(s.receiver_member_id)}
                      size="sm"
                    />
                    {nameOf(s.receiver_member_id)}
                  </span>
                  <span className="text-muted">
                    {formatToman(BigInt(s.amount))} {t("money.toman")} ·{" "}
                    {formatJalaliDate(s.settled_on)}
                  </span>
                  {s.status === "VOIDED" ? <Badge>{t("settlements.statusVoided")}</Badge> : null}
                </div>
                {s.note ? <p className="mt-1 text-sm text-muted">{s.note}</p> : null}
                {s.status === "VOIDED" && s.void_reason ? (
                  <p className="mt-1 text-sm text-muted">
                    {t("settlements.voidReason")}: {s.void_reason}
                  </p>
                ) : null}
                {s.status === "ACTIVE" && (s.created_by_member_id === myMemberId || adminPlus) ? (
                  <VoidSettlementControl groupId={groupId} settlementId={s.id} />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Inline void control: expands to a reason input + confirm (void is the
 *  only permitted mutation of a settlement — financial-rules §7). */
function VoidSettlementControl({
  groupId,
  settlementId,
}: {
  groupId: string;
  settlementId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onVoid() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/groups/${groupId}/settlements/${settlementId}/void`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message ?? t("common.error"));
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="mt-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
          {t("settlements.void")}
        </Button>
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-col gap-2">
      <Field label={t("settlements.voidReason")} className="text-sm">
        <Input
          className="w-full text-sm"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
        />
      </Field>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || reason.trim() === ""}
          onClick={onVoid}
        >
          {t("settlements.voidConfirm")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => setOpen(false)}
        >
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}
