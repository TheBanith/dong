"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { t } from "@/i18n";
import { formatToman, normalizeDigits } from "@/lib/digits";
import type { PublicSettlement } from "@/modules/settlements/service";

export interface PanelMember {
  id: string;
  display_name: string;
  status: string;
}

export interface PanelSuggestion {
  from_member_id: string;
  to_member_id: string;
  amount: number;
}

interface Props {
  groupId: string;
  members: PanelMember[];
  /** member_id → balance (Toman; negative = debtor). */
  balances: { member_id: string; balance: number }[];
  settlements: PublicSettlement[];
  suggestions: PanelSuggestion[];
  myMemberId: string;
  myRole: string;
  /** Today (YYYY-MM-DD, Asia/Tehran) — the default settlement date. */
  today: string;
}

const badge = "rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-700";
const inputCls = "w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm disabled:opacity-50";
const btn = "rounded-lg border border-zinc-300 px-3 py-1 text-sm disabled:opacity-50";
const primaryBtn = "rounded-lg bg-teal-700 px-4 py-2 text-sm text-white disabled:opacity-50";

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
 * Settlements section of the group page (T5.4/T6.3): Simplify-Debts
 * suggestions (display-only, BAL-4) with a «record as settlement» prefill,
 * the record-settlement form (with the BAL-3 over-debt warning), and the
 * settlements history with void actions. Settlements are immutable — the
 * only mutation offered here is void-with-reason (creator or Admin+).
 */
export default function SettlementPanel({
  groupId,
  members,
  balances,
  settlements,
  suggestions,
  myMemberId,
  myRole,
  today,
}: Props) {
  const router = useRouter();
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
  const [busy, setBusy] = useState(false);
  const [idemKey, setIdemKey] = useState(() => crypto.randomUUID());

  const parsedAmount = amount ? parseAmount(amount) : null;
  // BAL-3: settling MORE than the current debt is allowed, but warned.
  const payerDebt = payerId ? Math.max(0, -balanceOf(payerId)) : 0;
  const overDebt = parsedAmount !== null && payerId !== "" && parsedAmount > BigInt(payerDebt);

  function prefill(s: PanelSuggestion) {
    setPayerId(s.from_member_id);
    setReceiverId(s.to_member_id);
    setAmount(String(s.amount));
    setError(null);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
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
        throw new Error(data?.error?.message ?? t("common.error"));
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
      <section className="flex flex-col gap-3">
        <h3 className="text-base font-semibold">{t("settlements.suggestionsTitle")}</h3>
        <p className="text-sm text-zinc-600">{t("settlements.suggestionsHint")}</p>
        {suggestions.length === 0 ? (
          <p className="text-zinc-600">{t("settlements.noSuggestions")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {suggestions.map((s) => (
              <li
                key={`${s.from_member_id}-${s.to_member_id}-${s.amount}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 px-4 py-2"
              >
                <span>
                  {nameOf(s.from_member_id)} {t("settlements.to")} {nameOf(s.to_member_id)}:{" "}
                  {formatToman(BigInt(s.amount))} {t("money.toman")}
                </span>
                <button type="button" className={btn} onClick={() => prefill(s)}>
                  {t("settlements.recordAsSettlement")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <form
        ref={formRef}
        onSubmit={onSubmit}
        className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4"
      >
        <h3 className="text-base font-semibold">{t("settlements.add")}</h3>
        <label className="flex flex-col gap-1 text-sm">
          {t("settlements.payer")}
          <select
            className={inputCls}
            value={payerId}
            onChange={(e) => setPayerId(e.target.value)}
            required
          >
            <option value="" />
            {parties.map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("settlements.receiver")}
          <select
            className={inputCls}
            value={receiverId}
            onChange={(e) => setReceiverId(e.target.value)}
            required
          >
            <option value="" />
            {parties.map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("settlements.amount")}
          <input
            className={inputCls}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="numeric"
            required
          />
        </label>
        {overDebt ? (
          <p className="text-sm text-amber-700">{t("settlements.overDebtWarning")}</p>
        ) : null}
        <label className="flex flex-col gap-1 text-sm">
          {t("settlements.date")}
          <input
            className={inputCls}
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("settlements.note")}
          <input
            className={inputCls}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
          />
        </label>
        {error ? <p className="text-sm text-red-700">{error}</p> : null}
        <button type="submit" className={primaryBtn} disabled={busy}>
          {t("settlements.submit")}
        </button>
      </form>

      <section className="flex flex-col gap-3">
        <h3 className="text-base font-semibold">{t("settlements.title")}</h3>
        {settlements.length === 0 ? (
          <p className="text-zinc-600">{t("settlements.noSettlements")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {settlements.map((s) => (
              <li key={s.id} className="rounded-lg border border-zinc-200 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    {nameOf(s.payer_member_id)} {t("settlements.to")} {nameOf(s.receiver_member_id)}
                  </span>
                  <span className="text-zinc-600">
                    {formatToman(BigInt(s.amount))} {t("money.toman")} ·{" "}
                    <span dir="ltr">{s.settled_on}</span>
                  </span>
                  {s.status === "VOIDED" ? (
                    <span className={badge}>{t("settlements.statusVoided")}</span>
                  ) : null}
                </div>
                {s.note ? <p className="mt-1 text-sm text-zinc-600">{s.note}</p> : null}
                {s.status === "VOIDED" && s.void_reason ? (
                  <p className="mt-1 text-sm text-zinc-600">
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
        <button type="button" className={btn} onClick={() => setOpen(true)}>
          {t("settlements.void")}
        </button>
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-sm">
        {t("settlements.voidReason")}
        <input
          className={inputCls}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
        />
      </label>
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      <div className="flex gap-2">
        <button
          type="button"
          className={btn}
          disabled={busy || reason.trim() === ""}
          onClick={onVoid}
        >
          {t("settlements.voidConfirm")}
        </button>
        <button type="button" className={btn} disabled={busy} onClick={() => setOpen(false)}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}
