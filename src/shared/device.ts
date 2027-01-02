/** What a device is called in her list, from what its browser says of itself. A name to recognise it, never to decide anything. */
const WHAT: [RegExp, string][] = [[/iPhone|iPod/, 'iPhone'], [/iPad/, 'iPad'], [/Android.*Mobile/, 'Téléphone Android'], [/Android/, 'Tablette Android'], [/CrOS/, 'Chromebook'], [/Windows/, 'PC Windows'], [/Macintosh/, 'Mac'], [/Linux/, 'Ordinateur Linux']]
const WITH: [RegExp, string][] = [[/Edg/, 'Edge'], [/FxiOS|Firefox/, 'Firefox'], [/SamsungBrowser/, 'Samsung Internet'], [/OPR/, 'Opera'], [/CriOS|Chrome/, 'Chrome'], [/Safari/, 'Safari']]
const first = (from: [RegExp, string][], ua: string) => from.find(([is]) => is.test(ua))?.[1]
/** Whose words to use first: what each asks for is not in the same place. */
export type System = 'iphone' | 'android' | 'ordinateur'
export const systemOf = (ua: string, touch: boolean): System => /iPhone|iPod|iPad/.test(ua) || /Macintosh/.test(ua) && touch ? 'iphone' : /Android/.test(ua) ? 'android' : 'ordinateur'
/** A page opened inside another app says so on Android, and nothing can be installed from there. */
export const browserOf = (ua: string): string | null => /; wv\)/.test(ua) ? 'une autre app' : first(WITH, ua) ?? null
export const handheld = (name: string) => /iPhone|iPad|Android/.test(name)

/** The end of the address that opens a family on the night screen. */
export const NIGHT = '#nuit'
/** The app of one family, as a phone installs it. Written again in `src/app/sw.js`, for when there is no network. */
export const appOf = (app: object, home: string) => ({ ...app, id: home, start_url: home, shortcuts: [{ name: 'Écran de nuit', url: home + NIGHT, icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }] }] })

/** `touch`: an iPad says it is a Mac, but no Mac has a touch screen. `alone`: opened from its icon, which on an iPhone is one more place than Safari. */
export function deviceOf(ua: string, touch: boolean, alone: boolean): string {
  const said = first(WHAT, ua) ?? 'Appareil', what = said === 'Mac' && touch ? 'iPad' : said
  const how = alone ? handheld(what) ? 'écran d’accueil' : 'app installée' : first(WITH, ua)
  return how ? `${what}, ${how}` : what
}
