import type { MemberBalance } from "./balances";
import { FinanceError } from "./errors";

/**
 * Simplify Debts — docs/financial-rules.md §8. DISPLAY-ONLY: this function
 * computes a suggested set of transfers; it changes no data (BAL-4).
 *
 * Greedy algorithm (§8):
 *   1. Debtors (balance < 0) sorted by |balance| DESC, ties by member_id
 *      ASC; creditors (balance > 0) sorted by balance DESC, ties by
 *      member_id ASC.
 *   2. Repeatedly transfer x = min(|largest debtor|, largest creditor)
 *      from the largest debtor to the largest creditor, update both
 *      amounts and re-sort, until both lists are empty.
 *
 * Every transfer zeroes at least one side, so the result holds at most
 * n−1 transfers for n non-zero balances. The greedy result is NOT
 * guaranteed to be the absolute minimum number of transfers (§8 — this
 * is stated in the product documentation).
 *
 * A suggestion reads as a settlement (ADR-003): `fromMemberId` is the
 * debtor who PAYS, `toMemberId` the creditor who RECEIVES; recording it
 * raises the payer's balance and lowers the receiver's, exactly like any
 * settlement. Pure bigint, deterministic (P2), no I/O (P1).
 */

export interface SettlementSuggestion {
  /** The debtor — the settlement payer. */
  fromMemberId: string;
  /** The creditor — the settlement receiver. */
  toMemberId: string;
  amount: bigint;
}

interface Party {
  memberId: string;
  /** Remaining amount: debt magnitude for debtors, claim for creditors (> 0). */
  amount: bigint;
}

function byAmountDescThenId(a: Party, b: Party): number {
  if (a.amount !== b.amount) return a.amount > b.amount ? -1 : 1;
  return a.memberId < b.memberId ? -1 : 1;
}

export function suggestSettlements(balances: MemberBalance[]): SettlementSuggestion[] {
  const seen = new Set<string>();
  let total = 0n;
  const debtors: Party[] = [];
  const creditors: Party[] = [];
  for (const entry of balances) {
    if (seen.has(entry.memberId)) {
      throw new FinanceError("DUPLICATE_MEMBER", `duplicate member id: ${entry.memberId}`);
    }
    seen.add(entry.memberId);
    total += entry.balance;
    if (entry.balance < 0n) debtors.push({ memberId: entry.memberId, amount: -entry.balance });
    if (entry.balance > 0n) creditors.push({ memberId: entry.memberId, amount: entry.balance });
  }
  if (total !== 0n) {
    // Suggestions over an unbalanced set could never settle the group;
    // Σ balances = 0 is the §6 invariant of any real balance computation.
    throw new FinanceError("SUM_MISMATCH", `balances must sum to zero, got ${total}`);
  }

  const suggestions: SettlementSuggestion[] = [];
  debtors.sort(byAmountDescThenId);
  creditors.sort(byAmountDescThenId);
  while (debtors.length > 0 && creditors.length > 0) {
    const debtor = debtors[0];
    const creditor = creditors[0];
    const amount = debtor.amount < creditor.amount ? debtor.amount : creditor.amount;
    suggestions.push({ fromMemberId: debtor.memberId, toMemberId: creditor.memberId, amount });
    debtor.amount -= amount;
    creditor.amount -= amount;
    if (debtor.amount === 0n) debtors.shift();
    if (creditor.amount === 0n) creditors.shift();
    // §8 step 2: re-sort after each transfer (amounts changed).
    debtors.sort(byAmountDescThenId);
    creditors.sort(byAmountDescThenId);
  }
  return suggestions;
}
