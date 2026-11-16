"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { t } from "@/i18n";
import { formatToman, normalizeDigits } from "@/lib/digits";
import { tryParseToman } from "@/modules/expenses/validation";

/**
 * Simple-expense form (T3.9): description, Toman total (Persian digits are
 * accepted and the formatted amount is previewed), Gregorian date input
 * (Jalali conversion is Phase 9 polish), category, multi-payer rows and
 * the four simple split methods with participant checkboxes. Used for both
 * create and edit (edit sends expected_version for optimistic locking).
 * The amount cap is never displayed (EXP-8).
 */

export interface ExpenseFormMember {
  id: string;
  display_name: string;
  status: string;
}

export interface ExpenseFormCategory {
  id: string;
  name: string;
}

export interface ExpenseFormInitial {
  description: string;
  total_amount: number;
  expense_date: string;
  category_id: string | null;
  note: string | null;
  split_method: string;
  payers: { member_id: string; amount: number }[];
  splits: { member_id: string; share_amount: number }[];
}

const METHODS = ["EQUAL", "SHARES", "PERCENT", "EXACT"] as const;
type Method = (typeof METHODS)[number];

const inputCls = "rounded-lg border border-zinc-300 px-3 py-2";
const labelCls = "flex flex-col gap-1";

function methodLabel(method: Method): string {
  if (method === "EQUAL") return t("expenses.methodEqual");
  if (method === "SHARES") return t("expenses.methodShares");
  if (method === "PERCENT") return t("expenses.methodPercent");
  return t("expenses.methodExact");
}

