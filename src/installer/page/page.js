const el = (id) => document.getElementById(id)
const show = (id) => { for (const m of document.querySelectorAll('main')) m.hidden = m.id !== id; scrollTo(0, 0) }
const STEPS = [...document.querySelectorAll('#steps li')]
const query = new URLSearchParams(location.search)
/** The address of an app already installed, when she comes from it to update. */
const origin = query.get('maj')

const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())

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
    if (s?.link) return finish(s)
    const now = STEPS.findIndex((li) => li.dataset.step === s?.step)
    if (now >= 0) STEPS.forEach((li, i) => { li.className = i < now ? 'past' : i === now ? 'now' : ''; if (i === now) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current') })
    await new Promise((r) => setTimeout(r, 1000))
  }
}

function finish({ link, keep, until, updated }) {
  el('open').href = link
  if (updated) { el('done-title').textContent = 'À jour.'; el('done-lead').textContent = 'Vos familles et leurs journaux n’ont pas bougé.' }
  if (keep) { el('keep').href = keep; el('until').textContent = new Date(until).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); el('keep-box').hidden = false }
  show('done')
}

el('form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const how = e.submitter?.value ?? 'compte'
  if (how === 'essai' && !el('agree').checked) { el('error').textContent = 'Cochez d’abord la case des conditions de Cloudflare.'; el('agree').focus(); return }
  el('error').textContent = ''
  for (const b of document.querySelectorAll('#form button')) b.disabled = true
  const answer = await post('/commence', { how, practice: el('practice').value, agreed: el('agree').checked }).catch(() => ({ message: 'Pas de réseau, réessayez dans un instant.' }))
  for (const b of document.querySelectorAll('#form button')) b.disabled = false
  if (answer.go) location.href = answer.go
  else if (answer.job) void follow(answer.job)
  else el('error').textContent = answer.message
  await about()
})
el('agree').addEventListener('change', () => { el('error').textContent = '' })
el('again').addEventListener('click', () => { history.replaceState(null, '', '/'); show('ask') })

/** Until Cloudflare knows this installer, only the trial can be offered. */
async function about() {
  const { account } = await fetch('/possible').then((r) => r.json(), () => ({ account: false }))
  if (account) return
  el('own').disabled = true
  el('own-note').textContent = 'Pas encore ouvert : il faut d’abord enregistrer cette page auprès de Cloudflare. L’essai, lui, marche.'
}
if (origin) {
  el('title').innerHTML = 'Une nouvelle version, <em>rien à perdre.</em>'
  el('lead').textContent = 'Vos familles, leurs journaux et votre adresse restent en place. Si la nouvelle version ne démarre pas, l’ancienne revient toute seule.'
  el('practice-field').hidden = true; el('practice').required = false
  el('own').textContent = 'Mettre à jour'
  document.querySelector('.try').hidden = true
}
void about()
const job = location.hash.slice(1)
if (/^[\w-]{32}$/.test(job)) void follow(job)
else if (query.get('refus')) stuck({ message: 'Vous n’avez pas donné l’autorisation à Cloudflare. Rien n’a été installé.' })
