import type { ExpenseInput } from "./service";
import type { ExpenseBody, ExpenseUpdateBody } from "./validation";

/** Maps a validated API body (snake_case, amounts already bigint) to the
 *  expense service input. */
export function toExpenseInput(body: ExpenseBody): ExpenseInput {
  return {
    description: body.description,
    totalAmount: body.total_amount,
    expenseDate: body.expense_date,
    categoryId: body.category_id ?? null,
    note: body.note ?? null,
    splitMethod: body.split_method,
    payers: body.payers.map((p) => ({ memberId: p.member_id, amount: p.amount })),
    participants: body.participants.map((p) => ({
      memberId: p.member_id,
      weight: p.weight,
      percent: p.percent,
      amount: p.amount,
    })),
  };
}

export function toExpenseUpdateInput(
  body: ExpenseUpdateBody,
): ExpenseInput & { expectedVersion: number } {
  return { ...toExpenseInput(body), expectedVersion: body.expected_version };
}
