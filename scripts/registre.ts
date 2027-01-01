/**
 * The book of installations, from our own computer only.
 *   bun scripts/registre.ts          the apps installed, oldest first
 *   bun scripts/registre.ts acces    a link that lets one device make its access to rendormi.com/admin, once
 * SITE: another site than the real one. The key is in ~/.secrets/rendormi-registre.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

const site = process.env.SITE ?? 'https://rendormi.com'
const key = (await Bun.file(join(homedir(), '.secrets/rendormi-registre')).text()).trim()
async function ask<T>(body?: object): Promise<T> {
  const r = await fetch(`${site}/registre`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${key}` }, body: body && JSON.stringify(body) })
  const answer = await r.json().catch(() => ({ message: `${r.status}` })) as T & { message?: string }
  if (!r.ok) { console.error(answer.message); process.exit(1) }
  return answer
}
const [task] = process.argv.slice(2)
if (!task) for (const p of (await ask<{ practices: { name: string; origin: string; version: string; first: number; blocked: number | null }[] }>()).practices.reverse()) console.log(new Date(p.first).toLocaleDateString('fr-FR'), p.version, p.origin, p.name, p.blocked ? '(bloquée)' : '')
else if (task === 'acces') console.log(`${site}/admin#c=${(await ask<{ code: string }>({ door: true })).code}`)
else { console.error('acces, ou rien pour la liste'); process.exit(1) }
