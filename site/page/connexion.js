import { DESK, OFFLINE, able, kept, make, originOf, placeOf, post, use } from './acces.js'

const el = (id) => document.getElementById(id), query = new URLSearchParams(location.search)
/** She comes from her own app: its address, the name of her practice, and a link that opens it once. */
const app = query.get('app') ?? '', place = placeOf(app), code = location.hash.match(/^#c=([\w-]{32,128})$/)?.[1]
if (location.hash) history.replaceState(null, '', location.pathname + location.search)

if (place && code) {
  el('creer').hidden = false
  document.title = 'Créer votre clé, Rendormi'
  el('retour').href = app
  // Anyone can install an app and send a link to this page: she must see where it leads.
  el('vers').textContent = new URL(app).host
  const before = kept.get('adresse')
  if (before && before !== app && placeOf(before)) { el('connue').textContent = new URL(before).host; el('autre').hidden = false }
  if (!able) { el('cree').disabled = true; el('cree-error').textContent = 'Ce navigateur ne sait pas garder de clé. Essayez depuis votre téléphone.' }
  el('cree').addEventListener('click', async () => {
    el('cree').disabled = true
    el('cree-error').textContent = ''
    const name = query.get('nom')?.slice(0, 40) || 'Mon cabinet'
    const pass = await make(place, name).catch(() => null)
    if (pass) { kept.set('adresse', app); kept.set('nom', name); location.href = `${app}/#c=${code}&p=${pass}` }
    else { el('cree').disabled = false; el('cree-error').textContent = 'Rien n’a été créé. Réessayez, ou revenez à votre app : rien n’a changé.' }
  })
} else {
  el('entrer').hidden = false
  const known = kept.get('adresse')
  if (known && placeOf(known) && !place) {
    el('ici').hidden = false
    el('ici').href = known
    el('ici').textContent = `Ouvrir ${kept.get('nom') ?? 'mon app'}`
    el('entre').className = 'other'
    el('entre').textContent = 'Me connecter avec ma clé'
    el('lead').textContent = 'Ce navigateur connaît votre app. Si elle ne s’ouvre pas directement, votre clé l’ouvrira.'
  }
  if (!able) { el('entre').hidden = true; el('lead').textContent = 'Ce navigateur ne sait pas utiliser votre clé. Essayez depuis votre téléphone, ou choisissez ci-dessous.' }
  el('entre').addEventListener('click', async () => {
    el('entre').disabled = true
    el('error').textContent = ''
    const come = await use().catch(() => null), to = come && (come.place === DESK ? `${location.origin}/admin` : originOf(come.place))
    el('entre').disabled = false
    if (!to) { el('error').textContent = 'Cet appareil n’a pas trouvé votre clé. Regardez ci-dessous, il y a toujours un chemin.'; return }
    if (come.place !== DESK) { if (kept.get('adresse') !== to) kept.set('nom'); kept.set('adresse', to) }
    location.href = `${to}${come.place === DESK ? '' : '/'}#a=${come.proof}`
  })
  void fetch('/possible').then((r) => r.json()).then((p) => { el('perdu').hidden = !p.account }, () => undefined)
  el('cloudflare').addEventListener('click', async () => {
    el('cloudflare').disabled = true
    // Her key is gone with the rest: at the end of this update, she is asked for another.
    kept.set('perdu', '1')
    const answer = await post('/commence', { how: 'compte', update: true }).catch(() => ({ message: OFFLINE }))
    if (answer.go) location.href = answer.go
    else { el('cloudflare').disabled = false; el('error').textContent = answer.message }
  })
}
addEventListener('pageshow', () => { for (const b of document.querySelectorAll('button')) if (able || b.id === 'cloudflare' || b.classList.contains('theme')) b.disabled = false })
