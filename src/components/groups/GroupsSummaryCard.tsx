import { t } from "@/i18n";
import { formatToman } from "@/lib/digits";

/**
 * Money-first summary card (Direction B groups home, DEC-2026-11-18-B):
 * the top of /app answers "where do I stand overall?" — the net of the
 * user's computed balance across ALL their groups, plus the طلب/بدهی
 * breakdown (total owed to them / total they owe) as two figures and a
 * thin proportional bar. Purely presentational: every figure is summed
 * here from the per-group balances the list API computed (never stored,
 * constitution P4). Renders nothing when the user has no groups.
 */
export default function GroupsSummaryCard({ balances }: { balances: bigint[] }) {
  if (balances.length === 0) return null;

  let net = 0n;
  let credit = 0n;
  let debt = 0n;
  for (const balance of balances) {
    net += balance;
    if (balance > 0n) credit += balance;
    else if (balance < 0n) debt += -balance;
  }

  const state = net > 0n ? "creditor" : net < 0n ? "debtor" : "settled";
  const surface =
    state === "creditor" ? "bg-success-soft" : state === "debtor" ? "bg-danger-soft" : "bg-surface";
  const amountColor =
    state === "creditor" ? "text-success" : state === "debtor" ? "text-danger" : "text-muted";
  const creditPct = credit + debt > 0n ? Number((credit * 100n) / (credit + debt)) : 0;

  return (
    <div className={`rounded-card border border-border p-4 shadow-card ${surface}`}>
      <p className="text-sm text-muted">{t("groups.summary.title")}</p>
      <p className="mt-1 text-lg font-semibold">
        {state === "settled" ? (
          t("groups.summary.settledAll")
        ) : (
          <>
            <span dir="ltr" className={amountColor}>
              {state === "creditor" ? "+" : "−"}
              {formatToman(net < 0n ? -net : net)}
            </span>{" "}
            {t("money.toman")}{" "}
            {state === "creditor" ? t("balances.youCreditor") : t("balances.youDebtor")}
          </>
        )}
      </p>
      {credit > 0n || debt > 0n ? (
        <div className="mt-3 flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
            <span>
              {t("groups.summary.credit")}:{" "}
              <span dir="ltr" className="font-medium text-success">
                +{formatToman(credit)}
              </span>{" "}
              {t("money.toman")}
            </span>
            <span>
              {t("groups.summary.debt")}:{" "}
              <span dir="ltr" className="font-medium text-danger">
                {formatToman(debt)}
              </span>{" "}
              {t("money.toman")}
            </span>
          </div>
          {credit > 0n && debt > 0n ? (
            <div
              aria-hidden="true"
              className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-raised"
            >
              <div className="bg-success" style={{ width: `${creditPct}%` }} />
              <div className="flex-1 bg-danger" />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
