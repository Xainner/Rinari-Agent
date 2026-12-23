import { createContext, useContext, useState } from 'react'
import { toast } from 'sonner'
import { useI18n } from '../../i18n'
import type { PendingApproval } from '../../types'
import { commandMessage, engineApi } from '../../services/engine'
import { runsInItsConversation } from '../schedules/scheduleModel'
import type { ApprovalTimelineItem, TurnTimeline } from './types'

/** Sesión de una ejecución programada: sus aprobaciones ofrecen «Permitir para esta tarea». */
export const ScheduledRunContext = createContext<string | null>(null)

/**
 * «Permitir para esta tarea» solo en la sesión propia de una ejecución: una
 * tarea que corre en su conversación («Repetir aquí») no lleva permisos.
 */
export function scheduledRunOf(timeline: Pick<TurnTimeline, 'origin' | 'sessionId'> | null | undefined): string | null {
  return timeline?.origin?.kind === 'schedule' && !runsInItsConversation(timeline.origin) ? timeline.sessionId : null
}

/** What a request says, also when its turn is not loaded here. */
export function approvalCard(approval: PendingApproval): ApprovalTimelineItem {
  return approval.card ?? {
    id: `approval:${approval.approval_id}`,
    type: 'approval',
    activitySeq: 0,
    occurredAt: 0,
    approvalId: approval.approval_id,
    status: 'pending',
    capability: approval.capability,
    target: approval.target ?? undefined,
    risk: approval.risk,
    description: approval.description,
  }
}

const FULL_CLASS: Record<string, string> = { allow_once: 'btn btn-primary', deny: 'btn btn-ghost' }

/**
 * Lo que se puede contestar a una solicitud: lo mismo en su tarjeta que en las
 * acciones rápidas de un panel plegado (`buttonClass` pone su tamaño).
 */
export function ApprovalActions({ item, disabled, onResolve, buttonClass = (decision) => FULL_CLASS[decision] ?? 'btn btn-secondary' }: {
  item: ApprovalTimelineItem
  disabled: boolean
  onResolve: (id: string, decision: string) => void
  buttonClass?: (decision: string) => string
}) {
  const { t } = useI18n()
  const runSession = useContext(ScheduledRunContext)
  const [granting, setGranting] = useState(false)
  // Los alcances según la conversación (#56): en un chat suelto «En este
  // chat»; en una de proyecto «En esta sesión» y «Siempre en este proyecto».
  // Un chat suelto no tiene «siempre»: el Engine ya no lo ofrece.
  const project = item.grantScope === 'project'
  // Una herramienta de un conector: «Siempre» la deja permitida con su
  // servidor, también en un chat suelto (no sabemos si es de proyecto).
  const tool = item.grantScope === 'mcp_tool'
  const choices: Array<[string, string]> = [
    ['deny', t('approval.choice.deny')],
    ['allow_once', t('approval.choice.once')],
    // In read-only, «this session» covers only this exact command.
    ['allow_session', t(item.ruleId === 'read_only_command' ? 'approval.choice.sameCommand' : tool ? 'approval.choice.conversation' : project ? 'approval.choice.session' : 'approval.choice.chat')],
    ['allow_project', t(tool ? 'approval.choice.tool' : 'approval.choice.project')],
  ]
  // «Siempre…» solo si el Engine lo ofrece; en un chat suelto, solo el de una herramienta.
  const offered = choices.filter(([decision]) => decision === 'allow_project'
    ? (project || tool) && Boolean(item.choices?.includes(decision))
    : item.choices ? item.choices.includes(decision) : true)
  // La tarea suma el permiso y la ejecución sigue: las próximas no preguntan.
  const allowForTask = async () => {
    if (!runSession) return
    setGranting(true)
    try {
      await engineApi.scheduleGrant({ sessionId: runSession, capability: item.capability, target: item.target ?? null, approvalId: item.approvalId })
      onResolve(item.approvalId, 'allow_session')
    } catch (error) {
      toast.error(commandMessage(error))
    } finally {
      setGranting(false)
    }
  }
  // The next request can take the place of the one just answered: the second
  // click of a double click is not an answer to it.
  const once = (action: () => void) => (event: { detail: number }) => { if (event.detail < 2) action() }
  return <>
    {offered.map(([decision, label]) => <button key={decision} type="button" disabled={disabled} onClick={once(() => onResolve(item.approvalId, decision))} className={buttonClass(decision)}>{label}</button>)}
    {runSession && item.reusable !== false && offered.some(([decision]) => decision === 'allow_session') && (
      <button type="button" disabled={disabled || granting} onClick={once(() => void allowForTask())} className={buttonClass('allow_task')}>
        {t('approval.choice.task')}
      </button>
    )}
  </>
}
