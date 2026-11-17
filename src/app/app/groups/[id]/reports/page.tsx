import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { systemClock } from "@/adapters/clock";
import {
  Button,
  buttonClassName,
  CategoryIcon,
  EmptyState,
  Field,
  IconChart,
  Select,
} from "@/components/ui";
import { t } from "@/i18n";
import { formatToman, toFaDigits } from "@/lib/digits";
import { ApiError } from "@/lib/errors";
import { sessionFromCookies } from "@/modules/auth/guard";
import { tehranToday } from "@/modules/expenses/validation";
import { jalaliYearMonthOf } from "@/modules/reports/jalali";
import { getMonthlyReport } from "@/modules/reports/service";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ year?: string; month?: string }>;
};

/**
 * Monthly report page (RPT-1, Phase 9): Jalali year/month picker,
 * per-category totals and per-member paid-vs-share for the month, and
 * the CSV export link. Bucketing is by expense_date (see reports/jalali).
 */
export default async function GroupReportsPage({ params, searchParams }: Props) {
  const session = await sessionFromCookies();
  if (!session) redirect("/login");
  const { id } = await params;
  const query = await searchParams;

  const current = jalaliYearMonthOf(tehranToday(systemClock));
  const year = query.year ? Number(query.year) : current.year;
  const month = query.month ? Number(query.month) : current.month;

  let report;
  try {
    report = await getMonthlyReport(session.userId, id, year, month);
  } catch (err) {
    if (err instanceof ApiError && err.code === "GROUP_NOT_FOUND") notFound();
    if (err instanceof ApiError && err.code === "VALIDATION_FAILED") {
      return (
        <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
          <p>
            <Link href={`/app/groups/${id}`} className="text-accent underline">
              → {t("common.back")}
            </Link>
          </p>
          <h1 className="text-2xl font-bold">{t("reports.title")}</h1>
          <p className="text-danger">{err.message}</p>
        </main>
      );
    }
    throw err;
  }

  const csvHref = `/api/v1/groups/${id}/reports/export.csv?year=${report.year}&month=${report.month}`;
  const years = Array.from({ length: 7 }, (_, i) => current.year - 5 + i);

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <p>
        <Link href={`/app/groups/${id}`} className="text-accent underline">
          → {t("common.back")}
        </Link>
      </p>
      <h1 className="text-2xl font-bold">{t("reports.title")}</h1>

      <form method="get" className="flex flex-wrap items-end gap-3">
        <Field label={t("reports.year")} className="text-sm">
          <Select name="year" defaultValue={report.year} className="text-sm">
            {years.map((y) => (
              <option key={y} value={y}>
                {toFaDigits(y)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("reports.month")} className="text-sm">
          <Select name="month" defaultValue={report.month} className="text-sm">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
              <option key={m} value={m}>
                {t(`reports.months.${m}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" className="text-sm">
          {t("reports.show")}
        </Button>
        <a href={csvHref} className={buttonClassName({ variant: "outline", className: "text-sm" })}>
          {t("reports.downloadCsv")}
        </a>
      </form>

      <section className="flex gap-6 text-sm">
        <p>
          {t("reports.totalExpenses")}:{" "}
          <span className="font-semibold">
            {formatToman(report.total_amount)} {t("money.toman")}
          </span>
        </p>
        <p>
          {t("reports.expenseCount")}:{" "}
          <span className="font-semibold">{formatToman(report.expense_count)}</span>
        </p>
      </section>

      {report.expense_count === 0 ? (
        <EmptyState
          icon={<IconChart className="size-6" />}
          title={t("reports.empty")}
          hint={t("reports.emptyHint")}
        />
      ) : (
        <>
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">{t("reports.byCategory")}</h2>
            {/* Redesign R4: category bars — pure CSS, widths relative to
                the largest category, amounts/counts stay exact text. */}
            <ul className="flex flex-col gap-3">
              {report.categories.map((c) => {
                const max = Math.max(...report.categories.map((x) => x.total_amount), 1);
                const pct =
                  report.total_amount > 0
                    ? Math.round((c.total_amount / report.total_amount) * 100)
                    : 0;
                return (
                  <li key={c.category_id ?? "none"} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="flex items-center gap-1.5">
                        <CategoryIcon name={c.name} className="size-4 text-muted" />
                        {c.name ?? t("reports.noCategory")}
                        <span className="text-faint">
                          ({t("reports.count")}: {formatToman(c.expense_count)})
                        </span>
                      </span>
                      <span className="font-semibold">
                        {formatToman(c.total_amount)} {t("money.toman")}
                        <span className="ms-1 font-normal text-faint">{toFaDigits(pct)}٪</span>
                      </span>
                    </div>
                    <div
                      className="h-2 overflow-hidden rounded-full bg-surface-raised"
                      role="img"
                      aria-label={`${c.name ?? t("reports.noCategory")}: ${formatToman(c.total_amount)} ${t("money.toman")}`}
                    >
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${Math.max(2, (c.total_amount / max) * 100)}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">{t("reports.byMember")}</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-muted">
                  <th className="py-1 text-start font-medium">{t("reports.member")}</th>
                  <th className="py-1 text-start font-medium">{t("reports.paid")}</th>
                  <th className="py-1 text-start font-medium">{t("reports.share")}</th>
                </tr>
              </thead>
              <tbody>
                {report.members.map((m) => (
                  <tr key={m.member_id} className="border-t border-border">
                    <td className="py-2">{m.display_name}</td>
                    <td className="py-2">{formatToman(m.paid_total)}</td>
                    <td className="py-2">{formatToman(m.share_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </main>
  );
}
