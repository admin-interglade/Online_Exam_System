/**
 * Money helpers for the payments module. Internally every amount is an integer number of minor
 * units (paise, cents) held in a `bigint`, so no floating-point arithmetic ever touches money.
 *
 * - The database stores `numeric(12, 2)` in main units; pg returns it as a string ("1180.00").
 * - The HTTP API exchanges main units as JSON numbers (1180, 1180.5), per the frontend contract.
 * - The gateway takes integer minor units (`number`).
 *
 * Every supported currency has two decimals (INR, USD, ...). Add an exponent table before
 * accepting a zero- or three-decimal currency.
 */
export type Minor = bigint;

const DECIMAL = /^(-)?(\d+)(?:\.(\d{1,2}))?$/;

/** "1180.5" | "1180.50" | 1180.5 → 118050n. Throws on more than two decimals or bad input. */
export function toMinor(value: string | number): Minor {
  const text = typeof value === 'number' ? numberToText(value) : value.trim();
  const match = DECIMAL.exec(text);
  if (!match) throw new RangeError(`Not a money amount: ${text}`);
  const [, sign, units = '0', fraction = ''] = match;
  const minor = BigInt(units) * 100n + BigInt(fraction.padEnd(2, '0'));
  return sign ? -minor : minor;
}

/** 118050n → "1180.50" (database / numeric input). */
export function toDecimalString(minor: Minor): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const units = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${units.toString()}.${fraction}`;
}

/** 118050n → 1180.5 (JSON API). Safe: amounts are far below 2^53 minor units. */
export function toApiAmount(minor: Minor): number {
  return Number(toDecimalString(minor));
}

/** 118050n → 118050 (gateway). */
export function toGatewayAmount(minor: Minor): number {
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Amount too large');
  return Number(minor);
}

/** True when a JSON number has at most two decimals and is finite. */
export function isMoneyNumber(value: number): boolean {
  try {
    return DECIMAL.test(numberToText(value));
  } catch {
    return false;
  }
}

/**
 * Percentage of an amount, rounded half-up to the minor unit: percentOf(118000n, "10") = 11800n.
 * `percent` is a decimal string or number with up to two decimals (0–100).
 */
export function percentOf(amount: Minor, percent: string | number): Minor {
  const basisPoints = toMinor(percent); // 10% → 1000n (hundredths of a percent)
  const numerator = amount * basisPoints;
  const denominator = 10_000n;
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

export function minMinor(a: Minor, b: Minor): Minor {
  return a < b ? a : b;
}

export function maxMinor(a: Minor, b: Minor): Minor {
  return a > b ? a : b;
}

function numberToText(value: number): string {
  if (!Number.isFinite(value)) throw new RangeError('Not a finite amount');
  // Up to 2 decimals survive toFixed(2) exactly for any realistic fee; reject anything finer.
  const fixed = value.toFixed(2);
  if (Number(fixed) !== value) throw new RangeError(`More than two decimals: ${String(value)}`);
  return fixed;
}
