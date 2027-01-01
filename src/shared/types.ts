export type Role = 'parent' | 'coach' | 'tap'
export type Settle = 'seul' | 'presence' | 'caresses' | 'bras' | 'lait' | 'tetine' | 'autre'
/** How he was during a waking, or when a sleep ended. */
export type Mood = 'calme' | 'pleurs' | 'fort'
export type Amount = 'bien' | 'moyen' | 'peu' | 'rien'
export type Meal = 'petit-dejeuner' | 'dejeuner' | 'gouter' | 'diner' | 'lait'
export type Tag = 'dents' | 'malade' | 'voyage' | 'vaccin' | 'inhabituel'
export type Coverage = 'complete' | 'partial'
/** `down`: falls asleep from being up. `asleep`: falls back asleep. `up`: the night is over. */
export type TapAction = 'toggle' | 'down' | 'awake' | 'asleep' | 'milk' | 'up'

/** `how` he fell asleep, and his `mood` when he woke up from it. */
export interface SleepData { type: 'nuit' | 'sieste'; place?: 'maison' | 'creche'; how?: Settle[]; mood?: Mood; text?: string }
/** `unknownStart`: only the moment he fell back asleep is known, and `start` repeats it. `fixed…`: corrected by hand. */
export interface WakeData { how?: Settle[]; mood?: Mood; text?: string; unknownStart?: boolean; fixedStart?: boolean; fixedEnd?: boolean }
/** `ml`: milk only. */
export interface FoodData { meal: Meal; amount?: Amount; ml?: number; text?: string; place?: 'maison' | 'creche' }
/** `temp`: of his room, in °C. */
export interface NoteData { text: string; tags?: Tag[]; temp?: number; place?: 'maison' | 'creche' }

interface Base {
  id: string
  start: number
  /** null: not known, or not over yet. */
  end: number | null
  author: string
  updatedAt: number
}
export type SleepEntry = Base & { kind: 'sleep'; data: SleepData }
export type WakeEntry = Base & { kind: 'wake'; data: WakeData }
export type FoodEntry = Base & { kind: 'food'; data: FoodData }
export type NoteEntry = Base & { kind: 'note'; data: NoteData }
export type Entry = SleepEntry | WakeEntry | FoodEntry | NoteEntry
export type EntryKind = Entry['kind']

/** Whether what was planned for a night could be done. An answer, never a mark. */
export type Followed = 'prevu' | 'autrement' | 'non'
/** `nightAt`: when the night was confirmed. */
export interface DayStatus { date: string; night: Coverage | null; naps: Coverage | null; followed?: Followed | null; nightAt?: number }
/** What a plan said from one moment on, and who wrote that. */
export interface PlanVersion { at: number; author: string; from: string; text: string }
export interface Reply { id: string; at: number; author: string; text: string }
/** `author` added it. `log`: every version, oldest first, the current one included. `replies`: oldest first. */
/** `asks`: a question. It changes nothing from that night on, so nothing is compared around it. `about`: the waking it is about. */
/** `done`: it is over. `until`: kept up to that date, then talked about. */
export interface Plan { id: string; from: string; text: string; author: string; asks?: boolean; about?: string; done?: { at: number; author: string }; until?: string; log: PlanVersion[]; replies: Reply[] }
/** Words of a plan shown on the night screen, one at a time, from `at` to `until`. */
export interface Cue { id: string; planId: string; text: string; author: string; at: number; until: number | null }
export const MAX_CUE = 240
/** What the consultant can do without. The nights are always needed. */
export const NEEDS = { siestes: 'Siestes', repas: 'Repas et laits', contexte: 'Contexte et remarques' }
export type NeedKind = keyof typeof NEEDS
export interface Need { id: string; at: number; author: string; kinds: NeedKind[] }
/** What a phone can choose to hear about. */
export const RINGS = { suivi: 'Consignes, notes vocales et documents', relue: 'La nuit, une fois relue par les parents', jour: 'Ce qui est noté le jour', nuit: 'Ce qui est noté la nuit, de 22 h à 7 h' }
export type Ring = keyof typeof RINGS
/** Pictures are turned into JPEG on the phone, so there are only two kinds of files. */
export type DocType = 'application/pdf' | 'image/jpeg'
export interface Doc { id: string; name: string; type: DocType; size: number; author: string; addedAt: number }
export const MAX_FILE = 20 * 1024 * 1024
/** What phones and computers record. An iPhone plays the first everywhere. */
export type VoiceType = 'audio/mp4' | 'audio/webm'
/** Runs on the device itself. `nano`: on a computer, several languages. `fr`: light enough for a phone, French only. */
export type Engine = 'nano' | 'fr'
/** `about`: the entry, plan or answer it belongs to. `engine` wrote the text, unless someone corrected it. */
export interface Voice { id: string; type: VoiceType; seconds: number; author: string; addedAt: number; about: string | null; text: string | null; engine: Engine | null }
/** Stands in for the words of something that was only said. */
export const SPOKEN = 'Note vocale'
export const MAX_SECONDS = 10 * 60
export interface Me { person: string; role: Role }

