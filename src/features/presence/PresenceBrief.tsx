import { AnimatePresence, motion } from 'framer-motion'
import { Bell, Check, ChevronRight, CircleAlert, Inbox, Info, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n'
import { useCalmMotion } from '../../lib/motion'
import { clockLabel, type BriefItem } from './briefing'

/** Lo que se ve de entrada; el resto, con «y N más». */
const SHOWN = 4
const EASE = [0.22, 1, 0.36, 1] as const

/**
 * «Mientras no estabas» (idea-presencia.md §3.5): al volver, ella habla
 * primero con lo que pasó. «Entendido» lo deja en un chip que lo vuelve a
 * abrir; cada fila lleva a lo suyo.
 */
export default function PresenceBrief({ items, since, onOpen }: {
  items: BriefItem[]
  since: number
  onOpen: (item: BriefItem) => void
}) {
  const { t, lang } = useI18n()
  const calm = useCalmMotion()
  const [folded, setFolded] = useState(false)
  const [all, setAll] = useState(false)
  // Otra vuelta (volviste otra vez): se abre de nuevo, entero.
  useEffect(() => { setFolded(false); setAll(false) }, [since])
  if (items.length === 0) return null
  const shown = all ? items : items.slice(0, SHOWN)
  const more = items.length - shown.length
  const count = t(items.length === 1 ? 'presence.brief.countOne' : 'presence.brief.count', { n: items.length })
  return (
    <div className="presence-brief-slot">
      <AnimatePresence mode="wait" initial={!calm}>
        {folded ? (
          <motion.button
            key="chip"
            type="button"
            className="presence-brief-chip"
            data-testid="presence-brief-chip"
            onClick={() => setFolded(false)}
            initial={{ opacity: 0, y: calm ? 0 : -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: calm ? 0 : 0.2, ease: EASE }}
          >
            <span className="presence-brief-chip-dot" aria-hidden="true" />
            {t('presence.brief.chip', { count })}
          </motion.button>
        ) : (
          <motion.section
            key="card"
            className="presence-brief"
            data-testid="presence-brief"
            aria-label={t('presence.brief.title')}
            initial={{ opacity: 0, y: calm ? 0 : -12, scale: calm ? 1 : 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: calm ? 0 : -8, scale: calm ? 1 : 0.985 }}
            transition={{ duration: calm ? 0 : 0.32, ease: EASE }}
          >
            <header className="presence-brief-head">
              <h2>{t('presence.brief.title')}</h2>
              <span>{t('presence.brief.since', { time: clockLabel(since, lang), count })}</span>
            </header>
            <ul className="presence-brief-list">
              {shown.map((item, index) => (
                <motion.li
                  key={item.id}
                  initial={{ opacity: 0, y: calm ? 0 : 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: calm ? 0 : 0.3, delay: calm ? 0 : 0.1 + index * 0.06, ease: EASE }}
                >
                  <button type="button" className="presence-brief-row" data-kind={item.kind} onClick={() => onOpen(item)}>
                    <span className="presence-brief-icon" data-tone={toneOf(item)} aria-hidden="true">{iconOf(item)}</span>
                    <span className="presence-brief-text">{textOf(item, t)}</span>
                    {item.at !== null && <time className="presence-brief-time">{clockLabel(item.at, lang)}</time>}
                    <ChevronRight size={14} className="presence-brief-go" aria-hidden="true" />
                  </button>
                </motion.li>
              ))}
            </ul>
            <footer className="presence-brief-foot">
              {more > 0 && (
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => setAll(true)}>
                  {t('presence.brief.more', { n: more })}
                </button>
              )}
              <button type="button" className="btn btn-secondary btn-sm" data-testid="presence-brief-ok" onClick={() => setFolded(true)}>
                {t('presence.brief.ok')}
              </button>
            </footer>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  )
}

type Translate = ReturnType<typeof useI18n>['t']

function textOf(item: BriefItem, t: Translate): string {
  if (item.kind === 'action') return t('presence.brief.did', { summary: item.title })
  if (item.kind === 'waiting') return t('presence.brief.waiting', { title: item.title })
  if (item.kind === 'done') return t('presence.brief.done', { title: item.title })
  if (item.kind === 'failed') return t('presence.brief.failed', { title: item.title })
  return item.title
}

function toneOf(item: BriefItem): string {
  if (item.kind === 'action' || item.kind === 'kept') return 'info'
  if (item.kind === 'waiting') return 'warning'
  if (item.kind !== 'notice') return item.kind === 'done' ? 'success' : 'danger'
  return item.tone === 'error' ? 'danger' : item.tone ?? 'info'
}

function iconOf(item: BriefItem) {
  if (item.kind === 'action') return <Sparkles size={13} />
  if (item.kind === 'kept') return <Inbox size={13} />
  if (item.kind === 'waiting') return <Bell size={13} />
  if (item.kind !== 'notice') return item.kind === 'done' ? <Check size={13} /> : <CircleAlert size={13} />
  if (item.tone === 'success') return <Check size={13} />
  if (item.tone === 'warning' || item.tone === 'error') return <CircleAlert size={13} />
  return <Info size={13} />
}
