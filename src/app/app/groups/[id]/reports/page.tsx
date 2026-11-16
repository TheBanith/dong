import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { systemClock } from "@/adapters/clock";
import { t } from "@/i18n";
import { formatToman } from "@/lib/digits";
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

const inputCls = "rounded-lg border border-zinc-300 px-3 py-2 text-sm";
const primaryBtn = "rounded-lg bg-teal-700 px-4 py-2 text-sm text-white";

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
            <Link href={`/app/groups/${id}`} className="text-teal-800 underline">
              ← {t("common.back")}
            </Link>
          </p>
          <h1 className="text-2xl font-bold">{t("reports.title")}</h1>
          <p className="text-red-700">{err.message}</p>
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
        <Link href={`/app/groups/${id}`} className="text-teal-800 underline">
          ← {t("common.back")}
        </Link>
      </p>
      <h1 className="text-2xl font-bold">{t("reports.title")}</h1>

      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {t("reports.year")}
          <select name="year" defaultValue={report.year} className={inputCls}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("reports.month")}
          <select name="month" defaultValue={report.month} className={inputCls}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
              <option key={m} value={m}>
                {t(`reports.months.${m}`)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={primaryBtn}>
          {t("reports.show")}
        </button>
        <a
          href={csvHref}
          className="rounded-lg border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-50"
        >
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
        <p className="text-zinc-600">{t("reports.empty")}</p>
      ) : (
        <>
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">{t("reports.byCategory")}</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-zinc-600">
                  <th className="py-1 text-start font-medium">{t("reports.category")}</th>
                  <th className="py-1 text-start font-medium">{t("reports.amount")}</th>
                  <th className="py-1 text-start font-medium">{t("reports.count")}</th>
                </tr>
              </thead>
              <tbody>
                {report.categories.map((c) => (
                  <tr key={c.category_id ?? "none"} className="border-t border-zinc-100">
                    <td className="py-2">{c.name ?? t("reports.noCategory")}</td>
                    <td className="py-2">{formatToman(c.total_amount)}</td>
                    <td className="py-2">{formatToman(c.expense_count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">{t("reports.byMember")}</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-zinc-600">
                  <th className="py-1 text-start font-medium">{t("reports.member")}</th>
                  <th className="py-1 text-start font-medium">{t("reports.paid")}</th>
                  <th className="py-1 text-start font-medium">{t("reports.share")}</th>
                </tr>
              </thead>
              <tbody>
                {report.members.map((m) => (
                  <tr key={m.member_id} className="border-t border-zinc-100">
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
