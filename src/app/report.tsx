import { useEffect } from 'preact/hooks'
import type { Snapshot } from '../shared/types.ts'
import type { Summary } from '../shared/nights.ts'
import { dateOf, dayMonth, duration, longDate } from '../shared/time.ts'
import { heard } from '../shared/voices.ts'
import { bedTime, weeksOf } from '../shared/weeks.ts'
import { Left } from './icons.tsx'
import { allNights } from './nights.tsx'
import { words } from './store.ts'

const num = (x: number) => String(x).replace('.', ',')
/** The whole follow-up on a page: a line a week, and what was tried in it. Made to be printed or kept as a PDF. */
export function Report({ data: noted, now, onClose }: { data: Snapshot; now: number; onClose: () => void }) {
  const data = heard(noted)
  const nights = allNights(data, now)
  const weeks = weeksOf(nights, data.plans, dateOf(now)), { fem } = words()
  useEffect(() => { scrollTo(0, 0) }, [])
  const cell = (s: Summary, show: (x: number) => string) => s.value === null ? '–' : show(s.value)
  const first = nights[0]!.date, last = nights.at(-1)!.date
  return (
    <main class="report">
      <div class="report-bar">
        <button type="button" class="pill" onClick={onClose}><Left />Retour</button>
        <button type="button" class="act" onClick={() => print()}>Imprimer ou garder en PDF</button>
      </div>
      <h1>{data.child && <small>{data.child}</small>}Bilan du sommeil, semaine par semaine</h1>
      <p class="hint">Du {longDate(first)} au {longDate(last)}, {nights.filter((n) => n.usable).length} nuits complètes sur {nights.length}. Établi le {longDate(dateOf(now))}{data.me.role === 'coach' && ` par ${data.me.person}`}.</p>
      <p class="hint slide">Le tableau continue à droite : fais-le glisser.</p>
      <div class="scroll"><table>
        <thead><tr><th>Semaine</th><th>Nuits complètes</th><th>Réveils avec aide</th><th>Réveils en tout</th><th>Éveillé{fem} la nuit</th><th>Plus long bloc</th><th>Endormi{fem} à</th><th>Siestes par jour</th></tr></thead>
        {weeks.map(({ from, to, nights, confirmed, figures: f, plans }) => (
          <tbody key={from}>
            <tr><th scope="row">{from === to ? dayMonth(from) : `${dayMonth(from)} au ${dayMonth(to)}`}</th><td>{confirmed} sur {nights}</td>
              <td><b>{cell(f.aided, num)}</b></td><td>{cell(f.wakings, num)}</td><td>{cell(f.awake, duration)}</td><td>{cell(f.longest, duration)}</td><td>{cell(f.bed, bedTime)}</td><td>{cell(f.naps, duration)}</td></tr>
            {plans.length > 0 && <tr class="report-plans"><td colSpan={8}><ul>{plans.map((p) => <li key={p.id}><b>{dayMonth(p.from)}</b> : {p.text}{p.done && <i> (terminée le {dayMonth(dateOf(p.done.at))})</i>}</li>)}</ul></td></tr>}
          </tbody>
        ))}
      </table></div>
      <p class="hint">Chaque chiffre est une médiane par nuit ou par jour, à partir de 3 nuits complètes dans la semaine. « – » : pas assez de nuits, ou une heure ou un rendormissement non noté. Une tendance, pas une preuve : les réveils baissent aussi avec l’âge.</p>
    </main>
  )
}
