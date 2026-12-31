type Remote<T> = { [K in keyof T]: T[K] }
export interface Objects<T> { jurisdiction(place: 'eu'): Objects<T>; idFromName(name: string): unknown; get(id: unknown): Remote<T> }

/** Everything stays in the European Union: where it runs, and where it is kept.
 * `ANYWHERE`: tests on this computer only, which has no countries. Never set on a real account, so it fails rather than keep something elsewhere. */
export const european = <T,>(all: Objects<T>, name: string, env: { ANYWHERE?: string }): Remote<T> => { const here = env.ANYWHERE ? all : all.jurisdiction('eu'); return here.get(here.idFromName(name)) }
