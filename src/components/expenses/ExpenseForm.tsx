"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import JalaliDatePicker from "@/components/dates/JalaliDatePicker";
import { Avatar, Button, Field, Input, MoneyInput, Select } from "@/components/ui";
import { t } from "@/i18n";
import { formatToman, normalizeDigits, toFaDigits } from "@/lib/digits";
import { fieldErrorMessage, focusFirstFieldError } from "@/lib/field-errors";
import { addDays, tryParseToman } from "@/modules/expenses/validation";

/**
 * Expense form (T3.9; Redesign R3): description, Toman total, a Jalali
 * date picker (the value stays Gregorian ISO — conversion lives in the
 * picker), category, multi-payer rows and the split methods with
 * participant rows; ITEMIZED mode adds items + adjustments. Used for
 * both create and edit (edit sends expected_version for optimistic
 * locking). The amount cap is never displayed (EXP-8).
 *
 * R3 behaviour:
 * - Money fields are MoneyInputs: grouped Persian digits while typing,
 *   raw digit strings in state and payloads.
 * - The split preview is LIVE: a debounced call to the preview endpoint
 *   (the only place splits are computed — finance stays server-side)
 *   feeds a sticky summary card that also shows arithmetic sum checks
 *   over the user's own inputs (payers vs total, percents vs 100,
 *   exact shares vs total). While the form is incomplete the card says
 *   so; while a refresh is in flight the last numbers are dimmed as
 *   stale rather than presented as current.
 * - Errors land on their fields: client-side validation and the API's
 *   `fields` map both feed per-field messages (Field error lines +
 *   invalid controls), and the first errored field is scrolled into
 *   view and focused. Non-field errors keep the top-level line.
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
  /** Present for ITEMIZED expenses (Phase 7 detail payload). */
  items?: {
    name: string;
    line_total: number;
    quantity: number;
    assignments: { member_id: string; weight: number }[];
  }[];
  adjustments?: {
    type: string;
    mode: string;
    value_permille: number | null;
    value: number | null;
    split_type: string;
  }[];
}

const METHODS = ["EQUAL", "SHARES", "PERCENT", "EXACT", "ITEMIZED"] as const;
type Method = (typeof METHODS)[number];

const ADJUSTMENT_TYPES = ["DISCOUNT", "SERVICE", "TAX", "TIP"] as const;
type AdjustmentType = (typeof ADJUSTMENT_TYPES)[number];

interface ItemRow {
  name: string;
  lineTotal: string;
  quantity: string;
  /** member_id → weight input; presence in the map = assigned. */
  weights: Record<string, string>;
}

interface AdjustmentRow {
  enabled: boolean;
  mode: "PERCENT" | "FIXED";
  /** Percent with up to one decimal ("9.5") or a Toman amount. */
  value: string;
  splitType: "PROPORTIONAL" | "EQUAL";
}

type PreviewStatus = "incomplete" | "loading" | "ok" | "stale" | "error";

const EMPTY_FIELD_ERRORS: Record<string, string> = {};

function methodLabel(method: Method): string {
  if (method === "EQUAL") return t("expenses.methodEqual");
  if (method === "SHARES") return t("expenses.methodShares");
  if (method === "PERCENT") return t("expenses.methodPercent");
  if (method === "EXACT") return t("expenses.methodExact");
  return t("expenses.methodItemized");
}

