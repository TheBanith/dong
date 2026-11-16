import type { ExpenseInput } from "./service";
import type { ExpenseBody, ExpenseUpdateBody } from "./validation";

/** Maps a validated API body (snake_case, amounts already bigint) to the
 *  expense service input. For ITEMIZED the body's total_amount is the
 *  client's optional expectation (0n = absent — the server computes the
 *  authoritative total) and any sent participants are ignored: the
 *  participants are the union of the item assignees. */
export function toExpenseInput(body: ExpenseBody): ExpenseInput {
  return {
    description: body.description,
    totalAmount: body.total_amount ?? 0n,
    expenseDate: body.expense_date,
    categoryId: body.category_id ?? null,
    note: body.note ?? null,
    splitMethod: body.split_method,
    payers: body.payers.map((p) => ({ memberId: p.member_id, amount: p.amount })),
    participants: (body.participants ?? []).map((p) => ({
      memberId: p.member_id,
      weight: p.weight,
      percent: p.percent,
      amount: p.amount,
    })),
    items: body.items?.map((item) => ({
      name: item.name,
      lineTotal: item.line_total,
      quantity: item.quantity ?? 1,
      assignments: item.assignments.map((a) => ({ memberId: a.member_id, weight: a.weight })),
    })),
    adjustments: body.adjustments?.map((adj) => ({
      type: adj.type,
      mode: adj.mode,
      valuePermille: adj.value_permille !== undefined ? BigInt(adj.value_permille) : undefined,
      valueAmount: adj.value,
      splitType: adj.split_type,
    })),
  };
}

export function toExpenseUpdateInput(
  body: ExpenseUpdateBody,
): ExpenseInput & { expectedVersion: number } {
  return { ...toExpenseInput(body), expectedVersion: body.expected_version };
}
