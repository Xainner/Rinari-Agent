import type { I18nKey } from '../../i18n'
import type { VerificationTimelineItem } from './types'

type Translate = (key: I18nKey, vars?: Record<string, string | number>) => string

/** Los motivos de la compuerta que el Engine manda como código (`details`, 0.4.6). */
const REASON: Record<string, I18nKey> = {
  blocked: 'verification.reason.blocked',
  failed: 'verification.reason.failed',
  unresolved: 'verification.reason.unresolved',
  left: 'verification.reason.left',
  failed_before: 'verification.reason.failed_before',
  unfinished: 'verification.reason.unfinished',
  stale: 'verification.reason.stale',
  declared: 'verification.reason.declared',
  no_evidence: 'verification.reason.no_evidence',
  missing: 'verification.reason.missing',
  tasks: 'verification.reason.tasks',
  passed: 'verification.reason.passed',
}

/** Los que se entienden sin nombrar ninguna comprobación. */
const WHOLE = new Set(['stale', 'declared', 'no_evidence'])

/** Los tipos de comprobación del Engine; una sin comando se nombra por su tipo. */
const KIND: Record<string, I18nKey> = {
  test: 'verification.kind.test',
  lint: 'verification.kind.lint',
  typecheck: 'verification.kind.typecheck',
  build: 'verification.kind.build',
  schema: 'verification.kind.schema',
  manual: 'verification.kind.manual',
  custom: 'verification.kind.custom',
}

const MAX_COMMAND = 160

/** Un comando largo conserva el final: ahí van el archivo y el filtro. */
const command = (value: string) => (value.length > MAX_COMMAND ? `…${value.slice(1 - MAX_COMMAND)}` : value)

const OUTCOMES = new Set(['DONE', 'IMPLEMENTED_UNVERIFIED', 'PARTIAL', 'BLOCKED', 'FAILED'])

/** Lo que dijo de lo hecho una comprobación terminada. */
export function verdictLabel(item: Pick<VerificationTimelineItem, 'status' | 'outcome'>, t: Translate): string {
  if (item.status === 'failed') return t('verification.unavailable')
  return t(`verification.outcome.${item.outcome && OUTCOMES.has(item.outcome) ? item.outcome : 'other'}` as I18nKey)
}

/**
 * Por qué la compuerta decidió eso, en el idioma de la app. Un código que no
 * conocemos, o un Engine que solo manda sus frases, se muestra como vino.
 */
export function verdictReasons(item: Pick<VerificationTimelineItem, 'reasons' | 'details' | 'detail'>, t: Translate): string[] {
  const reasons = item.reasons?.length ? item.reasons : item.detail ? [item.detail] : []
  // Van uno a uno con las frases: con otro largo, no se sabe cuál es cuál.
  const details = item.details?.length === reasons.length ? item.details : undefined
  return reasons.map((reason, index) => {
    const said = details?.[index]
    const key = said && REASON[said.code]
    if (!said || !key) return reason
    if (WHOLE.has(said.code)) return t(key)
    const words = said.code === 'left' || said.code === 'blocked' || said.code === 'unresolved' || said.code === 'tasks'
    const items = said.items.map((value) => (words ? value : KIND[value] ? t(KIND[value]) : command(value))).filter(Boolean)
    return items.length ? t(key, { items: items.join(said.code === 'missing' || said.code === 'passed' ? ', ' : '; ') }) : reason
  })
}
