import { DESK, OFFLINE, able, make, post, use } from './acces.js'

const el = (id) => document.getElementById(id)
/** Names and e-mails were typed by others: they only ever become text. */
const tag = (name, more = {}, ...inside) => { const x = Object.assign(document.createElement(name), more); x.append(...inside.filter((i) => i !== null && i !== undefined && i !== false)); return x }
const day = (at) => new Date(at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })
const euros = (n) => Number(n).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })
const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`
let desk = null

const send = async (path, body) => {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
  const answer = await r.json().catch(() => ({}))
  if (r.status === 404 && path === '/registre' && !body?.number) throw new Error('dehors')
  if (!r.ok) throw new Error(answer.message ?? OFFLINE)
  return answer
}
const failed = (e) => { if (e.message === 'dehors') return door(); el('error').textContent = e instanceof TypeError ? OFFLINE : e.message }

function licence({ licence: code }, who) {
  el('nouvelle-pour').textContent = who
  el('nouvelle-code').textContent = code
  el('copier').textContent = 'Copier'
  el('nouvelle').showModal()
}
el('copier').addEventListener('click', () => void navigator.clipboard.writeText(el('nouvelle-code').textContent).then(() => { el('copier').textContent = 'Copiée' }, () => { el('copier').textContent = 'Sélectionnez-la pour la copier' }))

const given = (l) => l.number.startsWith('OFFERTE')
const called = (l) => l.name || (given(l) ? l.number.replace(/^OFFERTE-\w+ ?/, '') : desk.orders.find((o) => o.number === l.number)?.email) || 'Sans nom'
/** What she wrote herself, or what PayPal says of whoever paid. */
const mail = (l) => l.email ?? desk.orders.find((o) => o.number === l.number)?.email
const old = (l) => l.version && l.version !== desk.version

function chips(l) {
  const back = desk.orders.find((o) => o.number === l.number)?.back
  if (l.ended) return [tag('span', { className: 'puce mal' }, back ? 'Remboursée' : 'Arrêtée')]
  if (!l.installed) return [tag('span', { className: 'puce' }, 'Pas encore installée')]
  return [old(l) && tag('span', { className: 'puce' }, `Version ${l.version}`), tag('span', { className: 'puce bien' }, 'Installée')]
}
const act = (text, ask, work, className = '') => tag('button', { type: 'button', className, onclick: async (e) => {
  if (!confirm(ask)) return
  e.currentTarget.disabled = true
  el('error').textContent = ''
  try { const answer = await work(); await load(); if (answer.licence) licence(answer, 'À la place de l’ancienne, qui ne marche plus.') } catch (x) { failed(x) }
} }, text)
function card(l) {
  const to = mail(l), rows = [
    ['Licence', l.number], ['E-mail', to && tag('a', { href: `mailto:${encodeURIComponent(to).replace('%40', '@')}` }, to)],
    ['Son app', l.origin && tag('a', { href: l.origin, target: '_blank', rel: 'noopener noreferrer' }, l.origin.replace('https://', ''))],
    ['Version', l.version && `${l.version}${old(l) ? `, la dernière est ${desk.version}` : ', à jour'}`],
    ['Licence créée', day(l.at)], ['Installée', l.first && day(l.first)], ['Dernière mise à jour', l.last && l.last !== l.first && day(l.last)], ['Arrêtée', l.ended && day(l.ended)],
    ['Fiche', l.installed && !l.first && 'Installée avant que ce registre existe : elle se remplira à la prochaine mise à jour.'],
  ].filter(([, v]) => v)
  return tag('li', {}, tag('details', {},
    tag('summary', {}, tag('b', {}, called(l)), tag('span', { className: 'sous' }, [to !== called(l) && to, `depuis le ${day(l.first ?? l.at)}`].filter(Boolean).join(', ')), tag('span', { className: 'puces' }, ...chips(l))),
    tag('div', { className: 'fiche' }, tag('dl', {}, ...rows.flatMap(([k, v]) => [tag('dt', {}, k), tag('dd', {}, v)])),
      tag('div', { className: 'gestes' },
        !l.ended && act('Licence perdue', 'Donner une autre licence à la place ? L’ancienne s’arrête tout de suite. Son app n’est pas touchée.', () => send('/registre', { number: l.number })),
        !l.ended && l.installed && act('Change de compte Cloudflare', 'Donner une autre licence, libre de s’installer sur un autre compte ? L’ancienne s’arrête tout de suite.', () => send('/registre', { number: l.number, free: true })),
        !l.ended && act('Arrêter', 'Arrêter cette licence ? Plus d’installation ni de mise à jour. L’app déjà installée continue. On ne peut pas revenir en arrière.', () => send('/registre', { number: l.number, end: true }), 'mal'),
        l.first && act('Effacer sa fiche', 'Effacer son nom, son e-mail et son adresse d’ici ? Sa licence et son app continuent. La fiche revient si elle met à jour.', () => send('/registre', { number: l.number, forget: true }), 'mal')))))
}

function list() {
  const words = el('cherche').value.trim().toLowerCase()
  const found = desk.licences.filter((l) => [called(l), mail(l), l.number, l.origin].join(' ').toLowerCase().includes(words))
  el('fiches').replaceChildren(...found.map(card))
  el('aucune').textContent = found.length ? '' : words ? 'Personne ne correspond.' : 'Aucune licence pour l’instant.'
}
el('cherche').addEventListener('input', list)

function paint() {
  const { licences, orders, sale } = desk, here = licences.filter((l) => l.installed && !l.ended), late = here.filter(old), paid = orders.filter((o) => o.paid), kept = paid.filter((o) => !o.back)
  const sum = (k) => kept.reduce((n, o) => n + Number(o[k] ?? o.price), 0), gifts = licences.filter(given).length
  el('etat').hidden = sale === 'ouverte'
  el('etat').textContent = sale === 'essai' ? 'Paiements d’essai : aucun argent n’est pris.' : 'Les ventes sont fermées. Seules les licences offertes servent.'
  el('chiffres').replaceChildren(...[
    ['Apps installées', here.length, late.length ? `${late.length} pas à la dernière version` : here.length ? 'toutes à jour' : ''],
    ['Licences vendues', kept.length, paid.length > kept.length ? plural(paid.length - kept.length, 'remboursée') : ''],
    ['Licences offertes', gifts, ''],
    ['Encaissé', euros(sum('net')), kept.some((o) => o.net) ? `sur ${euros(sum('price'))}, frais PayPal ôtés` : ''],
  ].map(([what, n, more]) => tag('div', {}, tag('dt', {}, what), tag('dd', {}, String(n)), more && tag('dd', { className: 'plus' }, more))))
  list()
  const pay = `https://www.${sale === 'ouverte' ? '' : 'sandbox.'}paypal.com/activity/payment/`
  const state = (o) => o.back ? `Remboursé le ${day(o.back)}` : o.paid ? 'Payé' : Date.now() - o.at > 24 * 3600_000 ? 'Abandonné' : 'En cours'
  el('paiements').hidden = !orders.length
  el('paiements').tBodies[0].replaceChildren(...orders.map((o) => tag('tr', {},
    tag('td', {}, day(o.paid ?? o.at)), tag('td', {}, o.capture ? tag('a', { href: pay + o.capture, target: '_blank', rel: 'noopener noreferrer' }, o.number) : o.number), tag('td', {}, o.email ?? ''), tag('td', {}, state(o)),
    tag('td', { className: 'n' }, euros(o.price)), tag('td', { className: 'n' }, o.paid && o.net ? euros(o.net) : ''))))
  el('aucun').textContent = orders.length ? '' : 'Aucun paiement pour l’instant.'
  el('verifier').hidden = !kept.length
}
async function load(check) {
  desk = await send('/registre', check && { check: true })
  el('porte').hidden = true
  el('bureau').hidden = el('sortir').hidden = false
  paint()
}
el('verifier').addEventListener('click', async () => { el('verifier').disabled = true; await load(true).catch(failed); el('verifier').disabled = false })
el('offrir').addEventListener('submit', async (e) => {
  e.preventDefault()
  const who = el('pour').value.trim()
  el('error').textContent = ''
  try { const answer = await send('/registre', { note: who }); el('pour').value = ''; await load(); licence(answer, `Pour ${who}`) } catch (x) { failed(x) }
})

