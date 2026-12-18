import { CornerUpLeft, X } from 'lucide-react'
import { useI18n } from '../../i18n'
import { selectQuotes, useQuoteStore } from './quoteStore'

/** One line of the quote for its chip; the whole text goes in the tooltip. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * The quotes waiting in a composer, one chip each above its box (like Claude
 * Code): the quoted text on one line, «Con respuesta» when the owner wrote a
 * reply in the selection card, and a cross that takes it out.
 */
export default function ComposerQuotes({ draftKey }: { draftKey: string }) {
  const { t } = useI18n()
  const quotes = useQuoteStore(selectQuotes(draftKey))
  const remove = useQuoteStore((state) => state.remove)
  if (quotes.length === 0) return null
  return (
    <ul className="composer-quotes" aria-label={t('quote.list')} data-testid="composer-quotes">
      {quotes.map((quote) => (
        <li
          key={quote.id}
          className="composer-quote"
          data-testid="composer-quote"
          title={quote.reply ? `${quote.text}\n\n${t('quote.replyTooltip', { reply: quote.reply })}` : quote.text}
        >
          <CornerUpLeft className="composer-quote-icon" aria-hidden="true" />
          <span className="composer-quote-text">“{oneLine(quote.text)}”</span>
          {quote.reply && <span className="r-chip composer-quote-badge">{t('quote.withReply')}</span>}
          <button
            type="button"
            className="composer-quote-remove"
            aria-label={t('quote.remove')}
            title={t('quote.remove')}
            onClick={() => remove(draftKey, quote.id)}
          >
            <X aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
}
