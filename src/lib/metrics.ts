/**
 * One definition per metric, read by every screen (cockpit, board frontier, Scenario Lab, briefing).
 * Cash cover and runway are different things and are never interchanged:
 *  - cash cover = cash ÷ monthly total cost (direct cost + operating expense), a liquidity ratio
 *  - runway     = cash ÷ monthly burn, defined only when the business loses money each month
 */
export const cashCoverMonths = (cash: number, monthlyCost: number) => cash / Math.max(1e-9, monthlyCost);

export const runwayMonths = (cash: number, monthlyBurn: number): number | null => (monthlyBurn > 0 ? cash / monthlyBurn : null);

/** Below this many months of cost the cockpit raises a flag and the target line is drawn. */
export const coverTarget = (cashFloor: number | null | undefined, monthlyCost: number) => (cashFloor ? cashFloor / Math.max(1, monthlyCost) + 3 : 4);
