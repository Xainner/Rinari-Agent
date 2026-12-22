import { Check, ChevronRight, CircleAlert, CircleDashed, Copy, CornerDownLeft, Stethoscope, StickyNote, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { memo, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { hasTranslation, useI18n, type I18nKey } from '../../i18n'
import { commandMessage, engineApi, errorText } from '../../services/engine'
import { copyText } from '../../lib/clipboard'
import { cn } from '../../lib/utils'
import { contextEngine, engineOfSession } from '../../platform/environments'
import { useUIStore } from '../../stores/ui'
import PlanCard from '../plan/PlanCard'
import MessageBubble from '../../components/MessageBubble'
import { useResultVisibility } from '../board/useResultVisibility'
import type { TurnTimeline, ModelTimelineItem, LeftItem } from './types'
import { presentedChangeSets } from './changeSetPresentation'
import { failureTab, turnFailure, type TurnFailure } from './turnFailure'
import { AutoResume } from '../resume/AutoResume'
import { useOptionalEngineCommands } from '../engine/EngineContext'
import { useCalmMotion } from '../../lib/motion'
import { ReturnPill, useReturnMark } from './ReturnMark'
import { useFollowupStore } from '../followups/followupStore'
import { PresenceRowContext } from '../presence/presenceRow'
import { isSpokenText } from '../presence/SpokenText'

export interface TurnResultProps {
  timeline: TurnTimeline
  /** Acción única de implementación para un PLAN (la aporta la conversación). */
  planActions?: ReactNode
  provisional?: ModelTimelineItem
}

const TERMINAL = new Set(['completed', 'failed', 'stopped', 'cancelled'])

/**
 * Respuesta final canónica de un turno. Es el único lugar donde se pinta el
 * cuerpo terminado, en Normal y en Boards: Markdown completo (código, enlaces,
 * imágenes, acciones de copiar) o el plan original con su acción explícita,
 * el changeset confirmado del turno y, si falló, el error y su diagnóstico.
 * `completed`, `failed`, `stopped` y `cancelled` conservan su identidad; no se
 * normalizan a un mensaje genérico. Cambiar el modo actual no altera cómo se
 * ve un turno histórico: `timeline.mode` es el del turno.
 *
 * El bloque entero es el ancla de lectura (`useResultVisibility`): un
 * resultado cuenta como leído cuando su cuerpo real está en pantalla, no
 * cuando un marcador de 1 px asoma.
 */
/**
 * Lo que la respuesta deja abierto (`turn.finish`, plan 0.4.6 §7.2), bajo la
 * respuesta: qué queda y por qué. La respuesta dice que algo queda; aquí está
 * la lista, para no repetirla en el texto.
 *
 * Cada cosa trae dos acciones (§9.3): «Hacerlo ahora» la manda como mensaje
 * del dueño en esta conversación (si hay un turno en curso, se suma a él,
 * como «Hacer aquí» en una nota) y «Recordármelo» la guarda como nota suya en
 * el panel de notas. Una cosa guardada dice «En tus notas» mientras su nota
 * siga pendiente, también al volver a abrir la conversación.
 */
type LeftState = 'busy' | 'sent' | 'kept'

function LeftList({ items, sessionId, turnId }: { items: LeftItem[]; sessionId?: string; turnId: string }) {
  const { t } = useI18n()
  const commands = useOptionalEngineCommands()
  const notes = useFollowupStore((state) => (sessionId ? state.bySession[sessionId] : undefined))
  const upsert = useFollowupStore((state) => state.upsert)
  const [states, setStates] = useState<Record<number, LeftState>>({})
  const title = t(items.length === 1 ? 'turnResult.left.one' : 'turnResult.left.many', { n: items.length })
  const set = (index: number, value: LeftState | null) => setStates((current) => {
    const next = { ...current }
    if (value) next[index] = value
    else delete next[index]
    return next
  })
  const keptNow = (index: number) => notes?.some((note) => note.from_left?.turn_id === turnId && note.from_left.index === index) ?? false

  async function doNow(index: number, item: LeftItem) {
    if (!commands || !sessionId) return
    set(index, 'busy')
    try {
      const message = t('turnResult.left.doNowMessage', { what: item.what })
      const delivered = commands.isBusy(sessionId)
        ? await commands.steerTo(sessionId, message)
        : await commands.sendTo(sessionId, message)
      set(index, delivered ? 'sent' : null)
    } catch (error) {
      set(index, null)
      toast.error(commandMessage(error))
    }
  }

  async function remind(index: number) {
    if (!sessionId) return
    set(index, 'busy')
    try {
      const result = await engineApi.followupRemember(sessionId, turnId, index)
      upsert(result.suggestion, result.created)
      set(index, 'kept')
    } catch (error) {
      set(index, null)
      toast.error(commandMessage(error))
    }
  }

  return (
    <section className="turn-left" data-testid="turn-left" aria-label={title}>
      <p className="turn-left-title"><CircleDashed size={13} aria-hidden="true" className="turn-left-icon" />{title}</p>
      <ul className="turn-left-list">
        {items.map((item, index) => {
          const state = states[index]
          const done = state === 'sent' ? 'sent' : state === 'kept' || keptNow(index) ? 'kept' : null
          return (
            <li key={`${index}:${item.what}`} className="turn-left-item" data-testid="turn-left-item" data-state={done ?? undefined}>
              <span className="turn-left-text">
                <span className="turn-left-what">{item.what}</span>
                {item.why && <span className="turn-left-why">{item.why}</span>}
              </span>
              {sessionId && (
                <span className={cn('turn-left-actions', done && 'is-done')}>
                  {done
                    ? (
                      <span className="r-chip turn-left-done" data-tone={done === 'sent' ? 'success' : undefined} data-testid="turn-left-done">
                        {done === 'sent' ? <Check size={11} aria-hidden="true" /> : <StickyNote size={11} aria-hidden="true" />}
                        {t(done === 'sent' ? 'turnResult.left.sent' : 'turnResult.left.kept')}
                      </span>
                    )
                    : <>
                      {commands && (
                        <button type="button" className="btn btn-ghost btn-xs" data-testid="turn-left-do-now" disabled={state === 'busy'}
                          title={t('turnResult.left.doNowHint')} aria-label={`${t('turnResult.left.doNow')}: ${item.what}`} onClick={() => void doNow(index, item)}>
                          <CornerDownLeft size={12} aria-hidden="true" />{t('turnResult.left.doNow')}
                        </button>
                      )}
                      <button type="button" className="btn btn-ghost btn-xs" data-testid="turn-left-remind" disabled={state === 'busy'}
                        title={t('turnResult.left.remindHint')} aria-label={`${t('turnResult.left.remind')}: ${item.what}`} onClick={() => void remind(index)}>
                        <StickyNote size={12} aria-hidden="true" />{t('turnResult.left.remind')}
                      </button>
                    </>}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** La respuesta como texto, con lo que queda en lista al final (lo mismo que reciben los canales). */
export function withLeft(content: string, left?: LeftItem[]): string {
  if (!left || left.length === 0) return content
  return `${content.trimEnd()}\n\n${left.map((item) => `- ${item.what}${item.why ? `: ${item.why}` : ''}`).join('\n')}`
}

function TurnResult({ timeline, planActions, provisional }: TurnResultProps) {
  const { t } = useI18n()
  const final = provisional ?? [...timeline.items].reverse().find((item) => item.type === 'model' && item.outputKind === 'final' && item.content)
  const { changes: changeSets } = presentedChangeSets(timeline)
  const terminal = TERMINAL.has(timeline.status)
  const ref = useResultVisibility(timeline.turnId, terminal)
  // Terminó mientras no estabas (#62): borde con brillo y «Nuevo · terminó hace…» hasta que se lee.
  const calm = useCalmMotion()
  const back = useReturnMark(timeline.turnId, calm)
  const failed = timeline.status === 'failed'
  const cut = terminal && timeline.cut === true
  const commands = useOptionalEngineCommands()
  // Presencia: lo que dice ella en el intercambio de ahora sale como subtítulo,
  // palabra a palabra solo si llegó mientras mirabas (no al volver al chat).
  const place = useContext(PresenceRowContext)
  const liveAtMount = useRef(!terminal)
  const spoken = place === 'now' && final?.type === 'model' && timeline.mode !== 'plan' && !provisional && isSpokenText(final.content)
  if (!final && changeSets.length === 0 && !failed && !cut) return null
  return (
    <div ref={ref} data-testid="turn-result" data-turn-id={timeline.turnId} data-status={timeline.status} data-return={back.state ?? undefined} data-spoken={spoken ? '' : undefined} className="turn-result space-y-3">
      {back.state && <ReturnPill outcome={back.outcome} completedAt={back.completedAt} />}
      {provisional && terminal && <p className="text-xs text-[var(--warning)]">{t('activity.partialText')}</p>}
      {final?.type === 'model' && (timeline.mode === 'plan' && !provisional
        ? (
          // El plan, como tarjeta compacta; entero en la vista «Plan» del panel lateral (#55).
          <PlanCard content={final.content} turnId={timeline.turnId} actions={planActions} />
        )
        : <>
          <MessageBubble
            message={{ id: final.id, role: 'assistant', content: final.content, createdAt: final.occurredAt, turnId: timeline.turnId }}
            copyContent={withLeft(final.content, final.left)}
            onFork={!provisional && terminal && commands?.forkSession && timeline.sessionId
              ? () => commands.forkSession(timeline.sessionId!, timeline.turnId)
              : undefined}
            spoken={spoken ? { animate: liveAtMount.current } : undefined}
          />
          {!provisional && final.left && final.left.length > 0 && <LeftList items={final.left} sessionId={timeline.sessionId} turnId={timeline.turnId} />}
        </>)}
      {/* Los cambios del turno viven en el Resumen (0.4.6); en el chat queda la cuenta del pie.
          Sin respuesta escrita, una línea: el resultado tiene algo que leer y se marca como visto. */}
      {!final && changeSets.length > 0 && !failed && !cut && (
        <p className="turn-changes-pointer" data-testid="turn-changes-pointer">
          {t('changes.card.noAnswer', { files: t(changeSets.at(-1)!.files.length === 1 ? 'changes.card.filesOne' : 'changes.card.files', { n: changeSets.at(-1)!.files.length }) })}
        </p>
      )}
      {cut && (
        <p className="turn-cut" data-testid="turn-cut" role="note">
          <TriangleAlert size={14} aria-hidden="true" className="turn-cut-icon" />
          <span>{t(final ? 'turnResult.cut' : 'turnResult.cutEmpty')}</span>
        </p>
      )}
      {failed && <FailureCause timeline={timeline} />}
      {failed && timeline.errorDetails?.history_preserved === true && (
        <p className="text-xs text-[var(--text-muted)]">{t('turnResult.historyPreserved')}</p>
      )}
      {failed && timeline.errorDetails && <FailureDiagnostics details={timeline.errorDetails} code={timeline.errorCode} />}
    </div>
  )
}

/**
 * La razón real del fallo, dicha claro, con la acción que ayuda: revisar uso
 * y límites, la conexión o los modelos del proveedor **que falló** (no del
 * seleccionado ahora). El mensaje del proveedor sigue debajo, tal cual.
 */
/** Causas que no se arreglan reintentando con el mismo modelo: se ofrece otro. */
const SWITCHABLE = new Set(['quota', 'rate', 'limit', 'auth', 'key', 'access', 'model', 'disabled'])
/** A provider limit: the conversation can continue by itself when it resets (#24). */
const LIMITS = new Set(['quota', 'rate', 'limit'])
/** Causas cuyo texto crudo es de Rinari (en inglés), no del proveedor. */
const OWN_TEXT = new Set(['disabled', 'engine', 'stream', 'key'])

/** Datos del diagnóstico con su etiqueta; lo demás se lista con su nombre. */
const DIAG_KEYS = ['reason', 'recoverable', 'reconciled', 'history_preserved', 'provider_alias', 'model', 'http_status', 'provider_error_code', 'provider_response_code', 'limit_kind', 'retry_after_s', 'resets_at', 'request_id', 'kind', 'close', 'attempts'] as const
const DIAG_HIDDEN = new Set(['partial_text', 'provider_id', 'provider'])

/**
 * «Diagnóstico de la interrupción» (#68): una lista con etiquetas en el idioma
 * de la app y «Copiar diagnóstico» para el JSON entero, en vez del JSON crudo.
 */
function FailureDiagnostics({ details, code }: { details: Record<string, unknown>; code?: string }) {
  const { t } = useI18n()
  // «Copiado» se ve en el botón un momento y vuelve solo.
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(timer)
  }, [copied])
  const value = (key: string, raw: unknown): string => {
    if (typeof raw === 'boolean') return t(raw ? 'diag.yes' : 'diag.no')
    if (key === 'reason' && typeof raw === 'string' && hasTranslation(`diag.reason.${raw}`)) return t(`diag.reason.${raw}` as I18nKey)
    return typeof raw === 'string' || typeof raw === 'number' ? String(raw) : JSON.stringify(raw)
  }
  const label = (key: string) => (key === 'provider_alias' ? t('diag.provider') : hasTranslation(`diag.${key}`) ? t(`diag.${key}` as I18nKey) : key)
  const known: string[] = DIAG_KEYS.filter((key) => details[key] !== undefined && details[key] !== null && details[key] !== '')
  const rest = Object.keys(details).filter((key) => !DIAG_HIDDEN.has(key) && !(DIAG_KEYS as readonly string[]).includes(key) && details[key] !== undefined && details[key] !== null)
  const rows: Array<[string, string]> = [...(code ? [[t('diag.code'), code] as [string, string]] : []), ...[...known, ...rest].map((key) => [label(key), value(key, details[key])] as [string, string])]
  const json = JSON.stringify({ ...(code ? { code } : {}), ...Object.fromEntries(Object.entries(details).filter(([key]) => key !== 'partial_text')) }, null, 2)
  return (
    <details className="failure-diag" data-testid="failure-diagnostics">
      <summary className="failure-diag-summary">
        <Stethoscope size={13} aria-hidden="true" />
        <span>{t('turnResult.diagnostics')}</span>
        <ChevronRight size={13} className="failure-diag-chevron" aria-hidden="true" />
      </summary>
      <div className="failure-diag-body">
        <dl className="failure-diag-grid">
          {rows.map(([name, text]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <div className="failure-diag-foot">
          <button
            type="button"
            className="btn btn-quiet btn-xs"
            data-copied={copied || undefined}
            onClick={() => { void copyText(json).then((ok) => { if (ok) setCopied(true); else toast.error(t('turnResult.copyFailed')) }) }}
          >
            {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
            {copied ? t('turnResult.copiedShort') : t('turnResult.copyDiagnostics')}
          </button>
        </div>
      </div>
    </details>
  )
}

function FailureCause({ timeline }: { timeline: TurnTimeline }) {
  const { t } = useI18n()
  // Two environments can have a provider of the same name: this is about the one that failed.
  const environment = engineOfSession(timeline.sessionId) ?? contextEngine()
  const openProvider = useUIStore((s) => s.openProvider)
  const requestModelPicker = useUIStore((s) => s.requestModelPicker)
  const cause = turnFailure(timeline.errorDetails, timeline.errorCode)
  const commands = useOptionalEngineCommands()
  const raw = timeline.error || t('turnResult.failed')
  if (!cause) {
    // Sin causa acreditada, el error se dice por su código en el idioma de la app (#68).
    return (
      <div role="alert" className="flex items-center gap-2 py-1 text-[13px] text-[var(--danger)]">
        <CircleAlert size={13} />{timeline.errorCode ? errorText(timeline.errorCode, timeline.error) : raw}
      </div>
    )
  }
  const tab = failureTab(cause.kind)
  const provider = cause.providerAlias ?? t('failure.theProvider')
  const model = cause.model ?? t('failure.thisModel')
  return (
    <div role="alert" data-failure={cause.kind} className="space-y-1.5 rounded-xl border border-red-500/25 bg-red-500/5 px-3 py-2.5">
      <div className="flex items-start gap-2 text-[13px] text-[var(--danger)]">
        <CircleAlert size={14} className="mt-0.5 shrink-0" />
        <span>
          {t(`failure.${cause.kind}` as I18nKey, { provider, model })}
          {cause.retryAfterS !== undefined && <> {t('failure.retryAfter', { seconds: Math.ceil(cause.retryAfterS) })}</>}
        </span>
      </div>
      {/* Debajo van las palabras del proveedor. «Desactivado», el motor que se
          cerró y la respuesta cortada son textos de Rinari que la frase de
          arriba ya dice en el idioma de la app (#97, #68). */}
      {!OWN_TEXT.has(cause.kind) && <p className="pl-[22px] text-xs break-words text-[var(--text-muted)]">{raw}</p>}
      {(tab || cause.kind === 'context' || cause.kind === 'disabled') && (
        <div className="flex flex-wrap items-center gap-2 pl-[22px]">
          {SWITCHABLE.has(cause.kind) && timeline.sessionId && (
            <button
              type="button"
              data-testid="failure-switch-model"
              onClick={() => requestModelPicker(timeline.sessionId)}
              className="btn btn-secondary btn-xs"
            >
              {t('failure.action.switchModel')}
            </button>
          )}
          {tab && (
            <button
              type="button"
              onClick={() => openProvider({ providerId: cause.providerId, alias: cause.providerAlias, tab }, environment)}
              className="btn btn-secondary btn-xs"
            >
              {cause.kind === 'key' ? t('failure.action.key', { provider }) : t(`failure.action.${tab}` as I18nKey)}
            </button>
          )}
          {cause.kind === 'disabled' && cause.providerAlias && (
            <button
              type="button"
              data-testid="failure-enable-provider"
              onClick={() => {
                const alias = cause.providerAlias!
                void engineApi.providerUpdate(alias, { enabled: true }, environment)
                  .then(() => {
                    toast.success(t('providers.enabledToast', { name: alias }))
                    return commands?.refreshCatalog(false)
                  })
                  .catch((error) => toast.error(commandMessage(error)))
              }}
              className="btn btn-secondary btn-xs"
            >
              {t('failure.action.enableProvider', { provider })}
            </button>
          )}
          {cause.kind === 'context' && (
            <button
              type="button"
              onClick={() => { void engineApi.contextCompact(timeline.sessionId).catch((error) => toast.error(commandMessage(error))) }}
              className="btn btn-secondary btn-xs"
            >
              {t('failure.action.compact')}
            </button>
          )}
          {tab && !cause.providerId && !cause.providerAlias && <span className="text-[11px] text-[var(--text-subtle)]">{t('failure.providerUnknown')}</span>}
        </div>
      )}
      {LIMITS.has(cause.kind) && timeline.sessionId && (
        <AutoResume sessionId={timeline.sessionId} resetsAt={cause.resetsAt} failedAt={timeline.completedAt} />
      )}
    </div>
  )
}

export type { TurnFailure }

export default memo(TurnResult)
