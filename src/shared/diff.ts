/** A stretch of a text: kept, taken out, or put in. */
export interface Part { type: 'same' | 'out' | 'in'; text: string }

const wordsOf = (s: string) => s.match(/\S+\s*/g) ?? []

/** Word by word: a changed hour reads as that hour, not as a few letters. */
export function diffWords(before: string, after: string): Part[] {
  const a = wordsOf(before), b = wordsOf(after)
  const same = (i: number, j: number) => a[i]!.trimEnd() === b[j]!.trimEnd()
  // How many words the two ends still share from here.
  const left = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    left[i]![j] = same(i, j) ? left[i + 1]![j + 1]! + 1 : Math.max(left[i + 1]![j]!, left[i]![j + 1]!)
  const parts: Part[] = []
  let out = '', put = '', kept = ''
  const turn = (type: Part['type'], text: string) => { if (text) parts.push({ type, text }) }
  const change = () => { turn('out', out); turn('in', put); out = put = '' }
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && same(i, j)) { change(); kept += b[j]!; i++; j++; continue }
    turn('same', kept); kept = ''
    if (j >= b.length || (i < a.length && left[i + 1]![j]! >= left[i]![j + 1]!)) out += a[i++]!
    else put += b[j++]!
  }
  change(); turn('same', kept)
  return parts
}

/** As it reads now. */
export const plain = (parts: Part[]) => parts.filter((p) => p.type !== 'out').map((p) => p.text.trimEnd()).join(' ')

/** Only the changes, with a few words around each to say where they are. */
export function condense(parts: Part[], around = 4): Part[] {
  if (parts.length < 2) return parts
  return parts.map((p, i) => {
    const words = wordsOf(p.text)
    const [first, last] = [i === 0, i === parts.length - 1]
    if (p.type !== 'same' || words.length <= (first || last ? around : around * 2) + 2) return p
    return { ...p, text: `${first ? '' : `${words.slice(0, around).join('').trimEnd()} `}…${last ? '' : ` ${words.slice(-around).join('')}`}` }
  })
}
