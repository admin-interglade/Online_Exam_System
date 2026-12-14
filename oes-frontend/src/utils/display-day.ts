const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A calendar day for display. `YYYY-MM-DD` is a calendar day (the organization's) and is shown as
 * that day everywhere; an instant is shown in the browser's time zone. Unreadable input is
 * returned as is, never replaced by a guess; null and empty give an empty string.
 */
export function formatDisplayDay(value: string | null): string {
  if (!value) return '';
  if (DATE_ONLY.test(value)) {
    const day = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(day.getTime())
      ? value
      : day.toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC',
        });
  }
  const instant = new Date(value);
  return Number.isNaN(instant.getTime())
    ? value
    : instant.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** An amount in the currency's main unit, e.g. 500 INR as "₹500.00". */
export function formatDisplayMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}
