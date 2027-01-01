import type { Consent } from './types.ts'

/** Which wording of `src/app/consent.tsx` is shown. One more when its meaning changes: everyone is asked again. */
export const SAID = 1
/** How long a copy of a journal is kept. The wording promises it. */
export const KEPT_DAYS = 14

/** What someone answered last. */
export const answerOf = (all: Consent[] | undefined, person: string): Consent | undefined => all?.findLast((c) => c.person === person)
export const agreed = (all: Consent[] | undefined, person: string): boolean => { const last = answerOf(all, person); return Boolean(last?.yes && last.said >= SAID) }
