import { createHash, randomBytes } from 'node:crypto'

/** Letters and digits nobody mixes up when reading them aloud. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** What a consultant buys: 125 bits nobody can guess, in five groups. Only its fingerprint is kept. */
export const newLicence = () => `RDM-${Array.from(randomBytes(25), (b) => LETTERS[b % 32]).join('').replace(/(.{5})(?=.)/g, '$1-')}`
/** As typed, pasted from an e-mail or read over the phone. */
export function readLicence(typed: unknown): string | null {
  if (typeof typed !== 'string') return null
  const x = typed.toUpperCase().replace(/^\s*RDM/, '').replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return x.length === 25 && [...x].every((c) => LETTERS.includes(c)) ? `RDM-${x.replace(/(.{5})(?=.)/g, '$1-')}` : null
}
export const print = (x: string) => createHash('sha256').update(x).digest('hex')