/** The way in. `code`: the link made on our own computer, which lets this device make its access. */
function door(code) {
  el('bureau').hidden = el('sortir').hidden = true
  el('porte').hidden = false
  if (code) { el('porte-lead').textContent = 'Créez votre accès : votre visage, votre empreinte ou le code de cet appareil ouvrira cette page.'; el('entrer').textContent = 'Créer mon accès' }
  if (!able) { el('entrer').disabled = true; el('porte-error').textContent = 'Ce navigateur ne sait pas garder d’accès.' }
  el('entrer').onclick = async () => {
    el('entrer').disabled = true
    el('porte-error').textContent = ''
    const got = code ? await make(DESK, 'Administration').then((pass) => ({ code, pass }), () => null) : await use().then(({ proof }) => ({ proof }), () => null)
    if (got) await enter(got); else el('porte-error').textContent = 'Aucun accès n’a répondu ici.'
    el('entrer').disabled = false
  }
}
async function enter(what) {
  const { message } = await post('/admin/entree', what).catch(() => ({ message: OFFLINE }))
  if (message) { door(); el('porte-error').textContent = message } else await load().catch(failed)
}
el('sortir').addEventListener('click', async () => { await post('/admin/sortie', {}).catch(() => undefined); desk = null; el('fiches').replaceChildren(); el('paiements').tBodies[0].replaceChildren(); door() })

const [, kind, value] = location.hash.match(/^#([ca])=(\S+)$/) ?? []
if (kind) history.replaceState(null, '', '/admin')
if (kind === 'a') void enter({ proof: value })
else if (kind === 'c') door(value)
else void load().catch(failed)
