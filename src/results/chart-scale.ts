import { compareExact } from "./exact.ts";
import type { ExactNumber } from "./exact.ts";

/** Approximate only the final screen fraction; subtract exact values before converting. */
// [impl->req~bubble-chart~1]
export function chartPosition(value: ExactNumber, min: ExactNumber, max: ExactNumber): number {
  if (compareExact(min, max) === 0) return .5;
  const nonzero = [value, min, max].filter(n => n.numerator !== 0n);
  const exponent = nonzero.reduce((e, n) => n.exponent < e ? n.exponent : e, nonzero[0]!.exponent);
  const scaled = (n: ExactNumber) => {
    if (n.numerator === 0n) return 0n;
    const distance = n.exponent - exponent;
    if (distance > 20000n) throw new Error("This range exceeds the supported chart expansion; exact values remain available");
    return n.numerator * 10n ** distance;
  };
  const v = scaled(value), lo = scaled(min), hi = scaled(max);
  const numerator = (v * min.denominator - lo * value.denominator) * max.denominator;
  const denominator = (hi * min.denominator - lo * max.denominator) * value.denominator;
  const result = Number(numerator * 1000000000000n / denominator) / 1e12;
  if (!Number.isFinite(result)) throw new Error("This value cannot be placed on the current chart scale; exact values remain available");
  return result;
}
