import type { I18nKey } from '../../i18n'
import { errorText } from '../../services/engine'
import type { ProviderTab } from '../../stores/ui'
import type { TurnTimeline } from './types'

/**
 * Por qué falló un turno, a partir de lo que dijo el Engine (`provider_error_code`,
 * `limit_kind`, `http_status`), nunca del texto del mensaje. Sin una causa
 * acreditada devuelve `null` y la vista muestra solo el mensaje recibido.
 */
export type FailureKind = 'quota' | 'rate' | 'limit' | 'auth' | 'key' | 'access' | 'model' | 'context' | 'request' | 'upstream' | 'stream' | 'engine' | 'disabled' | 'unlisted'

export interface TurnFailure {
  kind: FailureKind
  /** El proveedor que atendió la solicitud fallida, no el seleccionado ahora. */
  providerId?: string
  providerAlias?: string
  model?: string
  retryAfterS?: number
  retryAt?: string
  /** Cuándo se restablece el límite, si el proveedor lo dijo (plan 0.4.0 #24). */
  resetsAt?: string
  httpStatus?: number
  providerCode?: string
  requestId?: string
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)

export function turnFailure(details: Record<string, unknown> | undefined, errorCode?: string): TurnFailure | null {
  if (!details) return null
  const code = text(details.provider_error_code)
  const status = num(details.http_status)
  const limit = text(details.limit_kind)
  let kind: FailureKind | null = null
  // The owner turned the provider off (#97): nothing was called.
  if (errorCode === 'PROVIDER_DISABLED') kind = 'disabled'
  // Chosen before it left its provider's list: nothing was called either.
  else if (errorCode === 'MODEL_NOT_LISTED') kind = 'unlisted'
  else if (code === 'QUOTA_EXHAUSTED') kind = 'quota'
  else if (code === 'RATE_LIMIT') kind = limit === 'rate' ? 'rate' : limit === 'quota' ? 'quota' : 'limit'
  // Uno que llegó de tu biblioteca sin su clave: no se llamó a nadie (E7c).
  else if (code === 'AUTH' && text(details.credential) === 'missing') kind = 'key'
  else if (code === 'AUTH') kind = status === 403 ? 'access' : 'auth'
  else if (code === 'MODEL_NOT_FOUND' || code === 'MODEL_UNAVAILABLE') kind = 'model'
  else if (code === 'CONTEXT_OVERFLOW') kind = 'context'
  else if (code === 'INVALID_TOOL_SCHEMA' || code === 'INVALID_TOOL_ARGUMENTS' || code === 'VISION_UNSUPPORTED') kind = 'request'
  else if (code === 'SERVER_ERROR' && status !== undefined && status >= 400 && status < 500) kind = 'request'
  else if (code === 'SERVER_ERROR' || code === 'STREAM_INTERRUPTED' || code === 'TIMEOUT') kind = 'upstream'
  // La respuesta llegó a medias y terminó sin su evento final (EOF o [DONE]
  // sin finish_reason): no se culpa a nadie, se dice lo que pasó.
  else if (!code && text(details.kind) === 'STREAM_INTERRUPTED' && text(details.close)) kind = 'stream'
  // El Engine se cerró con el turno en marcha; al reabrir lo cerró él mismo.
  else if (text(details.reason) === 'engine_exited') kind = 'engine'
  if (!kind) return null
  return {
    kind,
    providerId: text(details.provider_id),
    providerAlias: text(details.provider_alias) ?? text(details.provider),
    model: text(details.model),
    retryAfterS: num(details.retry_after_s),
    retryAt: text(details.retry_at),
    resetsAt: text(details.resets_at),
    httpStatus: status,
    providerCode: text(details.provider_response_code),
    requestId: text(details.request_id),
  }
}

/**
 * How long its provider asked to wait: the seconds when they are few, else until
 * when, since a failure is also read long after it. Nothing once that is over.
 */
function waitText({ retryAfterS, retryAt }: TurnFailure, t: (key: I18nKey, vars?: Record<string, string | number>) => string): string | null {
  const at = new Date(retryAt ?? '')
  if (Number.isNaN(at.getTime())) return retryAfterS === undefined ? null : t('failure.retryAfter', { seconds: Math.ceil(retryAfterS) })
  const now = new Date()
  const left = at.getTime() - now.getTime()
  if (left <= 0) return null
  if (left < 90_000) return t('failure.retryAfter', { seconds: Math.ceil(left / 1000) })
  const lang = typeof document === 'undefined' ? undefined : document.documentElement.lang || undefined
  if (at.toDateString() === now.toDateString()) return t('failure.retryAt', { time: at.toLocaleTimeString(lang, { timeStyle: 'short' }) })
  return t('failure.retryOn', { time: at.toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }) })
}

/**
 * Why a turn failed, in one sentence and in the app's language: its cause, or
 * the error by its code when none is proven (#68). Where what the provider
 * answered does not go below (`alone`), it does not send anybody to look there.
 */
export function failureText(
  turn: Pick<TurnTimeline, 'error' | 'errorCode' | 'errorDetails'>,
  t: (key: I18nKey, vars?: Record<string, string | number>) => string,
  alone = false,
): string {
  const cause = turnFailure(turn.errorDetails, turn.errorCode)
  if (!cause) return turn.errorCode ? errorText(turn.errorCode, turn.error) : turn.error || t('turnResult.failed')
  const said = t(alone && cause.kind === 'request' ? 'failure.requestAlone' : `failure.${cause.kind}` as I18nKey, {
    provider: cause.providerAlias ?? t('failure.theProvider'),
    model: cause.model ?? t('failure.thisModel'),
  })
  const wait = waitText(cause, t)
  return wait ? `${said} ${wait}` : said
}

/** Dónde se revisa cada causa en Ajustes > Proveedores; `null` = no hay pantalla que ayude. */
export function failureTab(kind: FailureKind): ProviderTab | null {
  if (kind === 'quota' || kind === 'rate' || kind === 'limit') return 'usage'
  if (kind === 'key') return 'summary'
  if (kind === 'auth' || kind === 'access') return 'connection'
  // «Probar» and the refresh of the list are there.
  if (kind === 'model' || kind === 'unlisted') return 'models'
  return null
}
