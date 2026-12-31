import type { Engine } from './types.ts'
import packs from './engines.json'

/** Both engines hear at this rate, in mono. */
export const RATE = 16_000

/** A model and the program that runs it, laid end to end and cut in pieces. */
export interface Pack { id: string; size: number; piece: number; hashes: string[]; files: Record<string, [from: number, size: number]> }
/** `jspi`: the program of the big model for browsers that can pause one. Far smaller than the one in its own pack, and lighter to run. */
export type PackName = Engine | 'jspi'
export const PACKS = packs as unknown as Record<PackName, Pack>
/** Where the models are downloaded from, the same for everyone: they say nothing of any family. Empty until such a place exists, and then nothing is offered. */
declare const __ENGINES__: string
export const ENGINES = typeof __ENGINES__ === 'string' ? __ENGINES__ : ''
export const pieceUrl = (p: Pack, n: number) => `${ENGINES}/${p.id}/${n}`
/** Where a device keeps its copy. The service worker leaves these alone. */
export const shelf = (p: Pack) => `moteur-${p.id}`
export const megabytes = (...all: Pack[]) => Math.round(all.reduce((n, p) => n + p.size, 0) / 1e6 / 10) * 10
