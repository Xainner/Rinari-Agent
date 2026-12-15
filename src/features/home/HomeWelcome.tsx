import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Code2, Route, Lightbulb, FileCode2, RefreshCw } from 'lucide-react'
import { useI18n } from '../../i18n'
import { selectDraft, useComposerStore } from '../../stores/composer'
import { useUIStore } from '../../stores/ui'
import { applicableSuggestions, suggestionPage, type HomeContext } from './suggestions'

const icons = { code: Code2, plan: Route, concept: Lightbulb, file: FileCode2 }
export type HomeWelcomeVariant = 'home' | 'pane'

/**
 * Quién recibe una conversación vacía que no es de Rinari (un agente de la
 * Agency): su arte, su nombre y una línea propia, sin las sugerencias de
 * Rinari ni su lema.
 */
export interface HomePersona {
  art: string
  title: string
  subtitle: string
}

/** Un solo shell conserva el composer al pasar de sesión vacía a conversación. */
export default function HomeWelcome({ sessionId, draftKey: explicitDraftKey, context, engineReady, children, conversationActive = false, transcript, variant = 'home', persona, hero }: {
  sessionId: string
  /**
   * Borrador del composer de una conversación nueva: el de un proyecto o un
   * panel no es el general, y una sugerencia escrita en `draft` no se veía.
   */
  draftKey?: string
  context: Omit<HomeContext, 'attachmentCount'>
  engineReady: boolean
  children: ReactNode
  conversationActive?: boolean
  transcript?: ReactNode
  variant?: HomeWelcomeVariant
  persona?: HomePersona
  /** Otra presentación de la conversación vacía (Presencia: su orbe), sin sugerencias. */
  hero?: ReactNode
}) {
  const { t } = useI18n()
  const draftKey = sessionId || explicitDraftKey || 'draft'
  const draft = useComposerStore(selectDraft(draftKey))
  const attachmentCount = draft.attachments.length
  const showSuggestions = useUIStore((state) => state.showSuggestions)
  const systemReducedMotion = useReducedMotion()
  const reducedMotion = useUIStore((state) => state.reduceMotion) || systemReducedMotion
  const hasDraft = draft.text.trim().length > 0
  const signature = JSON.stringify([sessionId, context.projectName, context.changedFiles, attachmentCount])
  const [selection, setSelection] = useState(() => ({
    signature,
    items: applicableSuggestions({ ...context, attachmentCount }),
    offset: 0,
  }))
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!hasDraft && selection.signature !== signature) {
      setSelection({ signature, items: applicableSuggestions({ ...context, attachmentCount }), offset: 0 })
    }
  }, [attachmentCount, context, hasDraft, selection.signature, signature])

  const pane = variant === 'pane'
  return (
    <div
      className={`conversation-shell ${conversationActive ? 'is-conversation' : 'is-empty'}${pane ? ' variant-pane' : ''}`}
      ref={container}
      data-presentation={conversationActive ? 'conversation' : 'empty'}
      data-persona={persona ? 'agency' : hero ? 'presence' : undefined}
    >
      <div className="conversation-content">
        <div className="conversation-visual-slot">
        {conversationActive && (
          <motion.div
            className="conversation-transcript"
            initial={{ opacity: 0, y: reducedMotion ? 0 : 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            {transcript}
          </motion.div>
        )}
        <AnimatePresence initial={false}>
        {!conversationActive && (
          <motion.div
            key="hero"
            className="home-hero"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.18 }}
          >
            {hero ?? <>
            <div className="home-art" aria-hidden="true"><img src={persona?.art ?? '/brand/home.webp'} alt="" draggable={false} /></div>
            <div className="home-greeting" data-testid={persona ? 'agency-chat-greeting' : undefined}><h1>{persona?.title ?? t('home.title')}</h1><p>{persona?.subtitle ?? t('home.subtitle')}</p></div>
            </>}
          </motion.div>
        )}
        </AnimatePresence>
        </div>

        <div key="composer" className="conversation-composer-slot">{children}</div>

        {!conversationActive && showSuggestions && !persona && !hero && (
          <motion.section
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: reducedMotion ? 0 : 0.18 }}
            className="home-suggestions"
            aria-label={t('home.suggestions')}
          >
            <div className="home-card-grid" key={selection.offset}>{suggestionPage(selection.items, selection.offset).map((item, index) => {
              const Icon = icons[item.icon]
              return (
                <button key={item.id} className="home-card" style={{ animationDelay: `${80 + index * 60}ms` }} disabled={hasDraft} onClick={() => {
                  const store = useComposerStore.getState()
                  if (store.getDraft(draftKey).text.trim()) return
                  store.setTextFor(draftKey, t(item.prompt))
                  container.current?.querySelector('textarea')?.focus()
                }}>
                  <span className="home-card-icon"><Icon size={20} /></span>
                  <span><strong>{t(item.title)}</strong><small>{t(item.description)}</small></span>
                </button>
              )
            })}</div>
            <button className="home-more" disabled={hasDraft} onClick={() => setSelection((current) => ({
              ...current,
              offset: (current.offset + 4) % current.items.length,
            }))}><RefreshCw size={12} />{t('home.more')}</button>
          </motion.section>
        )}
      </div>

      {/* Sin el Engine no se puede escribir: se dice, en vez de un «listo» permanente. */}
      {!conversationActive && !pane && (
        <footer className="home-footer">
          {!engineReady && <p className="home-unavailable" role="status">{t('home.unavailable')}</p>}
          {!persona && !hero && <p>“Better tools for brighter minds.”</p>}
        </footer>
      )}
    </div>
  )
}
