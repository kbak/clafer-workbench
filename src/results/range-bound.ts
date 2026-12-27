import { decimal } from './exact.ts';
import type { ExactNumber } from './exact.ts';
function term(text: string): ExactNumber {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/u.exec(text);
  if (!match || !(match[2] || match[3])) throw new Error('Enter an exact number, decimal or fraction');
  return decimal(`${match[1] === '-' ? '-' : ''}${(match[2] || '0').replace(/^0+(?=\d)/u, '')}${match[3] !== undefined ? `.${match[3] || '0'}` : ''}${match[4] !== undefined ? `e${match[4]}` : ''}`);
}
// [impl->req~objective-ranges~1]
// [impl->req~parallel-brushing~1]
export function parseExactBound(text: string): ExactNumber | null {
  text = text.trim(); if (!text) return null;
  const parts = text.split('/');
  if (parts.length === 1) return term(text);
  if (parts.length !== 2) throw new Error('Enter an exact number, decimal or fraction');
  const a = term(parts[0]!.trim()), b = term(parts[1]!.trim());
  if (b.numerator === 0n) throw new Error('A rational denominator cannot be zero');
  const sign = b.numerator < 0n ? -1n : 1n;
  return Object.freeze({ numerator: a.numerator * b.denominator * sign, denominator: a.denominator * b.numerator * sign, exponent: a.exponent - b.exponent });
}
