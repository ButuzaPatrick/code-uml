export function round(n: number): number { return Math.round(n * 100) / 100; }
/** Format a number as dollars. */
export function formatMoney(n: number): string { return '$' + round(n).toFixed(2); }
export function log(message: string): void { console.log(message); }
export const isCard = (card: string): boolean => /^\d{16}$/.test(card) && luhn(card.split('').map(toDigit));
function luhn(digits: number[]): boolean { return digits.length > 0; }
function toDigit(c: string): number { return Number(c); }
export function unusedHelper(a: string) { return a; }
export function anotherUnused() {}
