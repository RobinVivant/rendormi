/** Each family lives at its own address, with its own copy of everything on this device. At the root is the consultant's own page. */
export const HOME = location.pathname.match(/^\/f\/[\w-]{16}\//)?.[0] ?? '/'
export const FAMILY = HOME.split('/')[2] ?? ''
export const api = (path: string) => `${HOME}api/${path}`
/** Where this family keeps something on this device. */
export const keyOf = (name: string, family = FAMILY) => `rendormi.${name}@${family}`
/** This browser is one of the consultant's. She often tries a parent's link here too, and must find her own view again. */
const HERS = 'rendormi.cabinet'
export const hers = () => { try { return localStorage.getItem(HERS) !== null } catch { return false } }
export const markHers = (yes: boolean) => { try { if (yes) localStorage.setItem(HERS, '1'); else localStorage.removeItem(HERS) } catch { /* nothing stored */ } }
/** Opens a family as herself, whoever this browser last was there. */
export const AS_HER = '#cabinet'
