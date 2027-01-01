import { chromium } from 'playwright'
import { startSite } from '../test/server.ts'

/**
 * The picture shown with a link to the site, in a message or on a social network: the top of the page, by night, without its buttons.
 *   bun run site && bun scripts/partage.ts        then look at it before keeping it
 */
const OUT = 'site/images/partage.jpg'
const [site, chrome] = await Promise.all([startSite('http://127.0.0.1:9'), chromium.launch({ channel: 'chrome' })])
try {
  const page = await chrome.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: 'dark', locale: 'fr-FR', reducedMotion: 'reduce' })
  await page.goto(site.origin)
  await page.evaluate(() => document.fonts.ready)
  // Nothing to press in a picture. What is left is larger: it is often seen as small as a stamp.
  await page.evaluate(() => {
    document.querySelectorAll<HTMLElement>('header > :not(.name), .choix').forEach((e) => { e.style.display = 'none' })
    document.querySelector<HTMLElement>('.dire .lead')!.textContent = 'L’app gratuite des conseillères en sommeil de bébé.'
    document.querySelector<HTMLElement>('.dire .lead')!.style.fontSize = '1.9rem'
  })
  await page.screenshot({ path: OUT, type: 'jpeg', quality: 86 })
  console.log(`${OUT}, ${(Bun.file(OUT).size / 1024).toFixed(0)} kB`)
} finally { await chrome.close(); await site.stop() }
