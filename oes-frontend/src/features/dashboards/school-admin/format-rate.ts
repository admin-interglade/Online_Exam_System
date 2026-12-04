/** "83.3%", or "—" when the backend says there is nothing to divide by (`null`). */
export function formatRate(value: number | null): string {
  return value === null ? '—' : `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;
}