function adjustmentLabel(type: AdjustmentType): string {
  if (type === "DISCOUNT") return t("expenses.adjDiscount");
  if (type === "SERVICE") return t("expenses.adjService");
  if (type === "TAX") return t("expenses.adjTax");
  return t("expenses.adjTip");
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
  onSuccess,
}: {
  groupId: string;
  members: ExpenseFormMember[];
  categories: ExpenseFormCategory[];
  myMemberId: string;
  today: string;
  expenseId?: string;
  currentVersion?: number;
  /** When given (e.g. the group-page modal), replaces the default
   *  navigate-to-the-group-page success behaviour: the host closes /
   *  refreshes as it sees fit. */
  onSuccess?: () => void;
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
  const [previewData, setPreviewData] = useState<{
    splits: { member_id: string; share_amount: number }[];
    total: number;
    /** Form fingerprint the preview was computed for (see formKey). */
    key: string;
  } | null>(
    initial?.split_method === "ITEMIZED"
      ? { splits: initial.splits, total: initial.total_amount, key: "" }
      : null,
  );
  const [previewError, setPreviewError] = useState<{ message: string; key: string } | null>(null);
  const [itemRows, setItemRows] = useState<ItemRow[]>(
    initial?.split_method === "ITEMIZED" && initial.items
      ? initial.items.map((item) => ({
          name: item.name,
          lineTotal: String(item.line_total),
          quantity: String(item.quantity),
          weights: Object.fromEntries(item.assignments.map((a) => [a.member_id, String(a.weight)])),
        }))
      : [{ name: "", lineTotal: "", quantity: "1", weights: {} }],
  );
  const [adjRows, setAdjRows] = useState<Record<AdjustmentType, AdjustmentRow>>(() => {
    const rows = Object.fromEntries(
      ADJUSTMENT_TYPES.map((type) => [
        type,
        { enabled: false, mode: "PERCENT", value: "", splitType: "PROPORTIONAL" },
      ]),
    ) as Record<AdjustmentType, AdjustmentRow>;
    if (initial?.split_method === "ITEMIZED" && initial.adjustments) {
      for (const adj of initial.adjustments) {
        const type = adj.type as AdjustmentType;
        if (!ADJUSTMENT_TYPES.includes(type)) continue;
        rows[type] = {
          enabled: true,
          mode: adj.mode === "FIXED" ? "FIXED" : "PERCENT",
          value:
            adj.mode === "FIXED" ? String(adj.value ?? "") : String((adj.value_permille ?? 0) / 10),
          splitType: adj.split_type === "EQUAL" ? "EQUAL" : "PROPORTIONAL",
        };
      }
    }
    return rows;
  });
  const [error, setError] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{
    key: string;
    errors: Record<string, string>;
  }>({ key: "", errors: {} });
  const [busy, setBusy] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const formRef = useRef<HTMLFormElement>(null);
  const previewSeq = useRef(0);

  /**
   * Fingerprint of everything that shapes the submitted body. Field
   * errors and preview results are tagged with the fingerprint they were
   * produced for and stop applying the moment the user edits — derived
   * state, so no effect has to "clear" anything.
   */
  const formKey = JSON.stringify([
    description,
    total,
    date,
    categoryId,
    note,
    method,
    selected,
    weights,
    percents,
    exacts,
    payerRows,
    itemRows,
    adjRows,
  ]);
  const fieldErrors = errorState.key === formKey ? errorState.errors : EMPTY_FIELD_ERRORS;
  function setFieldErrors(errors: Record<string, string>) {
    setErrorState({ key: formKey, errors });
  }
  const previewTotal = previewData?.total ?? null;
  const preview = previewData?.splits ?? null;

  const parsedTotal = total ? tryParseToman(total) : null;

  function buildBody() {
    if (method === "ITEMIZED") return buildItemizedBody();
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

  /** ITEMIZED body: no total (the server computes it) and no participants
   *  (they are the union of item assignees). An empty single-payer amount
   *  is filled with the last previewed/computed total when known. */
  function buildItemizedBody(payerTotal?: number, forPreview = false) {
    const fill = payerTotal ?? previewTotal;
    return {
      description,
      expense_date: date,
      category_id: categoryId || null,
      note: note || null,
      split_method: "ITEMIZED",
      payers: payerRows.map((r) => ({
        member_id: r.memberId,
        // Preview never checks payer sums, so an unknown amount is sent
        // as a placeholder there; submits always carry the real total.
        amount:
          r.amount === "" ? (fill !== null ? String(fill) : forPreview ? "1" : r.amount) : r.amount,
      })),
      items: itemRows.map((item) => ({
        name: item.name,
        line_total: item.lineTotal,
        quantity: Number(normalizeDigits(item.quantity || "1")),
        assignments: Object.entries(item.weights).map(([memberId, weight]) => ({
          member_id: memberId,
          weight,
        })),
      })),
      adjustments: ADJUSTMENT_TYPES.filter((type) => adjRows[type].enabled).map((type) => {
        const row = adjRows[type];
        return row.mode === "PERCENT"
          ? {
              type,
              mode: "PERCENT",
              // Percent with one decimal → permille (×10), half-up.
              value_permille: Math.round(Number(normalizeDigits(row.value || "0")) * 10),
              split_type: row.splitType,
            }
          : { type, mode: "FIXED", value: row.value, split_type: row.splitType };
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

  async function fetchPreviewTotal(): Promise<number> {
    const res = await send(
      `/api/v1/groups/${groupId}/expenses/preview`,
      "POST",
      buildItemizedBody(undefined, true),
      false,
    );
    if (!res.ok) throw new Error(await errorFrom(res));
    const data = await res.json();
    setPreviewData({ splits: data.splits, total: data.total_amount, key: formKey });
    setPreviewError(null);
    return data.total_amount as number;
  }

  /**
   * The body for the LIVE preview, or null when the form state is locally
   * incomplete/invalid (empty description, unparseable amounts, missing
   * per-method inputs…) — in that case no request is fired and the
   * summary card shows its incomplete state instead of stale numbers.
   * Shape checks only: every split/total figure still comes from the
   * server's preview endpoint.
   */
  function previewBody(): unknown | null {
    if (description.trim() === "") return null;
    if (payerRows.some((r) => r.amount.trim() !== "" && tryParseToman(r.amount) === null)) {
      return null;
    }
    if (method === "ITEMIZED") {
      for (const item of itemRows) {
        if (item.name.trim() === "") return null;
        if (tryParseToman(item.lineTotal) === null) return null;
        const q = item.quantity.trim() === "" ? 1 : Number(normalizeDigits(item.quantity));
        if (!Number.isInteger(q) || q < 1) return null;
        const assigned = Object.values(item.weights);
        if (assigned.length === 0) return null;
        if (assigned.some((w) => tryParseToman(w) === null)) return null;
      }
      for (const type of ADJUSTMENT_TYPES) {
        const row = adjRows[type];
        if (!row.enabled) continue;
        if (row.mode === "FIXED" && tryParseToman(row.value) === null) return null;
        if (
          row.mode === "PERCENT" &&
          row.value.trim() !== "" &&
          !Number.isFinite(Number(normalizeDigits(row.value)))
        ) {
          return null;
        }
      }
      return buildItemizedBody(undefined, true);
    }
    if (tryParseToman(total) === null) return null;
    if (selected.length === 0) return null;
    if (method === "SHARES" && selected.some((m) => tryParseToman(weights[m] ?? "") === null)) {
      return null;
    }
    if (
      method === "PERCENT" &&
      selected.some((m) => {
        const p = percents[m] ?? "";
        return p.trim() === "" || !Number.isFinite(Number(normalizeDigits(p)));
      })
    ) {
      return null;
    }
    if (method === "EXACT" && selected.some((m) => tryParseToman(exacts[m] ?? "") === null)) {
      return null;
    }
    return buildBody();
  }

  // Live preview: debounce ~400ms after the last edit (formKey changes
  // with every edit). Results are tagged with the fingerprint they were
  // computed for; a sequence guard keeps a slow earlier response from
  // overwriting a newer one. All setState happens in the async callback.
  useEffect(() => {
    const body = previewBody();
    if (body === null) return;
    const key = formKey;
    const seq = ++previewSeq.current;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await send(`/api/v1/groups/${groupId}/expenses/preview`, "POST", body, false);
          if (!res.ok) throw new Error(await errorFrom(res));
          const data = await res.json();
          if (seq !== previewSeq.current) return;
          setPreviewData({ splits: data.splits, total: data.total_amount, key });
          setPreviewError(null);
        } catch (err) {
          if (seq !== previewSeq.current) return;
          setPreviewError({
            message: err instanceof Error ? err.message : t("common.error"),
            key,
          });
        }
      })();
    }, 400);
    return () => clearTimeout(timer);
    // formKey is the trigger; the helpers read the same state at call time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formKey]);

  // After a failed submit, land the user on the first field to fix.
  useEffect(() => {
    focusFirstFieldError(formRef.current, Object.keys(fieldErrors));
  }, [fieldErrors]);

  /** Client-side required/format validation — the same shapes the API
   *  enforces, reported on their fields instead of one bottom line. */
  function validateClient(): Record<string, string> {
    const errs: Record<string, string> = {};
    const required = fieldErrorMessage("required");
    if (description.trim() === "") {
      errs.description = fieldErrorMessage("description_required");
    }
    const seenPayers = new Set<string>();
    payerRows.forEach((row, i) => {
      if (seenPayers.has(row.memberId)) {
        errs.payers = fieldErrorMessage("duplicate_payer");
      }
      seenPayers.add(row.memberId);
      if (row.amount.trim() !== "" && tryParseToman(row.amount) === null) {
        errs[`payer:${i}:amount`] = fieldErrorMessage("amount_invalid");
      }
    });
    if (method !== "ITEMIZED") {
      if (total.trim() === "") {
        errs.total_amount = fieldErrorMessage("total_required");
      } else if (tryParseToman(total) === null) {
        errs.total_amount = fieldErrorMessage("amount_invalid");
      }
      if (selected.length === 0) {
        errs.participants = fieldErrorMessage("participants_required");
      }
      for (const memberId of selected) {
        if (method === "SHARES") {
          const w = weights[memberId] ?? "";
          if (w.trim() === "") errs[`participant:${memberId}:weight`] = required;
          else if (tryParseToman(w) === null) {
            errs[`participant:${memberId}:weight`] = fieldErrorMessage("amount_invalid");
          }
        } else if (method === "PERCENT") {
          const p = percents[memberId] ?? "";
          if (p.trim() === "") errs[`participant:${memberId}:percent`] = required;
          else if (!Number.isFinite(Number(normalizeDigits(p)))) {
            errs[`participant:${memberId}:percent`] = fieldErrorMessage("percent_invalid");
          }
        } else if (method === "EXACT") {
          const a = exacts[memberId] ?? "";
          if (a.trim() === "") errs[`participant:${memberId}:amount`] = required;
          else if (tryParseToman(a) === null) {
            errs[`participant:${memberId}:amount`] = fieldErrorMessage("amount_invalid");
          }
        }
      }
    } else {
      itemRows.forEach((item, i) => {
        if (item.name.trim() === "") {
          errs[`item:${i}:name`] = fieldErrorMessage("item_name_required");
        }
        if (item.lineTotal.trim() === "") {
          errs[`item:${i}:line_total`] = required;
        } else if (tryParseToman(item.lineTotal) === null) {
          errs[`item:${i}:line_total`] = fieldErrorMessage("amount_invalid");
        }
        const q = item.quantity.trim() === "" ? 1 : Number(normalizeDigits(item.quantity));
        if (!Number.isInteger(q) || q < 1) {
          errs[`item:${i}:quantity`] = fieldErrorMessage("quantity_invalid");
        }
        const assigned = Object.entries(item.weights);
        if (assigned.length === 0) {
          errs[`item:${i}:assignments`] = fieldErrorMessage("assignments_required");
        }
        for (const [memberId, w] of assigned) {
          if (w.trim() === "" || tryParseToman(w) === null) {
            errs[`item:${i}:assignment:${memberId}`] = fieldErrorMessage("amount_invalid");
          }
        }
      });
      for (const type of ADJUSTMENT_TYPES) {
        const row = adjRows[type];
        if (!row.enabled) continue;
        if (row.mode === "FIXED") {
          if (row.value.trim() === "") errs[`adjustment:${type}:value`] = required;
          else if (tryParseToman(row.value) === null) {
            errs[`adjustment:${type}:value`] = fieldErrorMessage("amount_invalid");
          }
        } else if (
          row.value.trim() !== "" &&
          !Number.isFinite(Number(normalizeDigits(row.value)))
        ) {
          errs[`adjustment:${type}:value`] = fieldErrorMessage("percent_invalid");
        }
      }
    }
    return errs;
  }

  /**
   * Maps the API error `fields` (body paths → codes) onto this form's
   * field ids, using the same state the submitted body was built from
   * (participant/assignment indices resolve through the sent order).
   * Returns the mapped messages plus whether anything could not be
   * placed on a field (then the top-level message is shown too).
   */
  function mapApiFields(fields: Record<string, string>): {
    mapped: Record<string, string>;
    unmapped: boolean;
  } {
    const mapped: Record<string, string> = {};
    let unmapped = false;
    const enabledAdjTypes = ADJUSTMENT_TYPES.filter((type) => adjRows[type].enabled);
    for (const [path, code] of Object.entries(fields)) {
      const message = fieldErrorMessage(code);
      const parts = path.split(".");
      const [head, a, b] = parts;
      if (parts.length === 1) {
        if (["description", "total_amount", "expense_date", "category_id", "note"].includes(head)) {
          mapped[head] = message;
        } else if (head === "payers" || head === "participants" || head === "items") {
          mapped[head] = message;
        } else {
          unmapped = true;
        }
      } else if (head === "payers" && parts.length === 3) {
        mapped[`payer:${a}:${b}`] = message;
      } else if (head === "participants" && parts.length === 3) {
        const memberId = selected[Number(a)];
        if (memberId) mapped[`participant:${memberId}:${b}`] = message;
        else unmapped = true;
      } else if (head === "items" && parts.length === 3) {
        mapped[`item:${a}:${b}`] = message;
      } else if (head === "items" && parts.length === 5 && b === "assignments") {
        const memberId = Object.keys(itemRows[Number(a)]?.weights ?? {})[Number(parts[3])];
        if (memberId) mapped[`item:${a}:assignment:${memberId}`] = message;
        else unmapped = true;
      } else if (head === "adjustments" && parts.length === 3) {
        const type = enabledAdjTypes[Number(a)];
        if (type) mapped[`adjustment:${type}:value`] = message;
        else unmapped = true;
      } else {
        unmapped = true;
      }
    }
    return { mapped, unmapped };
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clientErrors = validateClient();
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      return;
    }
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      let body = buildBody();
      if (method === "ITEMIZED" && payerRows.some((r) => r.amount === "")) {
        // The payer sum must equal the server-computed total: fetch it
        // first. A single empty payer is auto-filled; with several payer
        // rows the amounts must be typed explicitly.
        if (payerRows.length > 1) throw new Error(t("expenses.payers"));
        const computed = await fetchPreviewTotal();
        body = buildItemizedBody(computed);
      }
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
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        const fields = data?.error?.fields as Record<string, string> | undefined;
        if (fields && Object.keys(fields).length > 0) {
          const { mapped, unmapped } = mapApiFields(fields);
          setFieldErrors(mapped);
          setError(unmapped ? (data?.error?.message ?? t("common.error")) : null);
        } else {
          setError(data?.error?.message ?? t("common.error"));
        }
        return;
      }
      if (onSuccess) {
        onSuccess();
      } else {
        router.push(
          editing ? `/app/groups/${groupId}/expenses/${expenseId}` : `/app/groups/${groupId}`,
        );
        router.refresh();
      }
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

  // --- Live sum checks (arithmetic over the user's own inputs only) ---
  const effectiveTotal: bigint | null =
    method === "ITEMIZED" ? (previewTotal !== null ? BigInt(previewTotal) : null) : parsedTotal;
  let payersSum: bigint | null = 0n;
  for (const row of payerRows) {
    if (payersSum === null) break;
    if (row.amount.trim() === "") {
      // An empty payer amount stands for the (effective) total itself.
      if (effectiveTotal === null) payersSum = null;
      else payersSum += effectiveTotal;
    } else {
      const v = tryParseToman(row.amount);
      if (v === null) payersSum = null;
      else payersSum += v;
    }
  }
  const percentSum =
    method === "PERCENT"
      ? selected.reduce((acc, memberId) => {
          const n = Number(normalizeDigits(percents[memberId] ?? ""));
          return acc + (Number.isFinite(n) ? n : 0);
        }, 0)
      : null;
  let exactSum: bigint | null = null;
  if (method === "EXACT") {
    exactSum = 0n;
    for (const memberId of selected) {
      const raw = exacts[memberId] ?? "";
      if (raw.trim() === "") continue;
      const v = tryParseToman(raw);
      if (v === null) {
        exactSum = null;
        break;
      }
      exactSum += v;
    }
  }

  function sumCheckLine(label: string, sum: bigint, totalValue: bigint) {
    const diff = sum - totalValue;
    return (
      <p className={`text-sm ${diff === 0n ? "text-success" : "text-warning"}`}>
        {label}: {formatToman(sum)} {t("money.toman")}
        {diff === 0n ? (
          <> — {t("expenses.sumOk")}</>
        ) : (
          <>
            {" "}
            — {diff < 0n ? t("expenses.sumUnder") : t("expenses.sumOver")}:{" "}
            {formatToman(diff < 0n ? -diff : diff)} {t("money.toman")}
          </>
        )}
      </p>
    );
  }

  // Derived preview status: a result counts as current only when its
  // fingerprint matches the live form state; an older result is stale.
  const previewStatus: PreviewStatus =
    previewBody() === null
      ? "incomplete"
      : previewError && previewError.key === formKey
        ? "error"
        : previewData && previewData.key === formKey
          ? "ok"
          : previewData
            ? "stale"
            : "loading";
  const stale = previewStatus === "stale" || previewStatus === "loading";

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="space-y-4">
      <Field
        label={t("expenses.description")}
        error={fieldErrors.description}
        fieldId="description"
      >
        <Input
          type="text"
          required
          invalid={!!fieldErrors.description}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>

      {method !== "ITEMIZED" ? (
        <Field label={t("expenses.amount")} error={fieldErrors.total_amount} fieldId="total_amount">
          <MoneyInput
            required
            invalid={!!fieldErrors.total_amount}
            value={total}
            onChange={setTotal}
          />
          {parsedTotal !== null ? (
            <span className="text-sm text-muted">
              {formatToman(parsedTotal)} {t("money.toman")}
            </span>
          ) : null}
        </Field>
      ) : previewTotal !== null ? (
        <p className="text-sm text-muted">
          {t("expenses.computedTotal")}: {formatToman(BigInt(previewTotal))} {t("money.toman")}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-4">
        <Field label={t("expenses.date")} error={fieldErrors.expense_date} fieldId="expense_date">
          <JalaliDatePicker
            value={date}
            onChange={setDate}
            today={today}
            maxDate={addDays(today, 1)}
            invalid={!!fieldErrors.expense_date}
          />
        </Field>
        <Field label={t("expenses.category")} error={fieldErrors.category_id} fieldId="category_id">
          <Select
            value={categoryId}
            invalid={!!fieldErrors.category_id}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">{t("expenses.noCategory")}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <Field label={t("expenses.note")} error={fieldErrors.note} fieldId="note">
        <Input
          type="text"
          maxLength={500}
          invalid={!!fieldErrors.note}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>

      <fieldset className="flex flex-col gap-2" data-field-id="payers">
        <legend className="font-medium">{t("expenses.payers")}</legend>
        {fieldErrors.payers ? (
          <p role="alert" className="text-sm text-danger">
            {fieldErrors.payers}
          </p>
        ) : null}
        {payerRows.map((row, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <Field
              label={t("expenses.payer")}
              error={fieldErrors[`payer:${i}:member_id`]}
              fieldId={`payer:${i}:member_id`}
            >
              <Select
                value={row.memberId}
                invalid={!!fieldErrors[`payer:${i}:member_id`]}
                onChange={(e) =>
                  setPayerRows((prev) =>
                    prev.map((r, j) => (j === i ? { ...r, memberId: e.target.value } : r)),
                  )
                }
              >
                {eligible.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={t("expenses.exactAmount")}
              error={fieldErrors[`payer:${i}:amount`]}
              fieldId={`payer:${i}:amount`}
            >
              <MoneyInput
                invalid={!!fieldErrors[`payer:${i}:amount`]}
                placeholder={
                  method === "ITEMIZED"
                    ? previewTotal !== null
                      ? formatToman(BigInt(previewTotal))
                      : ""
                    : parsedTotal !== null
                      ? formatToman(parsedTotal)
                      : ""
                }
                value={row.amount}
                onChange={(raw) =>
                  setPayerRows((prev) => prev.map((r, j) => (j === i ? { ...r, amount: raw } : r)))
                }
              />
            </Field>
            {payerRows.length > 1 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPayerRows((prev) => prev.filter((_, j) => j !== i))}
              >
                {t("expenses.remove")}
              </Button>
            ) : null}
          </div>
        ))}
        <Button
          type="button"
          variant="outlineAccent"
          size="sm"
          className="self-start"
          onClick={() => setPayerRows((prev) => [...prev, { memberId: myMemberId, amount: "" }])}
        >
          {t("expenses.addPayer")}
        </Button>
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
                method === m ? "bg-accent-strong text-on-accent" : "border border-border text-muted"
              }`}
            >
              {methodLabel(m)}
            </button>
          ))}
        </div>
      </fieldset>

      {method === "ITEMIZED" ? (
        <>
          <fieldset className="flex flex-col gap-3" data-field-id="items">
            <legend className="font-medium">{t("expenses.items")}</legend>
            {fieldErrors.items ? (
              <p role="alert" className="text-sm text-danger">
                {fieldErrors.items}
              </p>
            ) : null}
            {itemRows.map((item, i) => (
              <div
                key={i}
                className="flex flex-col gap-2 rounded-card border border-border bg-surface p-3 shadow-card"
              >
                <div className="flex flex-wrap items-end gap-2">
                  <Field
                    label={t("expenses.itemName")}
                    error={fieldErrors[`item:${i}:name`]}
                    fieldId={`item:${i}:name`}
                  >
                    <Input
                      type="text"
                      required
                      invalid={!!fieldErrors[`item:${i}:name`]}
                      value={item.name}
                      onChange={(e) =>
                        setItemRows((prev) =>
                          prev.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)),
                        )
                      }
                    />
                  </Field>
                  <Field
                    label={t("expenses.lineTotal")}
                    error={fieldErrors[`item:${i}:line_total`]}
                    fieldId={`item:${i}:line_total`}
                  >
                    <MoneyInput
                      required
                      invalid={!!fieldErrors[`item:${i}:line_total`]}
                      value={item.lineTotal}
                      onChange={(raw) =>
                        setItemRows((prev) =>
                          prev.map((r, j) => (j === i ? { ...r, lineTotal: raw } : r)),
                        )
                      }
                      className="w-32"
                    />
                  </Field>
                  <Field
                    label={t("expenses.quantity")}
                    error={fieldErrors[`item:${i}:quantity`]}
                    fieldId={`item:${i}:quantity`}
                  >
                    <Input
                      type="text"
                      inputMode="numeric"
                      invalid={!!fieldErrors[`item:${i}:quantity`]}
                      value={item.quantity}
                      onChange={(e) =>
                        setItemRows((prev) =>
                          prev.map((r, j) => (j === i ? { ...r, quantity: e.target.value } : r)),
                        )
                      }
                      className="w-20"
                    />
                  </Field>
                  {itemRows.length > 1 ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setItemRows((prev) => prev.filter((_, j) => j !== i))}
                    >
                      {t("expenses.remove")}
                    </Button>
                  ) : null}
                </div>
                <div className="flex flex-col gap-1" data-field-id={`item:${i}:assignments`}>
                  <span className="text-sm text-muted">{t("expenses.consumers")}</span>
                  {fieldErrors[`item:${i}:assignments`] ? (
                    <span role="alert" className="text-sm text-danger">
                      {fieldErrors[`item:${i}:assignments`]}
                    </span>
                  ) : null}
                  {eligible.map((m) => (
                    <div key={m.id} className="flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          className="accent-accent"
                          checked={m.id in item.weights}
                          onChange={() =>
                            setItemRows((prev) =>
                              prev.map((r, j) => {
                                if (j !== i) return r;
                                const next = { ...r.weights };
                                if (m.id in next) delete next[m.id];
                                else next[m.id] = "1";
                                return { ...r, weights: next };
                              }),
                            )
                          }
                        />
                        <span>{m.display_name}</span>
                      </label>
                      {m.id in item.weights ? (
                        <span
                          className="flex flex-col gap-1"
                          data-field-id={`item:${i}:assignment:${m.id}`}
                        >
                          <Input
                            type="text"
                            inputMode="numeric"
                            aria-label={t("expenses.weight")}
                            placeholder={t("expenses.weight")}
                            invalid={!!fieldErrors[`item:${i}:assignment:${m.id}`]}
                            value={item.weights[m.id]}
                            onChange={(e) =>
                              setItemRows((prev) =>
                                prev.map((r, j) =>
                                  j === i
                                    ? { ...r, weights: { ...r.weights, [m.id]: e.target.value } }
                                    : r,
                                ),
                              )
                            }
                            className="w-24"
                          />
                          {fieldErrors[`item:${i}:assignment:${m.id}`] ? (
                            <span role="alert" className="text-sm text-danger">
                              {fieldErrors[`item:${i}:assignment:${m.id}`]}
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="outlineAccent"
              size="sm"
              className="self-start"
              onClick={() =>
                setItemRows((prev) => [
                  ...prev,
                  { name: "", lineTotal: "", quantity: "1", weights: {} },
                ])
              }
            >
              {t("expenses.addItem")}
            </Button>
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="font-medium">{t("expenses.adjustments")}</legend>
            {ADJUSTMENT_TYPES.map((type) => {
              const row = adjRows[type];
              return (
                <div key={type} className="flex flex-wrap items-end gap-2">
                  <label className="flex items-center gap-2 pb-2">
                    <input
                      type="checkbox"
                      className="accent-accent"
                      checked={row.enabled}
                      onChange={() =>
                        setAdjRows((prev) => ({
                          ...prev,
                          [type]: { ...prev[type], enabled: !prev[type].enabled },
                        }))
                      }
                    />
                    <span>{adjustmentLabel(type)}</span>
                  </label>
                  {row.enabled ? (
                    <>
                      <Field
                        label={
                          <>
                            {t("expenses.modePercent")} / {t("expenses.modeFixed")}
                          </>
                        }
                      >
                        <Select
                          value={row.mode}
                          onChange={(e) =>
                            setAdjRows((prev) => ({
                              ...prev,
                              [type]: {
                                ...prev[type],
                                mode: e.target.value as AdjustmentRow["mode"],
                              },
                            }))
                          }
                        >
                          <option value="PERCENT">{t("expenses.modePercent")}</option>
                          <option value="FIXED">{t("expenses.modeFixed")}</option>
                        </Select>
                      </Field>
                      <Field
                        label={
                          row.mode === "PERCENT" ? t("expenses.percent") : t("expenses.exactAmount")
                        }
                        error={fieldErrors[`adjustment:${type}:value`]}
                        fieldId={`adjustment:${type}:value`}
                      >
                        {row.mode === "FIXED" ? (
                          <MoneyInput
                            invalid={!!fieldErrors[`adjustment:${type}:value`]}
                            value={row.value}
                            onChange={(raw) =>
                              setAdjRows((prev) => ({
                                ...prev,
                                [type]: { ...prev[type], value: raw },
                              }))
                            }
                            className="w-28"
                          />
                        ) : (
                          <Input
                            type="text"
                            inputMode="decimal"
                            invalid={!!fieldErrors[`adjustment:${type}:value`]}
                            value={row.value}
                            onChange={(e) =>
                              setAdjRows((prev) => ({
                                ...prev,
                                [type]: { ...prev[type], value: e.target.value },
                              }))
                            }
                            className="w-28"
                          />
                        )}
                      </Field>
                      <Field
                        label={
                          <>
                            {t("expenses.splitProportional")} / {t("expenses.splitEqual")}
                          </>
                        }
                      >
                        <Select
                          value={row.splitType}
                          onChange={(e) =>
                            setAdjRows((prev) => ({
                              ...prev,
                              [type]: {
                                ...prev[type],
                                splitType: e.target.value as AdjustmentRow["splitType"],
                              },
                            }))
                          }
                        >
                          <option value="PROPORTIONAL">{t("expenses.splitProportional")}</option>
                          <option value="EQUAL">{t("expenses.splitEqual")}</option>
                        </Select>
                      </Field>
                    </>
                  ) : null}
                </div>
              );
            })}
          </fieldset>
        </>
      ) : (
        <fieldset className="flex flex-col gap-2" data-field-id="participants">
          <legend className="font-medium">{t("expenses.participants")}</legend>
          {fieldErrors.participants ? (
            <p role="alert" className="text-sm text-danger">
              {fieldErrors.participants}
            </p>
          ) : null}
          {eligible.map((m) => {
            const kind =
              method === "SHARES"
                ? "weight"
                : method === "PERCENT"
                  ? "percent"
                  : method === "EXACT"
                    ? "amount"
                    : null;
            const rowError = kind ? fieldErrors[`participant:${m.id}:${kind}`] : undefined;
            return (
              <div key={m.id} className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="accent-accent"
                    checked={selected.includes(m.id)}
                    onChange={() => toggleParticipant(m.id)}
                  />
                  <span>{m.display_name}</span>
                </label>
                {selected.includes(m.id) && method === "SHARES" ? (
                  <span
                    className="flex flex-col gap-1"
                    data-field-id={`participant:${m.id}:weight`}
                  >
                    <Input
                      type="text"
                      inputMode="numeric"
                      aria-label={t("expenses.weight")}
                      placeholder={t("expenses.weight")}
                      invalid={!!rowError}
                      value={weights[m.id] ?? ""}
                      onChange={(e) => setWeights((prev) => ({ ...prev, [m.id]: e.target.value }))}
                      className="w-24"
                    />
                    {rowError ? (
                      <span role="alert" className="text-sm text-danger">
                        {rowError}
                      </span>
                    ) : null}
                  </span>
                ) : null}
                {selected.includes(m.id) && method === "PERCENT" ? (
                  <span
                    className="flex flex-col gap-1"
                    data-field-id={`participant:${m.id}:percent`}
                  >
                    <Input
                      type="text"
                      inputMode="numeric"
                      aria-label={t("expenses.percent")}
                      placeholder={t("expenses.percent")}
                      invalid={!!rowError}
                      value={percents[m.id] ?? ""}
                      onChange={(e) => setPercents((prev) => ({ ...prev, [m.id]: e.target.value }))}
                      className="w-24"
                    />
                    {rowError ? (
                      <span role="alert" className="text-sm text-danger">
                        {rowError}
                      </span>
                    ) : null}
                  </span>
                ) : null}
                {selected.includes(m.id) && method === "EXACT" ? (
                  <span
                    className="flex flex-col gap-1"
                    data-field-id={`participant:${m.id}:amount`}
                  >
                    <MoneyInput
                      aria-label={t("expenses.exactAmount")}
                      placeholder={t("expenses.exactAmount")}
                      invalid={!!rowError}
                      value={exacts[m.id] ?? ""}
                      onChange={(raw) => setExacts((prev) => ({ ...prev, [m.id]: raw }))}
                      className="w-32"
                    />
                    {rowError ? (
                      <span role="alert" className="text-sm text-danger">
                        {rowError}
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </div>
            );
          })}
        </fieldset>
      )}

      {/* Sticky live summary: sum checks over the user's own inputs plus
          the server-computed preview. Stale numbers are dimmed, never
          presented as current. */}
      <div className="sticky bottom-4 z-10 flex flex-col gap-1 rounded-card border border-accent bg-accent-soft p-3 shadow-card">
        <div className="flex items-center justify-between gap-2">
          <p className="font-medium">{t("expenses.shares")}</p>
          {stale ? (
            <span className="text-sm text-muted">{t("expenses.previewUpdating")}</span>
          ) : null}
        </div>

        {payersSum !== null && effectiveTotal !== null
          ? sumCheckLine(t("expenses.payersSum"), payersSum, effectiveTotal)
          : null}
        {method === "PERCENT" && percentSum !== null ? (
          <p className={`text-sm ${percentSum === 100 ? "text-success" : "text-warning"}`}>
            {t("expenses.percentSum")}: {toFaDigits(String(percentSum))} از {toFaDigits("100")}
            {percentSum === 100 ? " ✓" : ""}
          </p>
        ) : null}
        {method === "EXACT" && exactSum !== null && effectiveTotal !== null
          ? sumCheckLine(t("expenses.exactSum"), exactSum, effectiveTotal)
          : null}

        {previewStatus === "incomplete" ? (
          <p className="text-sm text-muted">{t("expenses.previewIncomplete")}</p>
        ) : null}
        {previewStatus === "error" ? (
          <p className="text-sm text-danger">{previewError?.message}</p>
        ) : null}
        {preview ? (
          <div className={stale ? "opacity-60" : ""}>
            {method === "ITEMIZED" && previewTotal !== null ? (
              <p className="text-sm text-muted">
                {t("expenses.computedTotal")}: {formatToman(BigInt(previewTotal))}{" "}
                {t("money.toman")}
              </p>
            ) : null}
            <ul className="mt-1 flex flex-col gap-1">
              {preview.map((s) => (
                <li key={s.member_id} className="flex justify-between">
                  <span className="flex items-center gap-1.5">
                    <Avatar seed={s.member_id} name={memberName(s.member_id)} size="sm" />
                    {memberName(s.member_id)}
                  </span>
                  <span>
                    {formatToman(BigInt(s.share_amount))} {t("money.toman")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      {error ? <p className="text-danger">{error}</p> : null}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? t("common.loading") : editing ? t("expenses.saveChanges") : t("expenses.submit")}
        </Button>
      </div>
    </form>
  );
}