export default function ExpenseForm({
  groupId,
  members,
  categories,
  myMemberId,
  today,
  expenseId,
  currentVersion,
  initial,
}: {
  groupId: string;
  members: ExpenseFormMember[];
  categories: ExpenseFormCategory[];
  myMemberId: string;
  today: string;
  expenseId?: string;
  currentVersion?: number;
  initial?: ExpenseFormInitial;
}) {
  const router = useRouter();
  const editing = expenseId !== undefined;
  const eligible = members.filter((m) => m.status === "ACTIVE" || m.status === "INVITED");
  const memberName = (id: string) => members.find((m) => m.id === id)?.display_name ?? id;

  const [description, setDescription] = useState(initial?.description ?? "");
  const [total, setTotal] = useState(initial ? String(initial.total_amount) : "");
  const [date, setDate] = useState(initial?.expense_date ?? today);
  const [categoryId, setCategoryId] = useState(initial?.category_id ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [method, setMethod] = useState<Method>(
    METHODS.includes(initial?.split_method as Method) ? (initial!.split_method as Method) : "EQUAL",
  );
  const [selected, setSelected] = useState<string[]>(
    initial ? initial.splits.map((s) => s.member_id) : eligible.map((m) => m.id),
  );
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [percents, setPercents] = useState<Record<string, string>>({});
  const [exacts, setExacts] = useState<Record<string, string>>(
    initial?.split_method === "EXACT"
      ? Object.fromEntries(initial.splits.map((s) => [s.member_id, String(s.share_amount)]))
      : {},
  );
  const [payerRows, setPayerRows] = useState<{ memberId: string; amount: string }[]>(
    initial
      ? initial.payers.map((p) => ({ memberId: p.member_id, amount: String(p.amount) }))
      : [{ memberId: myMemberId, amount: "" }],
  );
  const [preview, setPreview] = useState<{ member_id: string; share_amount: number }[] | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const parsedTotal = total ? tryParseToman(total) : null;

  function buildBody() {
    return {
      description,
      total_amount: total,
      expense_date: date,
      category_id: categoryId || null,
      note: note || null,
      split_method: method,
      payers: payerRows.map((r) => ({
        member_id: r.memberId,
        amount: r.amount === "" ? total : r.amount,
      })),
      participants: selected.map((memberId) => {
        if (method === "SHARES") return { member_id: memberId, weight: weights[memberId] ?? "" };
        if (method === "PERCENT")
          return {
            member_id: memberId,
            percent: Number(normalizeDigits(percents[memberId] ?? "")),
          };
        if (method === "EXACT") return { member_id: memberId, amount: exacts[memberId] ?? "" };
        return { member_id: memberId };
      }),
    };
  }

  async function send(
    url: string,
    httpMethod: string,
    body: unknown,
    withKey: boolean,
  ): Promise<Response> {
    return fetch(url, {
      method: httpMethod,
      headers: {
        "Content-Type": "application/json",
        ...(withKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  async function errorFrom(res: Response): Promise<string> {
    const data = await res.json().catch(() => null);
    return data?.error?.message ?? t("common.error");
  }

  async function onPreview(e: React.MouseEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await send(
        `/api/v1/groups/${groupId}/expenses/preview`,
        "POST",
        buildBody(),
        false,
      );
      if (!res.ok) throw new Error(await errorFrom(res));
      const data = await res.json();
      setPreview(data.splits);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = buildBody();
      const res = editing
        ? await send(
            `/api/v1/groups/${groupId}/expenses/${expenseId}`,
            "PUT",
            {
              ...body,
              expected_version: currentVersion,
            },
            true,
          )
        : await send(`/api/v1/groups/${groupId}/expenses`, "POST", body, true);
      if (!res.ok) throw new Error(await errorFrom(res));
      router.push(
        editing ? `/app/groups/${groupId}/expenses/${expenseId}` : `/app/groups/${groupId}`,
      );
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  function toggleParticipant(memberId: string) {
    setSelected((prev) =>
      prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId],
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <label className={labelCls}>
        <span>{t("expenses.description")}</span>
        <input
          type="text"
          required
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className={inputCls}
        />
      </label>

      <label className={labelCls}>
        <span>{t("expenses.amount")}</span>
        <input
          type="text"
          inputMode="numeric"
          required
          value={total}
          onChange={(e) => setTotal(e.target.value)}
          className={inputCls}
        />
        {parsedTotal !== null ? (
          <span className="text-sm text-zinc-600">
            {formatToman(parsedTotal)} {t("money.toman")}
          </span>
        ) : null}
      </label>

      <div className="flex flex-wrap gap-4">
        <label className={labelCls}>
          <span>{t("expenses.date")}</span>
          <input
            type="text"
            required
            placeholder="YYYY-MM-DD"
            dir="ltr"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={inputCls}
          />
        </label>
        <label className={labelCls}>
          <span>{t("expenses.category")}</span>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className={inputCls}
          >
            <option value="">{t("expenses.noCategory")}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className={labelCls}>
        <span>{t("expenses.note")}</span>
        <input
          type="text"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={inputCls}
        />
      </label>

      <fieldset className="flex flex-col gap-2">
        <legend className="font-medium">{t("expenses.payers")}</legend>
        {payerRows.map((row, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <label className={labelCls}>
              <span>{t("expenses.payer")}</span>
              <select
                value={row.memberId}
                onChange={(e) =>
                  setPayerRows((prev) =>
                    prev.map((r, j) => (j === i ? { ...r, memberId: e.target.value } : r)),
                  )
                }
                className={inputCls}
              >
                {eligible.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelCls}>
              <span>{t("expenses.exactAmount")}</span>
              <input
                type="text"
                inputMode="numeric"
                placeholder={total}
                value={row.amount}
                onChange={(e) =>
                  setPayerRows((prev) =>
                    prev.map((r, j) => (j === i ? { ...r, amount: e.target.value } : r)),
                  )
                }
                className={inputCls}
              />
            </label>
            {payerRows.length > 1 ? (
              <button
                type="button"
                className="rounded-lg border border-zinc-300 px-3 py-2 text-sm"
                onClick={() => setPayerRows((prev) => prev.filter((_, j) => j !== i))}
              >
                {t("expenses.remove")}
              </button>
            ) : null}
          </div>
        ))}
        <button
          type="button"
          className="self-start rounded-lg border border-teal-700 px-3 py-1 text-sm text-teal-800"
          onClick={() => setPayerRows((prev) => [...prev, { memberId: myMemberId, amount: "" }])}
        >
          {t("expenses.addPayer")}
        </button>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="font-medium">{t("expenses.splitMethod")}</legend>
        <div className="flex flex-wrap gap-2">
          {METHODS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMethod(m)}
              className={`rounded-lg px-3 py-2 text-sm ${
                method === m ? "bg-teal-700 text-white" : "border border-zinc-300 text-zinc-700"
              }`}
            >
              {methodLabel(m)}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="font-medium">{t("expenses.participants")}</legend>
        {eligible.map((m) => (
          <div key={m.id} className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={selected.includes(m.id)}
                onChange={() => toggleParticipant(m.id)}
              />
              <span>{m.display_name}</span>
            </label>
            {selected.includes(m.id) && method === "SHARES" ? (
              <input
                type="text"
                inputMode="numeric"
                aria-label={t("expenses.weight")}
                placeholder={t("expenses.weight")}
                value={weights[m.id] ?? ""}
                onChange={(e) => setWeights((prev) => ({ ...prev, [m.id]: e.target.value }))}
                className={`${inputCls} w-24`}
              />
            ) : null}
            {selected.includes(m.id) && method === "PERCENT" ? (
              <input
                type="text"
                inputMode="numeric"
                aria-label={t("expenses.percent")}
                placeholder={t("expenses.percent")}
                value={percents[m.id] ?? ""}
                onChange={(e) => setPercents((prev) => ({ ...prev, [m.id]: e.target.value }))}
                className={`${inputCls} w-24`}
              />
            ) : null}
            {selected.includes(m.id) && method === "EXACT" ? (
              <input
                type="text"
                inputMode="numeric"
                aria-label={t("expenses.exactAmount")}
                placeholder={t("expenses.exactAmount")}
                value={exacts[m.id] ?? ""}
                onChange={(e) => setExacts((prev) => ({ ...prev, [m.id]: e.target.value }))}
                className={`${inputCls} w-32`}
              />
            ) : null}
          </div>
        ))}
      </fieldset>

      {preview ? (
        <div className="rounded-lg border border-teal-200 bg-teal-50 p-3">
          <p className="font-medium">{t("expenses.shares")}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {preview.map((s) => (
              <li key={s.member_id} className="flex justify-between">
                <span>{memberName(s.member_id)}</span>
                <span>
                  {formatToman(BigInt(s.share_amount))} {t("money.toman")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {error ? <p className="text-red-700">{error}</p> : null}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onPreview}
          className="rounded-lg border border-teal-700 px-4 py-2 text-teal-800 disabled:opacity-50"
        >
          {t("expenses.preview")}
        </button>
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-teal-700 px-4 py-2 text-white disabled:opacity-50"
        >
          {busy ? t("common.loading") : editing ? t("expenses.saveChanges") : t("expenses.submit")}
        </button>
      </div>
    </form>
  );
}