export interface Snapshot {
  me: Me
  /** Whose journal it is. The consultant opens several, and must never write in the wrong one. */
  child?: string
  /** The consultant chose « elle ». Until she has, the app says « il ». */
  girl?: boolean
  /** What the consultant is called, once known. */
  coach?: string
  entries: Entry[]; days: DayStatus[]; plans: Plan[]; docs: Doc[]; voices: Voice[]; cues: Cue[]; needs: Need[]
  /** In the order they were given. Missing from an older server. */
  consents?: Consent[]
}

/** Only what changed. A null inside `data` removes that detail. */
export interface Patch { start?: number; end?: number | null; data?: Record<string, unknown> }

type EntryInput = Entry extends infer E ? (E extends Entry ? Omit<E, 'author' | 'updatedAt'> : never) : never
export type { EntryInput }

/** `at` is when the parent acted, which can be long before the server hears of it. */
export type Op = { id: string; at: number } & (
  /** `as`: which sleep « down » starts, when the parent said it. Otherwise the hour decides. */
  | { type: 'tap'; action: TapAction; as?: 'nuit' | 'sieste' }
  | { type: 'entry.put'; entry: EntryInput }
  | { type: 'entry.patch'; entryId: string; kind: EntryKind; set: Patch }
  | { type: 'entry.delete'; entryId: string }
  | { type: 'day.put'; date: string; night?: Coverage; naps?: Coverage; /** null takes the answer back. */ followed?: Followed | null }
  | { type: 'plan.put'; plan: { id: string; from: string; text: string; /** Left as it was when not said. */ asks?: boolean; /** Only when it is added. */ about?: string } }
  | { type: 'plan.delete'; planId: string }
  | { type: 'plan.mark'; planId: string; done?: boolean; /** null: no date any more. */ until?: string | null }
  | { type: 'cue.put'; cueId: string; planId: string; text: string }
  | { type: 'cue.clear' }
  | { type: 'needs.put'; kinds: NeedKind[] }
  | { type: 'reply.put'; planId: string; replyId: string; text: string }
  | { type: 'reply.delete'; planId: string; replyId: string }
  | { type: 'doc.name'; docId: string; name: string }
  | { type: 'doc.delete'; docId: string }
  | { type: 'voice.delete'; voiceId: string }
  | { type: 'consent.put'; yes: boolean; said: number }
  | { type: 'voice.text'; voiceId: string; text: string; engine: Engine | null }
)
/** What a parent answered before anything is written. `said`: which wording they read, see `consent.ts`. */
export interface Consent { person: string; at: number; yes: boolean; said: number }
/** `hint`: what was planned for the night, when he has just woken up. */
export interface OpResult { id: string; ok: boolean; message?: string; hint?: string }

export const SETTLES: Record<Settle, string> = {
  seul: 'Seul', presence: 'Présence', caresses: 'Caresses', bras: 'Bras', lait: 'Lait', tetine: 'Tétine', autre: 'Autre',
}
export const MOODS: Record<Mood, string> = { calme: 'Calme', pleurs: 'Pleurs', fort: 'Pleurs forts' }
/** The same, said of the end of a night or a nap. */
export const WOKE: Record<Mood, string> = { calme: 'réveil calme', pleurs: 'réveil en pleurs', fort: 'réveil avec pleurs forts' }
export const FOLLOWED: Record<Followed, string> = { prevu: 'Comme prévu', autrement: 'Autrement', non: 'Pas cette nuit' }
export const MEALS: Record<Meal, string> = {
  'petit-dejeuner': 'Petit-déjeuner', dejeuner: 'Déjeuner', gouter: 'Goûter', diner: 'Dîner', lait: 'Lait',
}
export const AMOUNTS: Record<Amount, string> = { bien: 'Bien mangé', moyen: 'Moyen', peu: 'Peu', rien: 'Rien' }
export const TAGS: Record<Tag, string> = {
  dents: 'Dents', malade: 'Malade', voyage: 'Voyage', vaccin: 'Vaccin', inhabituel: 'Journée inhabituelle',
}
