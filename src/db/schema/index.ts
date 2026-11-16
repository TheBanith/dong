/**
 * Drizzle schema barrel.
 * Tables arrive phase by phase (plan §7):
 *   Phase 1: users, sessions, auth_tokens, currencies, idempotency_keys, email_outbox
 *   Phase 2: groups, group_members, invitations, categories, audit_events
 *   Phase 3: expenses, expense_payers, expense_splits, expense_versions (+ constraint triggers)
 *   Phase 5: settlements
 *   Phase 7: expense_items, item_assignments, expense_adjustments
 *   Phase 8: receipt_files, receipt_scan_jobs
 *   Phase 9: notifications, notification_preferences
 */
export * from "./auth";
export * from "./expenses";
export * from "./groups";
export * from "./notifications";
export * from "./settlements";
