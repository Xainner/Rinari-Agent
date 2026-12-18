import { Fragment } from 'react'

export type QuotedPart = { kind: 'quote' | 'text'; text: string }

const trimLines = (text: string) => text.replace(/^\n+|\n+$/g, '')

/** A message split into its Markdown quotes (lines that start with `>`) and the rest. */
export function splitQuotes(text: string): QuotedPart[] {
  const parts: QuotedPart[] = []
  let quote: string[] | null = null
  let plain: string[] = []
  const flushPlain = () => {
    const value = trimLines(plain.join('\n'))
    if (value) parts.push({ kind: 'text', text: value })
    plain = []
  }
  const flushQuote = () => {
    if (quote) parts.push({ kind: 'quote', text: trimLines(quote.join('\n')) })
    quote = null
  }
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const quoted = /^> ?(.*)$/.exec(line)
    if (quoted) {
      flushPlain()
      ;(quote ??= []).push(quoted[1])
    } else {
      flushQuote()
      plain.push(line)
    }
  }
  flushQuote()
  flushPlain()
  return parts
}

/**
 * The owner's text with its quotes drawn as quotes (what «Citar» put in the
 * message), not as `>` lines. A message without quotes stays exactly as written.
 */
export function QuotedText({ text }: { text: string }) {
  const parts = splitQuotes(text)
  if (!parts.some((part) => part.kind === 'quote')) return <>{text}</>
  return (
    <>
      {parts.map((part, index) => part.kind === 'quote'
        ? <blockquote key={index} className="user-quote" data-testid="user-quote">{part.text}</blockquote>
        : <Fragment key={index}>{part.text}</Fragment>)}
    </>
  )
}
