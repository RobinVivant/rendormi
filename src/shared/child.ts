import { SETTLES, type Settle } from './types.ts'

/** How the app speaks of the child. `fem` ends each word that agrees: « réveillé », « réveillée ». */
export interface Words { il: 'il' | 'elle'; Il: 'Il' | 'Elle'; fem: '' | 'e'; settles: Record<Settle, string> }
/** What everyone reads until the consultant has chosen. */
export const HE: Words = { il: 'il', Il: 'Il', fem: '', settles: SETTLES }
const SHE: Words = { il: 'elle', Il: 'Elle', fem: 'e', settles: { ...SETTLES, seul: 'Seule' } }
export const wordsFor = (girl?: boolean): Words => girl ? SHE : HE
