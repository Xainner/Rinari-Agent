import { useCallback, useMemo } from 'react'
import ChatView from '../../components/ChatView'
import QueueBar from '../../components/chat/QueueBar'
import { useConfirm } from '../../components/ui/useConfirm'
import { ZoneBoundary } from '../../components/ZoneBoundary'
import { useI18n } from '../../i18n'
import type { AttachmentRef } from '../../types'
import { dispatchAction } from '../../services/actions'
import { usePresenceStore } from '../../stores/presence'
import { useSessionDockStore } from '../../stores/sessionDock'
import { useUIStore } from '../../stores/ui'
import { engineOfSession } from '../../platform/environments'
import { usePaneSession } from '../board/usePaneSession'
import { ReadTrackingContext } from '../board/useResultVisibility'
import { useEngineCommands, useEngineData } from '../engine/EngineContext'
import { shownAlias } from '../engine/environmentCatalog'
import { runUiCommand } from '../engine/slashUi'
import type { SendOptions } from '../engine/useEngineSession'
import { art } from '../rinari/art'
import { PresenceAwayNotice } from './PresenceOutbox'

/**
 * La vista «Rinari» del panel lateral (plan 0.4.6 §11.1, idea-presencia §3.3):
 * su conversación de Presencia al lado de un chat, sin salir de él. Lo que el
 * dueño le escribe aquí lleva el chat abierto como contexto, así «esto» es ese
 * chat. Con Presencia apagada, dice cómo encenderla.
 */
export default function PresenceSideChat({ hostSessionId }: { hostSessionId: string }) {
  const { t } = useI18n()
  const enabled = usePresenceStore((state) => state.enabled)
  const presenceId = usePresenceStore((state) => state.sessionId)
  if (!enabled || !presenceId) {
    return (
      <div className="dock-empty" data-testid="presence-side-off">
        <img src={art.chibi('sleep')} alt="" draggable={false} />
        <p className="font-display text-[15px] font-bold text-[var(--text)]">{t('presence.side.off')}</p>
        <p>{t('presence.side.offHint')}</p>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => dispatchAction('presence-settings')}>
          {t('presence.side.settings')}
        </button>
      </div>
    )
  }
  return <PresenceSideConversation presenceId={presenceId} hostSessionId={hostSessionId} />
}

function PresenceSideConversation({ presenceId, hostSessionId }: { presenceId: string; hostSessionId: string }) {
  const commands = useEngineCommands()
  const data = useEngineData()
  const { ask: confirm, dialog: confirmDialog } = useConfirm()
  const session = usePaneSession(presenceId)
  const revealDock = useSessionDockStore((state) => state.reveal)
  const steering = data.status?.capabilities.turn_steering_v1 === true
  // Un Engine anterior no conoce `context`: sin él, el mensaje va solo.
  const withContext = data.status?.capabilities.turn_context_v1 === true
  const context = useMemo(() => (withContext ? { session_id: hostSessionId } : undefined), [hostSessionId, withContext])
  const send = useCallback(
    (text: string, attachments: AttachmentRef[] = [], options: SendOptions = {}) =>
      session.send(text, attachments, context ? { ...options, context } : options),
    [context, session],
  )
  const readTracking = useMemo(() => ({ sessionId: presenceId, visible: true }), [presenceId])
  return (
    <ReadTrackingContext.Provider value={readTracking}>
      <div className="presence-side" data-testid="presence-side" data-session-id={presenceId}>
        <PresenceAwayNotice />
        <ZoneBoundary zone="presence-side">
          <ChatView
            processesInPanel={data.status?.capabilities.desktop_terminal_v1 === true}
            homeContext={{ projectName: null, changedFiles: null }}
            homeVariant="pane"
            messages={session.messages}
            sessionId={presenceId}
            isStreaming={session.busy}
            engineReady={session.connected}
            onSend={send}
            onUiCommand={(name, text) => runUiCommand(name, text, {
              sessionId: presenceId,
              reveal: revealDock,
              fork: commands.forkSession,
              rename: commands.renameSession,
              confirm,
              hasProject: false,
            })}
            onPrepareAttachments={session.prepareAttachments}
            onCancelAttachmentPreparation={session.cancelAttachmentPreparation}
            onImplementPlan={session.implementPlan}
            onStop={session.stop}
            onSteer={steering ? (text, files, now) => commands.steerTo(presenceId, text, files, now, context) : undefined}
            onQueue={steering ? (text, files) => commands.queueTo(presenceId, text, files) : undefined}
            onOpenProviders={() => useUIStore.getState().goSettings('providers', engineOfSession(presenceId))}
            models={session.catalog.models}
            providers={session.catalog.providers}
            activeAlias={shownAlias(session.activeModel, session.catalog)}
            activeModel={session.activeModel}
            onUseModel={session.useModel}
            onDiscoverModels={session.catalog.discover}
            onRefreshModels={session.catalog.refresh}
            sessionMode={session.record?.mode ?? null}
            onModeChange={session.setMode}
            reasoningEffort={session.reasoningEffort}
            onReasoningChange={session.setReasoningEffort}
            timelines={session.timelines}
            onResolveApproval={session.resolveApproval}
            permissionProfile={session.record?.permission_profile ?? 'workspace'}
            effectivePermissionProfile={session.record?.effective_permission_profile ?? 'workspace'}
            permissionProfilesV2={data.status?.capabilities.permission_profiles_v2 === true}
            onPermissionChange={session.setPermission}
            onSearchFiles={session.searchFiles}
            historyNote={data.historyInfo[presenceId] ?? null}
            historyPhase={data.historyPhases?.[presenceId] ?? 'unloaded'}
            onRetryHistory={() => void commands.retryHistoryFor(presenceId)}
            onLoadEarlier={() => commands.loadEarlierFor(presenceId)}
            composerPrimary={false}
            composerAcceptsGlobalFocus={false}
          />
        </ZoneBoundary>
        <QueueBar sessionId={presenceId} refreshKey={session.busy} showInput={!steering} />
      </div>
      {confirmDialog}
    </ReadTrackingContext.Provider>
  )
}
