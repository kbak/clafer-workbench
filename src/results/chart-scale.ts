import { compareExact, decimal } from "./exact.ts";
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

/** Raw axis value at an approximate viewport coordinate, without rounding absolute data. */
// [impl->req~bubble-viewport~1]
export function chartCoordinate(min: ExactNumber, max: ExactNumber, position: number): ExactNumber {
  if (!Number.isFinite(position)) throw new Error('Unrenderable chart coordinate');
  const nonzero = [min, max].filter(v => v.numerator !== 0n);
  const exponent = nonzero.reduce((e, n) => n.exponent < e ? n.exponent : e, nonzero[0]?.exponent ?? 0n);
  const scaled = (n: ExactNumber) => {
    if (n.numerator === 0n) return 0n;
    const distance = n.exponent - exponent;
    if (distance > 20000n) throw new Error('Axis expansion exceeds the supported display range');
    return n.numerator * 10n ** distance;
  };
  const fraction = decimal(String(position));
  const pn = fraction.numerator * (fraction.exponent > 0n ? 10n ** fraction.exponent : 1n);
  const pd = fraction.denominator * (fraction.exponent < 0n ? 10n ** -fraction.exponent : 1n);
  const lo = scaled(min) * max.denominator, hi = scaled(max) * min.denominator;
  let n = lo * pd + (hi - lo) * pn, d = min.denominator * max.denominator * pd;
  if (n === 0n) return Object.freeze({ numerator: 0n, denominator: 1n, exponent: 0n });
  let a = n < 0n ? -n : n, b = d;
  while (b) { const next = a % b; a = b; b = next; } n /= a; d /= a;
  return Object.freeze({ numerator: n, denominator: d, exponent });
}
// [impl->req~parallel-brushing~1]
export function chartBound(min: ExactNumber, max: ExactNumber, position: number): string {
  const value = chartCoordinate(min, max, position);
  return `${value.numerator}${value.exponent ? `e${value.exponent}` : ''}${value.denominator === 1n ? '' : `/${value.denominator}`}`;
}
// [impl->req~bubble-viewport~1]
export function chartTick(min: ExactNumber, max: ExactNumber, position: number): string {
  const value = chartCoordinate(min, max, position), exponent = value.exponent;
  let n = value.numerator, d = value.denominator;
  if (n === 0n) return '0';
  let rest = d, twos = 0n, fives = 0n;
  while (rest % 2n === 0n) { rest /= 2n; twos++; }
  while (rest % 5n === 0n) { rest /= 5n; fives++; }
  if (rest !== 1n) return `${n}/${d}${exponent === 0n ? '' : ` × 10^${exponent}`}`;
  const places = twos > fives ? twos : fives;
  n *= 2n ** (places - twos) * 5n ** (places - fives);
  let e = exponent - places;
  while (n % 10n === 0n) { n /= 10n; e++; }
  const sign = n < 0n ? '-' : '', digits = (n < 0n ? -n : n).toString(), point = BigInt(digits.length) + e;
  if (e >= 0n && point <= 40n) return sign + digits + '0'.repeat(Number(e));
  if (e < 0n && point > -6n && point <= 40n && e >= -40n) {
    const p = Number(point); return sign + (p > 0 ? `${digits.slice(0, p)}.${digits.slice(p)}` : `0.${'0'.repeat(-p)}${digits}`);
  }
  return `${sign}${digits[0]}${digits.length > 1 ? `.${digits.slice(1)}` : ''}e${point - 1n}`;
}
