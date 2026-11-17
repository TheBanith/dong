import { t } from "@/i18n";
import { formatToman } from "@/lib/digits";

/**
 * Personal balance summary card (Redesign R2, borrowed from Direction B):
 * always visible on the group page above the tabs, answering the app's
 * core question — «شما ۴۰٬۰۰۰ تومان طلبکارید» — at a glance. Purely
 * presentational: the balance comes from the already-computed group
 * balances (never stored, constitution P1). A null balance (the user has
 * no balance entry in this group) renders nothing.
 */
export default function PersonalBalanceCard({ balance }: { balance: number | null }) {
  if (balance === null) return null;

  const state = balance > 0 ? "creditor" : balance < 0 ? "debtor" : "settled";
  const surface =
    state === "creditor" ? "bg-success-soft" : state === "debtor" ? "bg-danger-soft" : "bg-surface";
  const amountColor =
    state === "creditor" ? "text-success" : state === "debtor" ? "text-danger" : "text-muted";

  return (
    <div className={`rounded-card border border-border p-4 shadow-card ${surface}`}>
      <p className="text-sm text-muted">{t("balances.yourBalance")}</p>
      <p className="mt-1 text-lg font-semibold">
        {t("balances.you")}{" "}
        {state === "settled" ? (
          t("balances.youSettled")
        ) : (
          <>
            <span dir="ltr" className={amountColor}>
              {state === "creditor" ? "+" : "−"}
              {formatToman(BigInt(Math.abs(balance)))}
            </span>{" "}
            {t("money.toman")}{" "}
            {state === "creditor" ? t("balances.youCreditor") : t("balances.youDebtor")}
          </>
        )}
      </p>
    </div>
  );
}
