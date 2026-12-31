/** Each family lives at its own address, with its own copy of everything on this device. At the root is the consultant's own page. */
export const HOME = location.pathname.match(/^\/f\/[\w-]{16}\//)?.[0] ?? '/'
export const FAMILY = HOME.split('/')[2] ?? ''
export const api = (path: string) => `${HOME}api/${path}`
/** Where this family keeps something on this device. */
export const keyOf = (name: string, family = FAMILY) => `rendormi.${name}@${family}`
