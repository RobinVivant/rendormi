import { body } from '../worker/http.ts'

/** Who asks, as far as counting goes. One home has many IPv6 addresses, all beginning alike, and whoever rents a server can change the end at will: only the beginning counts. */
export function visitor(address: string): string {
  if (!address.includes(':')) return address
  const [left = [], right] = address.toLowerCase().split('::').map((half) => half.split(':').filter(Boolean))
  // « :: » stands for as many zeros as are missing.
  const all = right ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left
  return all.slice(0, 4).map((group) => group.padStart(4, '0')).join('').slice(0, 14)
}

/** Nothing this site expects comes near. */
export const bodyOf = (r: Request) => body(r, 16 * 1024)
