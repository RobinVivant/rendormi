/**
 * The licence book, from our own computer only.
 *   bun scripts/licence.ts                         the licences, by number
 *   bun scripts/licence.ts offre "Pilote, Camille"  one given, to a pilot or a school
 *   bun scripts/licence.ts remplace <number>        another in place of a lost one; the lost one stops at once
 *   bun scripts/licence.ts deplace <number>         the same, free to go on another Cloudflare account
 *   bun scripts/licence.ts acces                   a link that lets one device make its access to rendormi.com/admin, once
 *   bun scripts/licence.ts arrete <number>          no more installations or updates: a payment taken back, a test
 * The invoice number is on the buyer's PayPal receipt. SITE: another site than the real one. The key is in ~/.secrets/rendormi-registre.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

const site = process.env.SITE ?? 'https://rendormi.com'
const key = (await Bun.file(join(homedir(), '.secrets/rendormi-registre')).text()).trim()
const ask = async (body?: object) => {
  const r = await fetch(`${site}/registre`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${key}` }, body: body && JSON.stringify(body) })
  const answer = await r.json().catch(() => ({ message: `${r.status}` })) as { licence?: string; message?: string; code?: string }
  if (!r.ok) { console.error(answer.message); process.exit(1) }
  return answer
}
const [task, what = ''] = process.argv.slice(2)
if (!task) for (const l of (await ask() as unknown as { licences: { number: string; at: number; installed: boolean; ended: number | null }[] }).licences.reverse()) console.log(new Date(l.at).toLocaleDateString('fr-FR'), l.number, l.ended ? 'arrêtée' : l.installed ? 'installée' : 'pas encore installée')
else if (task === 'acces') console.log(`${site}/admin#c=${(await ask({ door: true })).code}`)
else if (task === 'offre' && what) console.log((await ask({ note: what })).licence)
else if ((task === 'remplace' || task === 'deplace') && what) console.log((await ask({ number: what, free: task === 'deplace' })).licence)
else if (task === 'arrete' && what) { await ask({ number: what, end: true }); console.log('Arrêtée.') }
else { console.error('acces, offre <pour qui>, remplace <numéro>, deplace <numéro> ou arrete <numéro>'); process.exit(1) }
