import { OFFLINE, able, kept, make, placeOf, post } from './acces.js'

const el = (id) => document.getElementById(id)
/** One step at a time, and without the story of the home page around it. */
const show = (id) => { document.documentElement.dataset.seul = ''; for (const m of document.querySelectorAll('.etape')) m.hidden = m.id !== id; scrollTo(0, 0) }
const STEPS = [...document.querySelectorAll('#steps li')]
const query = new URLSearchParams(location.search)
/** The address of an app already installed, when she comes from it to update. */
const origin = query.get('maj')
let sale = 'fermée', account = false, trial = false
/** Her app, when she already has one: known by this browser, or by what the licence it keeps has already opened. */
let home = placeOf(kept.get('adresse') ?? '') ? { origin: kept.get('adresse'), name: kept.get('nom') } : null
const TITLE = [el('title').innerHTML, el('lead').textContent]

function stuck({ message, code }) {
  el('why').textContent = message
  el('code').textContent = code ? `Code à nous donner si cela continue : ${code}` : ''
  show('stuck')
}

/** What the server is doing, asked every second. Closing the page stops nothing. */
async function follow(job) {
  show('doing')
  history.replaceState(null, '', `/#${job}`)
  let misses = 0
  for (;;) {
    const s = await fetch(`/suivi/${job}`).then((r) => r.json(), () => null)
    if (!s && ++misses > 20) return stuck({ message: 'La connexion est perdue. L’installation continue peut-être : réessayez dans un instant.' })
    if (s) misses = 0
    if (s?.stopped) { if (kept.get('essai') === job) kept.set('essai'); return stuck(s.stopped) }
    if (s?.link) return finish(job, s)
    const now = STEPS.findIndex((li) => li.dataset.step === s?.step)
    if (now >= 0) STEPS.forEach((li, i) => { li.className = i < now ? 'past' : i === now ? 'now' : ''; if (i === now) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current') })
    await new Promise((r) => setTimeout(r, 1000))
  }
}

/** The last step: how she will find her app again. Without it, the button that opens it is all there is.
 * After an update she has that already: her key still works, and her app asks for one if she has none. `has`: unless she came because she lost it. */
function access(link, name, has) {
  const { origin } = new URL(link), place = placeOf(origin)
  kept.set('adresse', origin)
  if (name) kept.set('nom', name)
  if (has) {
    el('open-note').hidden = true
    // The link opens once. Pressed again, the button leads to her app all the same.
    return el('open').addEventListener('click', () => setTimeout(() => { el('open').href = origin }), { once: true })
  }
  if (!able || !place) return
  el('done-lead').textContent = 'Votre app vous attend. Une dernière chose : comment vous la retrouverez.'
  el('pass-box').hidden = false
  el('open').className = 'plain'
  el('open').textContent = 'Plus tard, ouvrir mon app'
  el('open-note').hidden = true
  el('pass').onclick = async () => {
    el('pass').disabled = true
    el('pass-error').textContent = ''
    const pass = await make(place, name || kept.get('nom') || 'Mon cabinet').catch(() => null)
    el('pass').disabled = false
    if (pass) location.href = `${link}&p=${pass}`
    else el('pass-error').textContent = 'Rien n’a été créé. Réessayez, ou ouvrez votre app : elle vous le proposera.'
  }
  // The link opens once: a key made here after it would be known to her device and refused by her app.
  el('open').addEventListener('click', () => {
    el('pass-box').hidden = true
    el('done-lead').textContent = 'Votre app s’est ouverte à côté. Elle vous proposera de créer votre clé.'
    setTimeout(() => { el('open').href = origin; el('open').className = 'go'; el('open').textContent = 'Ouvrir mon app' })
  }, { once: true })
}

function finish(job, { link, trial, keep, until, updated, practice }) {
  el('open').href = link
  if (updated && !trial) { el('done-title').textContent = 'À jour.'; el('done-lead').textContent = 'Vos familles et leurs journaux n’ont pas bougé. Si vous avez une clé, elle marche toujours.' }
  show('done')
  if (!trial) return access(link, practice, updated && !kept.get('perdu'))
  el('until').textContent = new Date(until).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  el('keep-box').hidden = false
  const mine = kept.get('licence')
  if (mine) el('keep-licence').value = mine
  const open = (href) => { el('keep').href = href; el('keep').hidden = false; el('keep-form').hidden = true; kept.set('essai') }
  if (keep) return open(keep)
  kept.set('essai', job)
  el('keep-form').onsubmit = async (e) => {
    e.preventDefault()
    el('keep-ask').disabled = true
    const licence = el('keep-licence').value, answer = await post('/garde', { job, licence }).catch(() => ({ message: OFFLINE }))
    el('keep-ask').disabled = false
    el('keep-error').textContent = answer.message ?? ''
    if (answer.keep) { kept.set('licence', licence); open(answer.keep) }
  }
}

/** To PayPal's own page, and back here. */
async function buy(button, error) {
  button.disabled = true
  kept.set('nom', el('practice').value.trim())
  kept.set('email', el('email').value.trim())
  const answer = await post('/achat', {}).catch(() => ({ message: OFFLINE }))
  if (answer.go) location.href = answer.go
  else { button.disabled = false; error.textContent = answer.message }
}
el('buy').addEventListener('click', () => void buy(el('buy'), el('error')))
el('keep-buy').addEventListener('click', () => void buy(el('keep-buy'), el('keep-error')))
addEventListener('pageshow', () => { el('buy').disabled = el('keep-buy').disabled = false })

/** What she gets by updating: the newest above the button, the others below, one press away. An app that does not say its version is only told the newest. */
function tell(all) {
  const since = query.get('de'), fresh = all.filter((n, i) => since ? n.version.localeCompare(since, 'en', { numeric: true }) > 0 : i === 0)
  if (!fresh.length) return
  const tag = (name, text, ...inside) => { const e = document.createElement(name); e.append(...inside); if (text) e.textContent = text; return e }
  const points = (n) => tag('ul', '', ...n.points.map((p) => tag('li', p)))
  const [first, ...before] = fresh
  el('nouveau').append(tag('h3', first.title), points(first))
  el('avant').append(...before.map((n) => tag('details', '', tag('summary', n.title), points(n))))
  el('nouveau').hidden = false
  el('avant').hidden = !before.length
}

/** What can be done from here, given what she has. */
function offer(typing = false) {
  const mine = kept.get('licence'), here = Boolean(home) && !origin && !typing
  const ready = Boolean(origin || mine || typing)
  el('chez').hidden = !here
  el('form').hidden = here
  if (!origin) {
    el('title').innerHTML = here ? 'Votre app est <em>déjà installée.</em>' : TITLE[0]
    el('lead').textContent = here ? `${home.name ? `«\u00a0${home.name}\u00a0»` : 'Elle'} est sur votre compte Cloudflare, avec vos familles.` : TITLE[1]
  }
  if (here) {
    el('chez-ouvre').href = home.origin
    el('chez-maj').hidden = !home.old
    el('chez-va').href = `/?maj=${encodeURIComponent(home.origin)}${home.version ? `&de=${home.version}` : ''}`
    el('chez-licence').hidden = !mine
  }
  if (home) { el('chez-moi').href = home.origin; el('chez-moi').textContent = 'Mon app' }
  el('mine').hidden = !mine || Boolean(origin) || typing || here
  for (const code of document.querySelectorAll('.mine code')) code.textContent = mine ?? ''
  if (mine) el('mine-file').href = URL.createObjectURL(new Blob([`Ma licence Rendormi\n\n${mine}\n\nElle installe l’app sur un seul compte Cloudflare, depuis https://rendormi.com\n`], { type: 'text/plain;charset=utf-8' }))
  el('licence-field').hidden = !typing
  el('licence').required = typing
  el('own').hidden = !ready
  el('own').disabled = !account
  el('buy').hidden = ready || sale === 'fermée'
  el('have').hidden = ready
  el('trial').hidden = Boolean(origin) || !trial
  // The name is only asked once it can serve.
  el('practice-field').hidden = Boolean(origin) || !(ready || trial)
  el('practice').required = !el('practice-field').hidden
  el('email-field').hidden = Boolean(origin) || !ready
  // The trial, on the same form, does without.
  el('email').required = !el('email-field').hidden && !trial
  el('demo').hidden = ready
  // One button stands out: the one that leads somewhere today.
  el('demo').className = sale === 'fermée' && !trial ? 'go' : 'other'
  el('try').className = !ready && sale === 'fermée' ? 'go' : 'other'
  el('keep-buy').hidden = sale === 'fermée' || Boolean(mine)
  el('own-note').textContent = !ready ? sale === 'fermée' ? `Les ventes ouvrent bientôt.${trial ? ' L’essai, lui, marche déjà.' : ''}` : 'Une seule fois, sans abonnement, mises à jour comprises. Vous payez sur la page de PayPal.'
    : account ? (origin ? 'Si la nouvelle version ne démarre pas, l’ancienne revient toute seule. ' : '') + 'Cloudflare vous demande de vous connecter, avec Google si vous voulez, puis d’appuyer sur « Autoriser ». S’il faut d’abord confirmer votre e-mail, faites-le, puis revenez ici. L’autorisation est rendue dès que c’est fini.'
    : 'Pas encore ouvert : il faut d’abord enregistrer cette page auprès de Cloudflare.'
}
for (const id of ['have', 'chez-autre']) el(id).addEventListener('click', () => { offer(true); el('licence').focus() })
for (const b of document.querySelectorAll('.copy')) b.addEventListener('click', () => void navigator.clipboard.writeText(kept.get('licence') ?? '').then(() => { b.textContent = 'Copiée' }, () => { b.textContent = 'Sélectionnez-la pour la copier' }))

el('form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const how = e.submitter?.value ?? 'compte'
  if (how === 'essai' && !el('agree').checked) { el('error').textContent = 'Cochez d’abord la case des conditions de Cloudflare.'; el('agree').focus(); return }
  el('error').textContent = ''
  const buttons = [...document.querySelectorAll('#form button')], were = buttons.map((b) => b.disabled)
  for (const b of buttons) b.disabled = true
  kept.set('perdu')
  const typed = el('licence-field').hidden ? kept.get('licence') : el('licence').value
  const answer = await post('/commence', { how, practice: el('practice').value, email: el('email').value, agreed: el('agree').checked, licence: how === 'compte' && !origin ? typed : undefined, update: Boolean(origin) }).catch(() => ({ message: OFFLINE }))
  buttons.forEach((b, i) => { b.disabled = were[i] })
  if (answer.go) { if (typed && !origin) kept.set('licence', typed); location.href = answer.go }
  else if (answer.job) void follow(answer.job)
  else el('error').textContent = answer.message
})
el('agree').addEventListener('change', () => { el('error').textContent = '' })
el('again').addEventListener('click', () => { history.replaceState(null, '', '/'); show('ask') })

const PAID = {
  annule: 'Le paiement n’a pas été fait. Rien n’a été pris.',
  refuse: 'PayPal a refusé ce paiement. Rien n’a été pris.',
  attente: 'PayPal attend encore votre argent. Votre licence, ci-dessous, marchera dès qu’il arrive.',
  inconnu: 'PayPal ne répond pas, et votre paiement est peut-être passé. Ne payez pas une seconde fois.',
  perdu: 'Cet achat n’a pas été commencé dans ce navigateur. Revenez dans celui où vous avez appuyé sur « Acheter ».',
}
const hash = location.hash.slice(1), paid = query.get('paiement')
const licence = hash.match(/^licence=(RDM-[0-9A-Z-]{29})$/)?.[1]
if (licence) {
  kept.set('licence', licence)
  // The licence leaves the address bar and the history at once.
  history.replaceState(null, '', location.pathname + location.search)
  if (!paid) { el('mine-title').textContent = 'Merci. Voici votre licence' }
}
if (PAID[paid]) { el('notice').textContent = PAID[paid]; el('notice').hidden = false }
if (paid === 'inconnu' && /^[A-Z0-9]{10,40}$/.test(query.get('achat') ?? '')) {
  const again = document.createElement('a')
  again.href = `/achat/retour?token=${query.get('achat')}`; again.textContent = 'Vérifier à nouveau'
  el('notice').append(' ', again)
}
if (kept.get('nom')) el('practice').value = kept.get('nom')
if (kept.get('email')) el('email').value = kept.get('email')
if (origin) {
  el('title').innerHTML = 'Du nouveau, <em>rien à perdre.</em>'
  el('icone').hidden = true
  el('lead').textContent = 'Vos familles, leurs journaux et votre adresse restent en place.'
  el('own').textContent = 'Mettre à jour'
  void fetch('/nouveautes.json').then((r) => r.json()).then(tell).catch(() => undefined)
}
offer()
void fetch('/possible').then((r) => r.json()).then((p) => {
  account = p.account; sale = p.sale; trial = p.trial
  if (p.contact) { el('contact').href = `mailto:${p.contact}`; el('contact').hidden = false }
  for (const x of document.querySelectorAll('.price')) x.textContent = `${p.price} €`
  if (sale === 'essai') { el('notice').hidden = false; el('notice').textContent ||= 'Paiement d’essai : aucun argent n’est pris.' }
  offer(!el('licence-field').hidden)
}, () => undefined)

// The licence knows better than this browser: already used, it leads to her app. Still free, it is there to install one.
if (kept.get('licence') && !origin) void post('/licence', { licence: kept.get('licence') }).then((l) => {
  if (l.installed === undefined || l.installed && !placeOf(l.origin)) return
  if (l.installed && !home) { kept.set('adresse', l.origin); kept.set('nom', l.name) }
  home = l.installed ? { origin: home?.origin ?? l.origin, name: l.name || home?.name, version: l.version, old: l.old } : null
  offer(!el('licence-field').hidden)
}, () => undefined)

const running = kept.get('essai')
if (/^[\w-]{32}$/.test(hash)) void follow(hash)
else if (query.get('refus')) stuck({ message: 'Vous n’avez pas donné l’autorisation à Cloudflare. Rien n’a été installé.' })
// Back from paying: the trial she wanted to keep is still there.
else if (running && !origin && (licence || paid)) void fetch(`/suivi/${running}`).then((r) => r.json()).then((s) => { if (s.link && s.until > Date.now()) finish(running, s); else kept.set('essai') }, () => undefined)
