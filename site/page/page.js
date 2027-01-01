import { OFFLINE, able, kept, make, placeOf, post } from './acces.js'

const el = (id) => document.getElementById(id)
/** One step at a time, and without the story of the home page around it. */
const show = (id) => { document.documentElement.dataset.seul = ''; for (const m of document.querySelectorAll('.etape')) m.hidden = m.id !== id; scrollTo(0, 0) }
const STEPS = [...document.querySelectorAll('#steps li')]
const query = new URLSearchParams(location.search)
/** The address of an app already installed, when she comes from it to update. */
const origin = query.get('maj')
/** `more`: she has an app, and wants one on another account. */
let account = false, trial = false, more = false
/** Her app, when this browser already knows one. */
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
    if (s?.stopped) return stuck(s.stopped)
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
  const open = (href) => { el('keep').href = href; el('keep').hidden = false; el('keep-ask').hidden = true }
  if (keep) return open(keep)
  el('keep-ask').onclick = async () => {
    el('keep-ask').disabled = true
    const answer = await post('/garde', { job }).catch(() => ({ message: OFFLINE }))
    el('keep-ask').disabled = false
    el('keep-error').textContent = answer.message ?? ''
    if (answer.keep) open(answer.keep)
  }
}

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

/** What can be done from here. */
function offer() {
  const here = Boolean(home) && !origin && !more
  el('chez').hidden = !here
  el('form').hidden = here
  if (!origin) {
    el('title').innerHTML = here ? 'Votre app est <em>déjà installée.</em>' : TITLE[0]
    el('lead').textContent = here ? `${home.name ? `«\u00a0${home.name}\u00a0»` : 'Elle'} est sur votre compte Cloudflare, avec vos familles.` : TITLE[1]
  }
  if (here) el('chez-ouvre').href = home.origin
  if (home) { el('chez-moi').href = home.origin; el('chez-moi').textContent = 'Mon app' }
  el('own').hidden = false
  el('own').disabled = !account
  el('trial').hidden = Boolean(origin) || !trial
  // What is asked can serve at once.
  el('practice-field').hidden = Boolean(origin) || !(account || trial)
  el('practice').required = !el('practice-field').hidden
  el('email-field').hidden = Boolean(origin) || !account
  // The trial, on the same form, does without.
  el('email').required = !el('email-field').hidden && !trial
  el('demo').hidden = account || Boolean(origin)
  // One button stands out: the one that leads somewhere today.
  el('demo').className = trial ? 'other' : 'go'
  el('try').className = account ? 'other' : 'go'
  el('own').className = account || origin ? 'go' : 'other'
  el('own-note').textContent = account ? (origin ? 'Si la nouvelle version ne démarre pas, l’ancienne revient toute seule. ' : '') + 'Cloudflare vous demande de vous connecter, avec Google si vous voulez, puis d’appuyer sur « Autoriser ». S’il faut d’abord confirmer votre e-mail, faites-le, puis revenez ici. L’autorisation est rendue dès que c’est fini.'
    : `L’installation sur votre compte ouvre bientôt.${trial ? ' L’essai, lui, marche déjà.' : ''}`
}
el('chez-autre').addEventListener('click', () => { more = true; offer(); el('practice').focus() })

el('form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const how = e.submitter?.value ?? 'compte'
  if (how === 'essai' && !el('agree').checked) { el('error').textContent = 'Cochez d’abord la case des conditions de Cloudflare.'; el('agree').focus(); return }
  el('error').textContent = ''
  const buttons = [...document.querySelectorAll('#form button')], were = buttons.map((b) => b.disabled)
  for (const b of buttons) b.disabled = true
  kept.set('perdu')
  const answer = await post('/commence', { how, practice: el('practice').value, email: el('email').value, agreed: el('agree').checked, update: Boolean(origin) }).catch(() => ({ message: OFFLINE }))
  buttons.forEach((b, i) => { b.disabled = were[i] })
  if (answer.go) { kept.set('nom', el('practice').value.trim() || kept.get('nom')); kept.set('email', el('email').value.trim() || kept.get('email')); location.href = answer.go }
  else if (answer.job) void follow(answer.job)
  else el('error').textContent = answer.message
})
el('agree').addEventListener('change', () => { el('error').textContent = '' })
el('again').addEventListener('click', () => { history.replaceState(null, '', '/'); show('ask') })

const hash = location.hash.slice(1)
// From when the app was to be sold.
for (const old of ['licence', 'essai']) kept.set(old)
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
  account = p.account && (p.open || Boolean(origin)); trial = p.trial
  if (p.contact) { el('contact').href = `mailto:${p.contact}`; el('contact').hidden = false }
  offer()
}, () => undefined)

if (/^[\w-]{32}$/.test(hash)) void follow(hash)
else if (query.get('refus')) stuck({ message: 'Vous n’avez pas donné l’autorisation à Cloudflare. Rien n’a été installé.' })
