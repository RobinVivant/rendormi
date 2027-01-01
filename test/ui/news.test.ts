import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Page } from 'playwright'
import { dateOf, instant } from '../../src/shared/time.ts'
import { closeBrowser, phone, shot } from '../phone.ts'
import { pushKey, pushService } from '../push-service.ts'
import { startServer } from '../server.ts'

const push = pushService()
const today = dateOf(Date.now())
let live: Awaited<ReturnType<typeof startServer>>
beforeAll(async () => { live = await startServer({ Papa: 'parent', Maman: 'parent', Coach: 'coach' }, { PUSH_KEY: await pushKey(), PUSH_TEST_ORIGIN: push.origin }) }, 60_000)
afterAll(async () => { await closeBrowser(); await live.stop(); push.stop() })

const put = (who: string, ...plans: { id: string; text: string }[]) => fetch(`${live.url}/api/ops`, { method: 'POST', headers: { cookie: `rendormi=${live.tokens[who]}` }, body: JSON.stringify({ ops: plans.map((p) => ({ id: crypto.randomUUID(), at: Date.now(), type: 'plan.put', plan: { ...p, from: today } })) }) })
const add = (who: string, ...texts: string[]) => put(who, ...texts.map((text) => ({ id: crypto.randomUUID(), text })))
const open = async (page: Page, who: string) => {
  await page.clock.setFixedTime(instant(today, '15:00'))
  await page.goto(`${live.url}/#k=${live.tokens[who]}`)
  await page.locator('.board').waitFor()
  await page.waitForLoadState('networkidle')
}

test('a plan nobody read yet stays announced until it is opened', async () => {
  await put('Coach', { id: 'coucher', text: 'Posé éveillé au coucher' })
  await add('Papa', 'Deux siestes', 'Bruits blancs')
  const { context, page, errors } = await phone({ serviceWorkers: 'block' })
  const notice = page.locator('.notice')
  await open(page, 'Papa')
  // His own are no news to him.
  await notice.getByText('Coach a ajouté une consigne.').waitFor()
  const edges = (css: string) => page.locator(css).first().evaluate((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right] })
  expect(await edges('.notice')).toEqual(await edges('.now-tile'))
  await shot(page, '6-rappel')
  await notice.getByRole('button', { name: 'Lire' }).click()
  await page.getByRole('dialog', { name: 'Consignes' }).getByText('Posé éveillé au coucher').first().waitFor()
  await page.getByRole('button', { name: 'Fermer' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  expect(await notice.count()).toBe(0)
  await page.reload()
  await page.locator('.board').waitFor()
  expect(await notice.count()).toBe(0)
  // Changed by someone else, it is news again. By himself, it is not.
  await put('Papa', { id: 'coucher', text: 'Posé éveillé' })
  await page.reload()
  await page.locator('.t-fil').getByText('Consigne modifiée').waitFor()
  expect(await notice.count()).toBe(0)
  await put('Coach', { id: 'coucher', text: 'Posé bien éveillé' })
  await notice.getByText('Coach a modifié une consigne.').waitFor()
  // Read from the thread, it is read.
  await page.getByRole('button', { name: 'Ouvrir Le fil' }).click()
  await page.getByRole('dialog', { name: 'Le fil' }).getByRole('button', { name: /Consigne modifiée/ }).first().click()
  await page.getByRole('dialog', { name: 'Consigne', exact: true }).getByText('Modifiée par Coach').waitFor()
  await notice.waitFor({ state: 'detached' })
  // The other parent has not read anything on this phone.
  await page.goto('about:blank')
  await open(page, 'Maman')
  await notice.getByText('Coach et Papa ont ajouté ou modifié 3 consignes.').waitFor()
  // The consultant is never told.
  await page.goto('about:blank')
  await open(page, 'Coach')
  expect(await notice.count()).toBe(0)
  expect(errors).toEqual([])
  await context.close()
}, 30_000)

/** The test browser has no push service, so the phone's side of it is played here. */
async function withPush(page: Page, name: string, permission: 'default' | 'denied') {
  const sub = await push.phone(name)
  await page.addInitScript(({ sub, permission }) => {
    let mine: object | null = null
    const real = { ...sub, toJSON: () => sub, unsubscribe: async () => { mine = null; return true } }
    const manager = { getSubscription: async () => mine, subscribe: async (o: { applicationServerKey: string }) => {
      if (!navigator.userActivation?.isActive) throw new Error('not from a press')
      if (!/^B[\w-]{86}$/.test(o.applicationServerKey)) throw new Error('key')
      N.permission = 'granted'; mine = real; return real
    } }
    const N: { permission: NotificationPermission } = { permission }
    Object.defineProperty(window, 'Notification', { value: N, configurable: true })
    Object.defineProperty(window, 'PushManager', { value: class {}, configurable: true })
    Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { get: () => manager, configurable: true })
  }, { sub, permission })
}

