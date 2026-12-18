import { create } from 'zustand'

/** A piece of a message waiting in a composer, shown as a chip above its box. */
export interface DraftQuote {
  id: string
  text: string
  /** What the owner wrote about it in the selection card («Con respuesta»). */
  reply?: string
}

const STORAGE_KEY = 'rinari.composer.quotes.v1'
export const EMPTY_QUOTES: DraftQuote[] = Object.freeze([]) as unknown as DraftQuote[]

interface QuoteState {
  byDraft: Record<string, DraftQuote[]>
  add: (draftKey: string, quote: Omit<DraftQuote, 'id'>) => void
  remove: (draftKey: string, id: string) => void
  /** The quotes of a draft, removed from it: they leave with the message. */
  take: (draftKey: string) => DraftQuote[]
  /** A send that failed puts its quotes back, before any added meanwhile. */
  restore: (draftKey: string, quotes: DraftQuote[]) => void
}

function load(): Record<string, DraftQuote[]> {
  if (typeof window === 'undefined') return {}
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>
    const out: Record<string, DraftQuote[]> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (!Array.isArray(value)) continue
      const quotes = value.filter((item): item is DraftQuote => Boolean(item) && typeof item.id === 'string' && typeof item.text === 'string')
        .map((item) => ({ id: item.id, text: item.text, ...(typeof item.reply === 'string' && item.reply ? { reply: item.reply } : {}) }))
      if (quotes.length) out[key] = quotes
    }
    return out
  } catch {
    return {}
  }
}

let counter = 0
const newId = () => `quote_${Date.now().toString(36)}_${(counter++).toString(36)}`

function withList(state: QuoteState, draftKey: string, list: DraftQuote[]): Pick<QuoteState, 'byDraft'> {
  const byDraft = { ...state.byDraft }
  if (list.length) byDraft[draftKey] = list
  else delete byDraft[draftKey]
  return { byDraft }
}

export const useQuoteStore = create<QuoteState>((set, get) => ({
  byDraft: load(),
  add: (draftKey, quote) => set((state) => {
    const reply = quote.reply?.trim()
    const next: DraftQuote = { id: newId(), text: quote.text, ...(reply ? { reply } : {}) }
    return withList(state, draftKey, [...(state.byDraft[draftKey] ?? []), next])
  }),
  remove: (draftKey, id) => set((state) => {
    const list = state.byDraft[draftKey]
    if (!list?.some((quote) => quote.id === id)) return state
    return withList(state, draftKey, list.filter((quote) => quote.id !== id))
  }),
  take: (draftKey) => {
    const list = get().byDraft[draftKey] ?? EMPTY_QUOTES
    if (list.length) set((state) => withList(state, draftKey, []))
    return list
  },
  restore: (draftKey, quotes) => {
    if (!quotes.length) return
    set((state) => withList(state, draftKey, [...quotes, ...(state.byDraft[draftKey] ?? [])]))
  },
}))

useQuoteStore.subscribe((state) => {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.byDraft))
  } catch {
    // A full storage quota must not block the chat.
  }
})

export const selectQuotes = (draftKey: string) => (state: QuoteState): DraftQuote[] => state.byDraft[draftKey] ?? EMPTY_QUOTES

export function resetQuotesForTests(): void {
  useQuoteStore.setState({ byDraft: {} })
}
