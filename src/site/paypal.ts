import type { Net } from '../installer/cloudflare.ts'

/** Our PayPal account. `test`: their rehearsal world, where money is false. */
export interface Till { id: string; secret: string; test: boolean }
/** `waiting`: PayPal has not received the money yet. `again`: her payment was refused, she can choose another at this address. */
export type Paid = { is: 'paid'; capture: string; email?: string; net?: string } | { is: 'waiting' } | { is: 'refused' } | { is: 'again'; go: string } | { is: 'not-yet' }

interface Capture { id: string; status: string; amount: { currency_code: string; value: string }; seller_receivable_breakdown?: { net_amount?: { value: string } } }
interface Order { id: string; status: string; payer?: { email_address?: string }; links?: { rel: string; href: string }[]; purchase_units?: { invoice_id?: string; payments?: { captures?: Capture[] } }[] }
interface Refusal { details?: { issue: string }[]; links?: { rel: string; href: string }[] }

/** PayPal does not answer, or not as it should. Nothing is taken for granted: the caller asks again later. */
export class Unsure extends Error {}

export const EUR = 'EUR'
/** She pays on PayPal's own pages: nothing of a card or an account ever passes through here, and the site loads nothing from them. */
export function paypal(net: Net, { id, secret, test }: Till) {
  const at = `https://api-m.${test ? 'sandbox.' : ''}paypal.com`
  let token = '', until = 0
  async function call<T>(method: string, path: string, body?: object, once?: string): Promise<{ status: number; answer: T }> {
    if (until < Date.now()) {
      const r = await net(`${at}/v1/oauth2/token`, { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { authorization: `Basic ${btoa(`${id}:${secret}`)}`, 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' }).catch(() => null)
      const given = await r?.json().catch(() => null) as { access_token?: string; expires_in?: number } | null
      if (!r?.ok || !given?.access_token) throw new Unsure(`paypal token ${r?.status ?? 'network'}`)
      token = given.access_token
      until = Date.now() + ((given.expires_in ?? 60) - 60) * 1000
    }
    // `once`: asked twice, PayPal does it once and gives the first answer again.
    const r = await net(at + path, { method, signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', prefer: 'return=representation', ...(once && { 'paypal-request-id': once }) }, body: body && JSON.stringify(body) }).catch(() => null)
    const answer = await r?.json().catch(() => null) as T | null
    // 409: the same request is still running, from another tab.
    if (!r || !answer || r.status >= 500 || [401, 409, 429].includes(r.status)) { if (r?.status === 401) until = 0; throw new Unsure(`paypal ${path.split('/').at(-1)!.length > 12 ? 'order' : path.split('/').at(-1)} ${r?.status ?? 'network'}`) }
    return { status: r.status, answer }
  }
  /** What an order really paid: our number, our price, and money received. */
  const settled = (order: Order, number: string, price: string): Paid => {
    const [unit] = order.purchase_units ?? [], all = unit?.payments?.captures ?? [], got = all.find((c) => c.status === 'COMPLETED') ?? all.at(-1)
    if (!got) return { is: 'not-yet' }
    if (got.status === 'PENDING') return { is: 'waiting' }
    const right = unit?.invoice_id === number && got.amount.currency_code === EUR && Number(got.amount.value) === Number(price)
    // A part given back is a gesture, not the end of the sale.
    return ['COMPLETED', 'PARTIALLY_REFUNDED'].includes(got.status) && right ? { is: 'paid', capture: got.id, email: order.payer?.email_address, net: got.seller_receivable_breakdown?.net_amount?.value } : { is: 'refused' }
  }
  return {
    async create({ number, price, back, cancel }: { number: string; price: string; back: string; cancel: string }): Promise<{ order: string; go: string }> {
      const amount = { currency_code: EUR, value: price }
      const { status, answer } = await call<Order>('POST', '/v2/checkout/orders', {
        intent: 'CAPTURE',
        purchase_units: [{
          invoice_id: number, description: 'Rendormi, licence pour un cabinet', amount: { ...amount, breakdown: { item_total: amount } },
          items: [{ name: 'Rendormi, licence pour un cabinet', quantity: '1', category: 'DIGITAL_GOODS', unit_amount: amount }],
        }],
        payment_source: { paypal: { experience_context: {
          brand_name: 'Rendormi', locale: 'fr-FR', shipping_preference: 'NO_SHIPPING', user_action: 'PAY_NOW', landing_page: 'NO_PREFERENCE',
          // Money that would only arrive in a week is not offered.
          payment_method_preference: 'IMMEDIATE_PAYMENT_REQUIRED', return_url: back, cancel_url: cancel,
        } } },
      }, `create-${number}`)
      const go = answer.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href
      if (status >= 300 || !go || !/^https:\/\/www\.(sandbox\.)?paypal\.com\//.test(go)) throw new Unsure(`paypal create ${status}`)
      return { order: answer.id, go }
    },
    /** Takes the money she agreed to. Safe to ask again. */
    async capture(order: string, number: string, price: string): Promise<Paid> {
      const { status, answer } = await call<Order & Refusal>('POST', `/v2/checkout/orders/${order}/capture`, {}, `capture-${order}`)
      if (status < 300) return settled(answer, number, price)
      const issue = answer.details?.[0]?.issue
      if (issue === 'ORDER_ALREADY_CAPTURED') return this.read(order, number, price)
      const go = answer.links?.find((l) => l.rel === 'redirect' || l.rel === 'payer-action')?.href
      if (issue === 'INSTRUMENT_DECLINED' && go && /^https:\/\/www\.(sandbox\.)?paypal\.com\//.test(go)) return { is: 'again', go }
      return issue === 'ORDER_NOT_APPROVED' || issue === 'PAYER_ACTION_REQUIRED' ? { is: 'not-yet' } : { is: 'refused' }
    },
    async read(order: string, number: string, price: string): Promise<Paid> {
      const { status, answer } = await call<Order>('GET', `/v2/checkout/orders/${order}`)
      return status < 300 ? settled(answer, number, price) : { is: 'refused' }
    },
    /** Only a clear yes counts: PayPal does not promise to remember a sale for ever, and forgetting is not giving back. */
    async refunded(capture: string): Promise<boolean> {
      const { status, answer } = await call<Capture>('GET', `/v2/payments/captures/${capture}`)
      return status < 300 && answer.status === 'REFUNDED'
    },
  }
}
