/** numerator / denominator × 10^exponent; large exponents need no giant allocation. */
export interface ExactNumber { readonly numerator: bigint; readonly denominator: bigint; readonly exponent: bigint }
function fraction(numerator: bigint, denominator = 1n, exponent = 0n): ExactNumber {
  if (denominator === 0n) throw new Error("A rational denominator cannot be zero");
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  return Object.freeze({ numerator, denominator, exponent });
}
// [impl->req~result-values~1]
export function decimal(text: string): ExactNumber {
  const match = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?$/u.exec(text);
  if (!match) throw new Error("Invalid exact decimal");
  return fraction(BigInt(`${match[1]}${match[2]}${match[3] ?? ""}`), 1n,
    BigInt(match[4] ?? "0") - BigInt(match[3]?.length ?? 0));
}
export function rational(text: string): ExactNumber {
  const match = /^(-?[0-9]+)(?:\/(-?[0-9]+))?$/u.exec(text);
  if (!match) throw new Error("Invalid exact rational");
  return fraction(BigInt(match[1]!), BigInt(match[2] ?? "1"));
}
/** The emitted double is a binary64 value, not an exact decimal measurement. */
export function binary64(text: string): ExactNumber {
  decimal(text); // Check the token grammar before binary64 conversion.
  const value = Number(text);
  if (!Number.isFinite(value)) throw new Error("A finite double token overflowed binary64");
  const view = new DataView(new ArrayBuffer(8)); view.setFloat64(0, value);
  const bits = view.getBigUint64(0), e = Number((bits >> 52n) & 0x7ffn);
  const significand = (bits & 0xfffffffffffffn) + (e === 0 ? 0n : 0x10000000000000n);
  const numerator = bits >> 63n ? -significand : significand, power = (e === 0 ? -1022 : e - 1023) - 52;
  return power < 0 ? fraction(numerator, 1n << BigInt(-power)) : fraction(numerator << BigInt(power));
}
// [impl->req~result-values~1]
export function compareExact(a: ExactNumber, b: ExactNumber): -1 | 0 | 1 {
  const sign = (n: bigint): -1 | 0 | 1 => n < 0n ? -1 : n > 0n ? 1 : 0;
  const as = sign(a.numerator), bs = sign(b.numerator);
  if (as !== bs) return as < bs ? -1 : 1;
  if (as === 0) return 0;
  const left = (a.numerator * b.denominator * BigInt(as)).toString();
  const right = (b.numerator * a.denominator * BigInt(as)).toString();
  const ll = BigInt(left.length) + a.exponent, rl = BigInt(right.length) + b.exponent;
  let order: -1 | 0 | 1 = ll < rl ? -1 : ll > rl ? 1 : 0;
  if (order === 0) {
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      const l = left[i] ?? "0", r = right[i] ?? "0";
      if (l !== r) { order = l < r ? -1 : 1; break; }
    }
  }
  return as === -1 ? order === 0 ? 0 : order === 1 ? -1 : 1 : order;
}
