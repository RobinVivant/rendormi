/** What a device is called in her list, from what its browser says of itself. A name to recognise it, never to decide anything. */
const WHAT: [RegExp, string][] = [[/iPhone|iPod/, 'iPhone'], [/iPad/, 'iPad'], [/Android.*Mobile/, 'Téléphone Android'], [/Android/, 'Tablette Android'], [/CrOS/, 'Chromebook'], [/Windows/, 'PC Windows'], [/Macintosh/, 'Mac'], [/Linux/, 'Ordinateur Linux']]
const WITH: [RegExp, string][] = [[/Edg/, 'Edge'], [/FxiOS|Firefox/, 'Firefox'], [/SamsungBrowser/, 'Samsung Internet'], [/OPR/, 'Opera'], [/CriOS|Chrome/, 'Chrome'], [/Safari/, 'Safari']]
const first = (from: [RegExp, string][], ua: string) => from.find(([is]) => is.test(ua))?.[1]
export const handheld = (name: string) => /iPhone|iPad|Android/.test(name)

/** `touch`: an iPad says it is a Mac, but no Mac has a touch screen. `alone`: opened from its icon, which on an iPhone is one more place than Safari. */
export function deviceOf(ua: string, touch: boolean, alone: boolean): string {
  const said = first(WHAT, ua) ?? 'Appareil', what = said === 'Mac' && touch ? 'iPad' : said
  const how = alone ? handheld(what) ? 'écran d’accueil' : 'app installée' : first(WITH, ua)
  return how ? `${what}, ${how}` : what
}
