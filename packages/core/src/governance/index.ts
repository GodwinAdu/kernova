/**
 * Kernova Governance System
 * 
 * Pillar 7: Governance — "Who is accountable?"
 * 
 * Budget management, rate limiting, cost control, and policy enforcement.
 */

export { BudgetManager, BudgetExceededError, InMemoryBudgetStore, SqliteBudgetStore } from './budget-manager.js';
export type {
  BudgetConfig,
  IdentityBudget,
  UsageRecord,
  BudgetCheckResult,
  BudgetReservation,
  BudgetStore,
  BudgetTotals,
  BudgetManagerOptions,
} from './budget-manager.js';
