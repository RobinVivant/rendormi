/**
 * Light or dark, on every page of the site and around the demo. Runs before anything is drawn, so the wrong one never flashes.
 * The device decides until the button is pressed. Pressing it back to what the device shows hands the choice back to the device.
 */
{
  const root = document.documentElement, device = matchMedia('(prefers-color-scheme: dark)'), KEY = 'rendormi.theme'
  const DRAWN = {
    clair: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4"/>',
    sombre: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>',
  }
  // The demo keeps nothing in the browser: there, the choice is only in the address, which also survives « Recommencer ».
  const forgets = root.dataset.garde === 'rien'
  const inAddress = () => /^#(clair|sombre)$/.exec(location.hash)?.[1] ?? null
  const kept = () => { try { return /^(clair|sombre)$/.exec(localStorage.getItem(KEY) ?? '')?.[0] ?? null } catch { return null } }
  const keep = (x) => {
    if (forgets) return history.replaceState(null, '', x ? `#${x}` : location.pathname + location.search)
    try { if (x) localStorage.setItem(KEY, x); else localStorage.removeItem(KEY) } catch { /* only for this page, then */ }
  }
  const byDevice = () => device.matches ? 'sombre' : 'clair'
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'theme'

  let chosen = null
  function paint() {
    const now = chosen ?? byDevice(), next = now === 'sombre' ? 'clair' : 'sombre'
    root.dataset.theme = now
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${DRAWN[next]}</svg>`
    button.title = `Passer en ${next}`
    button.setAttribute('aria-label', button.title)
    // The site and the demo are two addresses: neither can read what the other keeps, so the link says it.
    for (const a of document.links) if (/^https:\/\/(demo\.)?rendormi\.com$/.test(a.origin) && a.origin !== location.origin && a.hash.slice(1) !== (chosen ?? '')) a.hash = chosen ?? ''
    dispatchEvent(new Event('theme'))
  }

  const come = inAddress()
  if (come && !forgets) { keep(come === byDevice() ? null : come); history.replaceState(null, '', location.pathname + location.search) }
  chosen = forgets ? come : kept()
  paint()
  button.addEventListener('click', () => { const next = root.dataset.theme === 'sombre' ? 'clair' : 'sombre'; chosen = next === byDevice() ? null : next; keep(chosen); paint() })
  device.addEventListener('change', paint)
  // Shown again as it was left, by the back button: the choice may have changed on another page.
  addEventListener('pageshow', (e) => { if (e.persisted && !forgets) { chosen = kept(); paint() } })
  document.addEventListener('DOMContentLoaded', () => { const header = document.querySelector('header'); header.insertBefore(button, header.querySelector('.go')); paint() })
}