test('turned on in the settings with one press, then off', async () => {
  const { context, page, errors } = await phone()
  await withPush(page, 'papa', 'default')
  await open(page, 'Papa')
  await page.getByRole('button', { name: 'Réglages' }).click()
  await page.getByRole('button', { name: 'Activer les notifications' }).click()
  await page.getByText('Une première notification arrive.').waitFor()
  await page.getByText('Activées sur cet appareil, pour :').waitFor()
  await shot(page, '6-reglages')
  expect(push.received.splice(0).map((r) => r.message.title)).toEqual(['Notifications activées'])
  await add('Coach', 'Chambre à 19 °C')
  for (let i = 0; i < 40 && !push.received.length; i++) await Bun.sleep(50)
  expect(push.received.splice(0).map((r) => r.message)).toEqual([{ title: 'Nouvelle consigne', body: 'Coach : Chambre à 19 °C', to: `/f/${live.id}/#consigne` }])

  // The notification is pressed while the app is open: it goes to the plans, unless a form is being filled in.
  const press = () => page.evaluate(() => { navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { to: '#consigne' } })) })
  await page.getByRole('button', { name: 'Fermer' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Remarque', exact: true }).click()
  await page.getByRole('dialog').getByRole('textbox', { name: 'Remarque' }).fill('En train d’écrire')
  await press()
  await page.waitForTimeout(300)
  expect(await page.getByRole('dialog').getByRole('textbox', { name: 'Remarque' }).inputValue()).toBe('En train d’écrire')
  expect(await page.getByRole('dialog', { name: 'Consignes' }).count()).toBe(0)
  await page.getByRole('dialog').getByRole('button', { name: 'Fermer' }).click()
  await press()
  await page.getByRole('dialog', { name: 'Consignes' }).getByText('Chambre à 19 °C').first().waitFor()
  await page.getByRole('button', { name: 'Fermer' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })

  // Each phone chooses what it rings for, and a choice made without network leaves later.
  await page.getByRole('button', { name: 'Réglages' }).click()
  const kept = async (mutes: string) => { for (let i = 0; i < 20; i++) { if (live.read('SELECT mutes FROM devices')[0]!.mutes === mutes) return; await Bun.sleep(100) } throw new Error(`not ${mutes}`) }
  const box = (name: string) => page.getByRole('checkbox', { name })
  // Nobody chose yet: a waking noted by one parent does not wake the other.
  expect(await box('Ce qui est noté la nuit').isChecked()).toBe(false)
  await kept('nuit')
  await box('Ce qui est noté la nuit').check()
  await kept('')
  await box('Ce qui est noté la nuit').uncheck()
  await kept('nuit')
  // Whoever reads the night again knows it: only the consultant can be told.
  expect(await box('La nuit, une fois relue').count()).toBe(0)
  await context.setOffline(true)
  await box('Ce qui est noté le jour').uncheck()
  await page.getByText('ce choix partira à la prochaine ouverture').waitFor()
  await context.setOffline(false)
  expect(await box('Consignes, notes vocales et documents').isChecked()).toBe(true)

  await page.getByRole('button', { name: 'Désactiver' }).click()
  await page.getByRole('button', { name: 'Activer les notifications' }).waitFor()
  expect(live.read('SELECT count(*) AS n FROM devices')).toEqual([{ n: 0 }])
  expect(errors).toEqual([])
  await context.close()
}, 40_000)

test('the settings say what to do when they cannot be turned on', async () => {
  for (const [permission, says] of [['denied', 'Elles sont refusées pour l’instant.'], [null, 'Mets d’abord l’app sur l’écran d’accueil']] as const) {
    const { context, page } = await phone()
    if (permission) await withPush(page, 'refus', permission)
    else await page.addInitScript(() => { delete (window as { PushManager?: unknown }).PushManager })
    await open(page, 'Papa')
    await page.getByRole('button', { name: 'Réglages' }).click()
    await page.getByText(says).waitFor()
    expect(await page.getByRole('button', { name: 'Activer les notifications' }).count()).toBe(0)
    await context.close()
  }
}, 30_000)

test('signing out works even when the background part of the app never installed', async () => {
  const { context, page } = await phone({ serviceWorkers: 'block' })
  await withPush(page, 'bloque', 'default')
  await open(page, 'Papa')
  await page.getByRole('button', { name: 'Réglages' }).click()
  await page.getByRole('button', { name: 'Se déconnecter' }).click()
  await page.getByText('Colle le lien que ta conseillère t’a envoyé').waitFor()
  await context.close()
}, 20_000)
