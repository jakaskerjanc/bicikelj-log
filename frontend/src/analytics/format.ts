// How figures and dates read on the page.

import { formatDay } from '../trip/time';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `1,996`. */
export const formatCount = (n: number) => Math.round(n).toLocaleString('en-US');

/** `+3.0`, `−2.0`. */
export const formatNet = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}`;

/** Net change on the map and beside its lists: gaining and losing bikes. */
export const GAIN = '#2563a8';
export const LOSS = '#b4540a';

/** `24 Nov 2026`. */
export function formatDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** `14 Dec`. */
export function formatShortDate(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]}`;
}

/** `Mon 21 Dec`. */
export { formatDay };
