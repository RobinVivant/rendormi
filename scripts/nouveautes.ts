/** What a version brings, as the consultants read it: in the app's banner, which says « tu », and on the update page, which says « vous ». */
export interface News { version: string; title: string; points: string[] }

/** `src/worker/practice.ts` cuts a longer title. */
const TITLE = 120, POINT = 200
const older = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) < 0
const text = (x: unknown): x is string => typeof x === 'string' && x !== '' && x === x.trim()

/** What keeps `site/nouveautes.json` from going online with this version of the app, in plain words. Nothing when all is well. */
export function wrongWith(list: unknown, version: string): string[] {
  if (!Array.isArray(list) || !list.length) return ['la liste est vide']
  const all = list as Partial<News>[], wrong: string[] = []
  if (all[0]?.version !== version) wrong.push(`la liste commence par ${all[0]?.version}, et l’app est en ${version} : écrivez ce que cette version apporte`)
  all.forEach((n, i) => {
    const say = (what: string) => wrong.push(`${n?.version ?? `n° ${i + 1}`} : ${what}`), points = Array.isArray(n?.points) ? n.points : []
    if (!/^\d+\.\d+\.\d+$/.test(n?.version ?? '')) say('le numéro doit ressembler à 1.2.3')
    else if (i && !older(n.version!, all[i - 1]?.version ?? '')) say('les versions vont de la plus récente à la plus ancienne')
    if (!text(n?.title)) say('il manque le titre')
    else {
      if (n.title.length > TITLE) say(`le titre fait ${n.title.length} signes, pour ${TITLE} au plus`)
      if (n.title.endsWith('.')) say('le titre ne finit pas par un point, l’app l’ajoute')
    }
    if (points.length < 2 || points.length > 5) say(`il faut de 2 à 5 phrases, il y en a ${points.length}`)
    if (!points.every(text)) say('une phrase est vide, ou commence ou finit par une espace')
    if (points.some((p) => text(p) && p.length > POINT)) say(`une phrase dépasse ${POINT} signes`)
    if ([n?.title, ...points].some((t) => text(t) && /(?<!\p{L})(tu|toi|tes|vous|votre|vos)(?!\p{L})/iu.test(t))) say('ni « tu » ni « vous » : le même texte se lit dans l’app et sur le site')
  })
  return wrong
}
