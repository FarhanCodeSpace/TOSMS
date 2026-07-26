/** Fixed sandbox conversion: 280 PKR = $1 USD (must match admin/web). */
export const PKR_PER_USD = 280;

export function pkrToUsdCents(pkr: number): number {
  if (!Number.isFinite(pkr) || pkr < 0) return 0;
  return Math.round((pkr / PKR_PER_USD) * 100);
}

export function formatUsdFromPkr(pkr: number): string {
  const cents = pkrToUsdCents(pkr);
  return `$${(cents / 100).toFixed(2)}`;
}
