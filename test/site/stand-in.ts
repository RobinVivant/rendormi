import { fakeCloudflare } from '../installer/fake.ts'

interface Capture { id: string; status: string; amount: { currency_code: string; value: string }; seller_receivable_breakdown?: object }
interface Order { id: string; status: string; invoice_id: string; amount: { currency_code: string; value: string }; back: string; cancel: string; captures: Capture[] }

/** Stands for PayPal, as strict as the real one: money moves once, only for an order the buyer approved, and one invoice number is never paid twice. */
export function fakePaypal() {
  const orders = new Map<string, Order>(), done = new Map<string, Response>(), calls: string[] = []
  const state = { /** Does not answer. */ down: false, /** The next capture is refused, she may choose another card. */ declined: false, /** The money is only promised. */ pending: false, /** Another tab is asking the same thing. */ busy: false }
  /** Orders too old for PayPal to remember. */
  const forgotten: Order[] = []
  const say = (x: unknown, status = 200) => Response.json(x, { status })
  const shown = (o: Order, links: object[] = []) => ({ id: o.id, status: o.status, links, ...(o.captures.length && { payer: { email_address: 'acheteuse@exemple.fr' } }), purchase_units: [{ invoice_id: o.invoice_id, amount: o.amount, ...(o.captures.length && { payments: { captures: o.captures } }) }] })
  async function answer(method: string, path: string, headers: Headers, body: string): Promise<Response> {
    if (path === '/v1/oauth2/token') return headers.get('authorization') === `Basic ${btoa('marchand:secret')}` && body === 'grant_type=client_credentials' ? say({ access_token: 'jeton-paypal', expires_in: 3600 }) : say({ error: 'invalid_client' }, 401)
    if (headers.get('authorization') !== 'Bearer jeton-paypal') return say({}, 401)
    if (method === 'POST' && path === '/v2/checkout/orders') {
      const { intent, purchase_units: [unit], payment_source } = JSON.parse(body), { return_url, cancel_url, shipping_preference } = payment_source.paypal.experience_context
      if (intent !== 'CAPTURE' || shipping_preference !== 'NO_SHIPPING' || unit.items[0].unit_amount.value !== unit.amount.value || unit.amount.breakdown.item_total.value !== unit.amount.value) return say({ details: [{ issue: 'INVALID' }] }, 422)
      const o: Order = { id: `COMMANDE${orders.size + forgotten.length}AAAAA`, status: 'PAYER_ACTION_REQUIRED', invoice_id: unit.invoice_id, amount: { currency_code: unit.amount.currency_code, value: unit.amount.value }, back: return_url, cancel: cancel_url, captures: [] }
      orders.set(o.id, o)
      return say(shown(o, [{ rel: 'self', href: 'x' }, { rel: 'payer-action', href: `https://www.sandbox.paypal.com/checkoutnow?token=${o.id}` }]))
    }
    const taken = path.match(/^\/v2\/payments\/captures\/(\w+)$/)?.[1]
    if (taken) { const c = [...orders.values(), ...forgotten].flatMap((x) => x.captures).find((x) => x.id === taken); return c ? say(c) : say({ name: 'RESOURCE_NOT_FOUND' }, 404) }
    const [, id, capture] = path.match(/^\/v2\/checkout\/orders\/(\w+)(\/capture)?$/) ?? [], o = orders.get(id!)
    if (!o) return say({ details: [{ issue: 'INVALID_RESOURCE_ID' }] }, 404)
    if (method === 'GET' && !capture) return say(shown(o))
    if (state.busy) { state.busy = false; return say({ details: [{ issue: 'PREVIOUS_REQUEST_IN_PROGRESS' }] }, 409) }
    if (o.captures.length) return say({ details: [{ issue: 'ORDER_ALREADY_CAPTURED' }] }, 422)
    if (o.status !== 'APPROVED') return say({ details: [{ issue: 'ORDER_NOT_APPROVED' }] }, 422)
    if (state.declined) { state.declined = false; return say({ details: [{ issue: 'INSTRUMENT_DECLINED' }], links: [{ rel: 'redirect', href: `https://www.sandbox.paypal.com/checkoutnow?token=${id}` }] }, 422) }
    if ([...orders.values()].some((x) => x !== o && x.invoice_id === o.invoice_id && x.captures.length)) return say({ details: [{ issue: 'DUPLICATE_INVOICE_ID' }] }, 422)
    o.status = 'COMPLETED'
    o.captures.push({ id: `PRISE${o.id}`, status: state.pending ? 'PENDING' : 'COMPLETED', amount: o.amount, seller_receivable_breakdown: { net_amount: { currency_code: 'EUR', value: '144.86' } } })
    return say(shown(o), 201)
  }
  return {
    orders, calls, state,
    forget: (id: string) => { forgotten.push(orders.get(id)!); orders.delete(id) },
    /** We give all the money back, from PayPal's own pages. */
    refund: () => { for (const o of orders.values()) for (const c of o.captures) c.status = 'REFUNDED' },
    /** What the buyer does on PayPal's page. */
    approve: (id: string) => { orders.get(id)!.status = 'APPROVED'; return `${orders.get(id)!.back}?token=${id}&PayerID=ACHETEUSE` },
    async net(method: string, path: string, headers: Headers, body: string) {
      calls.push(`${method} ${path}`)
      if (state.down) return new Response('oups', { status: 503 })
      const once = headers.get('paypal-request-id'), key = `${method} ${path} ${once}`
      if (once && done.has(key)) return done.get(key)!.clone()
      const r = await answer(method, path, headers, body)
      if (once && r.ok) done.set(key, r.clone())
      return r
    },
  }
}

/** Bun's own reader forgets the type of each file, and that type is what Cloudflare would serve it as. */
async function formOf(r: Request): Promise<FormData> {
  const mark = `--${r.headers.get('content-type')!.match(/boundary="?([^";]+)/)![1]}`, all = Buffer.from(await r.arrayBuffer()), form = new FormData()
  for (let at = all.indexOf(mark) + mark.length, next; (next = all.indexOf(mark, at)) > 0; at = next + mark.length) {
    const part = all.subarray(at + 2, next - 2), cut = part.indexOf('\r\n\r\n'), head = part.subarray(0, cut).toString(), bytes = part.subarray(cut + 4)
    form.append(head.match(/ name="([^"]*)"/)![1]!, new File([new Uint8Array(bytes)], head.match(/filename="([^"]*)"/)?.[1] ?? '', { type: head.match(/content-type: (.*)/i)?.[1] ?? '' }))
  }
  return form
}

/** Both, at one address of this computer: `/https/<host>/<path>` is who the site believes it is speaking to. */
export function standIn(slow = 0) {
  const cf = fakeCloudflare(), pp = fakePaypal()
  cf.open('mine', 'jeton')
  const server = Bun.serve({ port: 0, async fetch(r) {
    const url = new URL(r.url), [, host, path] = url.pathname.match(/^\/https\/([^/]+)(.*)$/)!
    if (slow && /\/scripts/.test(path!)) await Bun.sleep(slow)
    if (host === 'api-m.sandbox.paypal.com') return pp.net(r.method, path!, r.headers, await r.text())
    const form = r.headers.get('content-type')?.startsWith('multipart/')
    try { return await cf.net(`https://${host}${path}${url.search}`, { method: r.method, headers: r.headers, body: r.method === 'GET' ? undefined : form ? await formOf(r) : await r.text() }) }
    // An address without its certificate yet: no answer at all.
    catch { return new Response(null, { status: 599 }) }
  } })
  return { cf, pp, at: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
}
