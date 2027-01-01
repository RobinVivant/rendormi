import { DESK, OFFLINE, able, make, post, use } from './acces.js'

const el = (id) => document.getElementById(id)
/** Names and e-mails were typed by others: they only ever become text. */
const tag = (name, more = {}, ...inside) => { const x = Object.assign(document.createElement(name), more); x.append(...inside.filter((i) => i !== null && i !== undefined && i !== false)); return x }
const day = (at) => new Date(at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })
const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`
let desk = null

const send = async (path, body) => {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
  const answer = await r.json().catch(() => ({}))
  if (r.status === 404 && path === '/registre' && !body?.practice && !body?.letter) throw new Error('dehors')
  if (!r.ok) throw new Error(answer.message ?? OFFLINE)
  return answer
}
const failed = (e) => { if (e.message === 'dehors') return door(); el('error').textContent = e instanceof TypeError ? OFFLINE : e.message }

const called = (p) => p.name || 'Sans nom'
const old = (p) => p.version !== desk.version
const chips = (p) => [old(p) && tag('span', { className: 'puce' }, `Version ${p.version}`), p.blocked ? tag('span', { className: 'puce mal' }, 'Bloquée') : tag('span', { className: 'puce bien' }, 'Installée')]
const act = (text, ask, to, p, className = '') => tag('button', { type: 'button', className, onclick: async (e) => {
  if (!confirm(ask)) return
  e.currentTarget.disabled = true
  el('error').textContent = ''
  try { await send('/registre', { practice: p.id, to }); await load() } catch (x) { failed(x) }
} }, text)
function card(p) {
  const rows = [
    ['E-mail', p.email && tag('a', { href: `mailto:${encodeURIComponent(p.email).replace('%40', '@')}` }, p.email)],
    ['Son app', tag('a', { href: p.origin, target: '_blank', rel: 'noopener noreferrer' }, p.origin.replace('https://', ''))],
    ['Version', `${p.version}${old(p) ? `, la dernière est ${desk.version}` : ', à jour'}`],
    ['Installée', day(p.first)], ['Dernière mise à jour', p.last !== p.first && day(p.last)], ['Bloquée', p.blocked && day(p.blocked)],
  ].filter(([, v]) => v)
  return tag('li', {}, tag('details', {},
    tag('summary', {}, tag('b', {}, called(p)), tag('span', { className: 'sous' }, [p.email, `depuis le ${day(p.first)}`].filter(Boolean).join(', ')), tag('span', { className: 'puces' }, ...chips(p))),
    tag('div', { className: 'fiche' }, tag('dl', {}, ...rows.flatMap(([k, v]) => [tag('dt', {}, k), tag('dd', {}, v)])),
      tag('div', { className: 'gestes' }, ...p.blocked
        ? [act('Débloquer', 'Laisser ce compte Cloudflare installer, mettre à jour et écrire à nouveau ?', 'free', p)]
        : [act('Bloquer', 'Bloquer ce compte Cloudflare ? Plus d’installation, de mise à jour ni de message. L’app déjà installée continue.', 'block', p, 'mal'),
          act('Effacer sa fiche', 'Effacer son nom, son e-mail, son adresse et ses messages d’ici ? Son app continue. La fiche revient si elle met à jour.', 'forget', p, 'mal')]))))
}

const KINDS = { probleme: 'Problème', idee: 'Idée', avis: 'Avis' }
/** What someone wrote to us. Their words as they are, then where they come from, then what we do with it. */
function letter(r) {
  const who = r.by === 'coach' ? 'Conseillère' : 'Parent', to = r.email ?? (r.by === 'coach' ? r.hers : null), from = r.name || 'Cabinet effacé du registre'
  const when = new Date(r.at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const quote = r.text.slice(0, 500).split('\n').map((l) => `> ${l}`).join('\n')
  const rows = [
    ['De', `${who}, ${from}`], ['E-mail', to ?? 'Pas d’adresse laissée'], ['Reçu', when], ['Version', `${r.version}${r.version === desk.version ? ', la dernière' : `, la dernière est ${desk.version}`}`],
    ['Appareil', r.device], ['Navigateur', r.agent], ['Derniers écrans', r.trail || 'aucun depuis l’ouverture'], ['Traité', r.done && day(r.done)],
  ].filter(([, v]) => v)
  const sort = (text, to, className = '') => tag('button', { type: 'button', className, onclick: async (e) => {
    if (to === 'erase' && !confirm('Effacer ce message pour de bon ?')) return
    e.currentTarget.disabled = true
    el('error').textContent = ''
    try { await send('/registre', { letter: r.id, to }); await load() } catch (x) { failed(x) }
  } }, text)
  return tag('li', {}, tag('details', {},
    tag('summary', {}, tag('b', { className: 'dit' }, r.text), tag('span', { className: 'sous' }, `${from}, ${when}`), tag('span', { className: 'puces' }, tag('span', { className: r.kind === 'probleme' ? 'puce mal' : 'puce' }, KINDS[r.kind]), tag('span', { className: 'puce' }, who))),
    tag('div', { className: 'fiche' }, tag('p', { className: 'mots' }, r.text), tag('dl', {}, ...rows.flatMap(([k, v]) => [tag('dt', {}, k), tag('dd', {}, v)])),
      tag('div', { className: 'gestes' },
        to && tag('a', { href: `mailto:${encodeURIComponent(to).replace('%40', '@')}?subject=${encodeURIComponent('Votre message à Rendormi')}&body=${encodeURIComponent(`\n\n${quote}`)}` }, 'Répondre'),
        r.done ? sort('À revoir', 'open') : sort('Traité', 'done'), sort('Effacer', 'erase', 'mal')))))
}
function letters() {
  const kind = el('sorte').querySelector('[aria-pressed=true]').value, seen = desk.letters.filter((r) => !kind || r.kind === kind), open = seen.filter((r) => !r.done), done = seen.filter((r) => r.done)
  el('sorte').hidden = !desk.letters.length
  el('a-lire').hidden = !open.length
  el('a-lire').textContent = `${open.length} à traiter`
  el('messages').hidden = !open.length
  el('messages').replaceChildren(...open.map(letter))
  el('finis').hidden = !done.length
  el('finis').querySelector('summary').textContent = plural(done.length, 'traité')
  el('finis').querySelector('ul').replaceChildren(...done.map(letter))
  el('calme').textContent = open.length ? '' : done.length ? 'Tout est traité.' : kind ? 'Aucun message de cette sorte.' : 'Aucun message pour l’instant. Les parents et les conseillères en envoient depuis leurs réglages, avec « Écrire un message ».'
}
for (const b of el('sorte').children) b.addEventListener('click', () => { for (const x of el('sorte').children) x.setAttribute('aria-pressed', String(x === b)); letters() })

function list() {
  const words = el('cherche').value.trim().toLowerCase()
  const found = desk.practices.filter((p) => [called(p), p.email, p.origin].join(' ').toLowerCase().includes(words))
  el('fiches').replaceChildren(...found.map(card))
  el('aucune').textContent = found.length ? '' : words ? 'Personne ne correspond.' : 'Aucune app installée pour l’instant.'
}
el('cherche').addEventListener('input', list)

function paint() {
  const { practices, month } = desk, late = practices.filter(old).length, shut = practices.filter((p) => p.blocked).length, stops = month.stopped.reduce((n, s) => n + s.n, 0)
  el('etat').hidden = !desk.full
  el('etat').textContent = 'Le maximum d’installations pour aujourd’hui est atteint : c’est peut-être un robot. Tout repart à minuit, heure universelle.'
  el('chiffres').replaceChildren(...[
    ['Apps installées', practices.length, [late ? `${late} pas à la dernière version` : practices.length ? 'toutes à jour' : '', shut && plural(shut, 'bloquée')].filter(Boolean).join(', ')],
    ['Nouvelles en 30 jours', month.installed, month.started ? `${plural(month.started, 'demande')}, mises à jour comprises` : ''],
    ['Mises à jour en 30 jours', month.updated, ''],
    ['Arrêtées en route en 30 jours', stops, month.stopped.slice(0, 3).map((s) => `${s.code} : ${s.n}`).join(', ')],
  ].map(([what, n, more]) => tag('div', {}, tag('dt', {}, what), tag('dd', {}, String(n)), more && tag('dd', { className: 'plus' }, more))))
  letters()
  list()
}
async function load() {
  desk = await send('/registre')
  el('porte').hidden = true
  el('bureau').hidden = el('sortir').hidden = false
  paint()
}

/** The way in. `code`: the link made on our own computer, which lets this device make its access. */
function door(code) {
  el('bureau').hidden = el('sortir').hidden = true
  el('porte').hidden = false
  if (code) { el('porte-lead').textContent = 'Créez votre clé : votre visage, votre empreinte ou le code de cet appareil ouvrira cette page.'; el('entrer').textContent = 'Créer ma clé' }
  if (!able) { el('entrer').disabled = true; el('porte-error').textContent = 'Ce navigateur ne sait pas garder de clé.' }
  el('entrer').onclick = async () => {
    el('entrer').disabled = true
    el('porte-error').textContent = ''
    const got = code ? await make(DESK, 'Administration').then((pass) => ({ code, pass }), () => null) : await use().then(({ proof }) => ({ proof }), () => null)
    if (got) await enter(got); else el('porte-error').textContent = 'Aucune clé n’a répondu ici.'
    el('entrer').disabled = false
  }
}
async function enter(what) {
  const { message } = await post('/admin/entree', what).catch(() => ({ message: OFFLINE }))
  if (message) { door(); el('porte-error').textContent = message } else await load().catch(failed)
}
el('sortir').addEventListener('click', async () => { await post('/admin/sortie', {}).catch(() => undefined); desk = null; for (const id of ['fiches', 'messages']) el(id).replaceChildren(); el('finis').querySelector('ul').replaceChildren(); door() })

const [, kind, value] = location.hash.match(/^#([ca])=(\S+)$/) ?? []
if (kind) history.replaceState(null, '', '/admin')
if (kind === 'a') void enter({ proof: value })
else if (kind === 'c') door(value)
else void load().catch(failed)
