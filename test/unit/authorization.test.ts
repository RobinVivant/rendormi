import { expect, mock, setSystemTime, test } from 'bun:test'
import { standIn } from '../site/stand-in.ts'
import type { Env } from '../../src/site/env.ts'
import type { Here } from '../../src/worker/storage.ts'

void mock.module('cloudflare:workers', () => ({ DurableObject: class { constructor(readonly ctx: Here, readonly env: Env) {} } }))
Object.assign(globalThis, { VERSION: '1.0.0' })
const { Install } = await import('../../src/site/install.ts')

/** An installation that stops at its first step: what it was trusted with must be given back all the same. */
function open(at: string) {
  const kept = new Map<string, unknown>(), seen = { alarm: 0, codes: [] as string[] }
  const storage = { get: async (k: string) => structuredClone(kept.get(k)), put: async (k: string, v: unknown) => { kept.set(k, structuredClone(v)) }, setAlarm: async (t: number) => { seen.alarm = t }, deleteAll: async () => kept.clear() }
  const book = { open: async () => null, stopped: async (code: string) => { seen.codes.push(code) } }, SALES = { jurisdiction: () => SALES, idFromName: (x: string) => x, get: () => book }
  const env = { STAND_IN: at, ANYWHERE: '1', OAUTH_ID: 'nous', SALES, ASSETS: { fetch: async () => new Response(null, { status: 500 }) } } as unknown as Env
  return { seen, wake: () => new Install({ storage } as unknown as Here, env), job: () => kept.get('job') as { stage: string; account?: { token: string } } | undefined }
}
async function begin(world: ReturnType<typeof standIn>, room: ReturnType<typeof open>) {
  const go = new URL((await room.wake().leave('http://localhost', 'x'.repeat(32), 'Camille'))!)
  world.cf.codes.set('oui', { challenge: go.searchParams.get('code_challenge')!, token: 'jeton' })
  expect(await room.wake().back('oui')).toBe(true)
}
const said = console.error

test('an authorization Cloudflare could not take back is kept until it can, and not a moment more', async () => {
  const world = standIn(), room = open(world.at)
  console.error = () => undefined
  try {
    await begin(world, room)
    await room.wake().alarm()
    world.cf.state.errors = Array.from({ length: 3 }, () => ({ on: '/oauth2/revoke', status: 503, code: 1 }))
    await room.wake().alarm()
    expect([room.job()!.stage, room.job()!.account!.token, world.cf.revoked.length]).toEqual(['fini', 'jeton', 0])
    expect(room.seen.alarm).toBeLessThan(Date.now() + 2 * 60_000)
    await room.wake().alarm()
    expect([room.job()!.account!.token, world.cf.revoked]).toEqual(['', ['jeton']])
    expect(room.seen.alarm).toBeGreaterThan(Date.now() + 50 * 60_000)
  } finally { console.error = said; await world.stop() }
})

test('interrupted just after she agreed, it goes on with the same authorization', async () => {
  const world = standIn(), room = open(world.at)
  try {
    await begin(world, room)
    const first = room.wake(), cut = new Promise<never>(() => undefined)
    // The server stops for good while our book is being asked.
    Object.assign((first as unknown as { env: { SALES: unknown } }), { env: { ...(first as unknown as { env: object }).env, SALES: { jurisdiction() { return this }, idFromName: () => 'x', get: () => ({ open: () => cut, stopped: async () => undefined }) } } })
    void first.alarm()
    for (let i = 0; i < 100 && !room.job()?.account; i++) await Bun.sleep(10)
    expect([room.job()!.stage, room.job()!.account!.token]).toEqual(['compte', 'jeton'])
    await room.wake().alarm()
    expect([room.job()!.stage, room.job()!.account!.token]).toEqual(['pose', 'jeton'])
  } finally { await world.stop() }
})

test('refused for hours, it is asked again for a day, tells nothing more meanwhile, and our desk hears of it', async () => {
  const world = standIn(), refuse = () => { world.cf.state.errors = Array.from({ length: 3 }, () => ({ on: '/oauth2/revoke', status: 503, code: 1 })) }
  console.error = () => undefined
  try {
    for (const late of [false, true]) {
      const room = open(world.at), before = world.cf.revoked.length
      await begin(world, room)
      await room.wake().alarm(); refuse(); await room.wake().alarm()
      setSystemTime(Date.now() + 2 * 3600_000); refuse(); await room.wake().alarm()
      expect([room.job()!.account!.token, await room.wake().follow()]).toEqual(['jeton', null])
      expect(room.seen.alarm).toBeLessThanOrEqual(Date.now() + 15 * 60_000)
      if (late) { setSystemTime(Date.now() + 25 * 3600_000); refuse() }
      await room.wake().alarm()
      expect([room.job(), world.cf.revoked.length - before, room.seen.codes.includes('autorisation-non-rendue')]).toEqual([undefined, late ? 0 : 1, late])
      setSystemTime()
    }
  } finally { setSystemTime(); console.error = said; await world.stop() }
})
