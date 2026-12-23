import type { SendOptions } from '../engine/useEngineSession'
import { useCallback, useMemo } from 'react'
import { ChevronsLeft, MessageSquarePlus, X } from 'lucide-react'
import { useI18n } from '../../i18n'
import ChatView from '../../components/ChatView'
import { useCapabilities } from '../engine/capabilities'
import { useEngineCommands, useEngineData } from '../engine/EngineContext'
import { shownAlias, useEnvironmentCatalog } from '../engine/environmentCatalog'
import { selectSessionModel } from '../engine/sessionSelectors'
import { LOCAL_ENGINE } from '../../platform/environments'
import { useComposerStore } from '../../stores/composer'
import { markDraftSending, paneDraftKey, useBoardStore, type BoardPane, type PaneDraft } from '../../stores/board'
import { environmentOf, useEnvironments } from '../../stores/environments'
import { selectReasoning, useSessionUiStore } from '../../stores/sessionUi'
import type { DraftPermission } from '../../stores/conversationDraft'
import type { AttachmentRef } from '../../types'
import type { ModelSummary } from '../../services/engine'
import { cn } from '../../lib/utils'
import { movePaneDraft } from '../projects/draftProject'
import { paneEngine } from './profilePanes'
import { panesOnFolderOf } from './sharedFolder'
import { toast } from 'sonner'

const EMPTY_SEARCH = Promise.resolve({ root: '', files: [] })

/**
 * Panel de una conversación nueva que aún no existe. Tiene composer, modo,
 * permisos y modelo, pero ninguna sesión: no consulta historial, procesos ni
 * notificaciones. Con el primer mensaje se crea la sesión (del proyecto o
 * general) y el panel pasa a ser un panel normal de esa sesión. Nace en el
 * entorno del panel, el que dice su chip: no en el de Normal ni en el de otro.
 */
export default function DraftPane({
  pane,
  focused,
  pointed,
  onFocus,
  onRemove,
  onOpenProviders,
}: {
  pane: BoardPane & { draft: PaneDraft }
  focused: boolean
  pointed?: boolean
  onFocus: (paneId: string) => void
  onRemove: (paneId: string) => void
  onOpenProviders: () => void
}) {
  const { t } = useI18n()
  const commands = useEngineCommands()
  const data = useEngineData()
  const updatePaneDraft = useBoardStore((state) => state.updatePaneDraft)
  const setDraftEngine = useBoardStore((state) => state.setDraftEngine)
  const materializePane = useBoardStore((state) => state.materializePane)
  const setCollapsed = useBoardStore((state) => state.setCollapsed)
  const expandPane = useBoardStore((state) => state.expandPane)
  const key = paneDraftKey(pane.paneId)
  const reasoningEffort = useSessionUiStore(selectReasoning(key))
  const setReasoningFor = useSessionUiStore((state) => state.setReasoningFor)
  const project = useMemo(
    () => (pane.draft.projectId ? data.projects.find((item) => item.id === pane.draft.projectId) ?? null : null),
    [data.projects, pane.draft.projectId],
  )
  const engine = useEnvironments(() => paneEngine(pane)) ?? LOCAL_ENGINE
  const connected = useEnvironments(() => (engine === LOCAL_ENGINE ? data.ready : environmentOf(engine)?.state === 'ready'))
  const catalog = useEnvironmentCatalog(engine)
  const capabilities = useCapabilities(engine)
  // Con la sesión ya creada (un primer envío que no salió), el suyo; si no, el
  // que tendrá al nacer.
  const activeModel = pane.draft.model
    ?? selectSessionModel(catalog.models, pane.draft.sessionId ? data.sessionsById[pane.draft.sessionId] : null)
    ?? catalog.models.find((model) => model.active) ?? null
  const title = t('sidebar.newChat')

  const send = useCallback(async (text: string, attachments: AttachmentRef[] = [], options?: SendOptions) => {
    const current = useBoardStore.getState().panes.find((item) => item.paneId === pane.paneId)
    if (!current?.draft) return false
    const sent = markDraftSending(pane.paneId)
    try {
      const sessionId = await commands.materializeDraft({ key, ...current.draft, engine: paneEngine(current) ?? undefined }, {
        activate: false,
        // No quedó puesto: este envío lo dice y el siguiente sale con el de la conversación.
        onModelNotSet: () => updatePaneDraft(pane.paneId, { model: null }),
      })
      if (!sessionId) return false
      const ok = options
        ? await commands.sendTo(sessionId, text, attachments, options)
        : await commands.sendTo(sessionId, text, attachments)
      if (ok) {
        // Whatever was typed while it was on its way belongs to the conversation the pane becomes.
        useComposerStore.getState().carryDraft(key, sessionId)
        materializePane(pane.paneId, sessionId)
      }
      // El reintento reutiliza la sesión ya creada.
      else updatePaneDraft(pane.paneId, { sessionId })
      return ok
    } finally {
      sent()
    }
  }, [commands, key, materializePane, pane.paneId, updatePaneDraft])

  const focus = useCallback(() => {
    if (!focused) onFocus(pane.paneId)
  }, [focused, onFocus, pane.paneId])

  // El chip de proyecto del composer (#42). Un proyecto que ya está en otro
  // panel avisa, como al añadirlo: dos agentes en la misma carpeta pueden pisarse.
  const chooseProject = useCallback((projectId: string | null) => {
    if (!movePaneDraft(pane.paneId, projectId) || !projectId) return
    const chosen = data.projects.find((item) => item.id === projectId)
    if (!chosen) return
    const others = useBoardStore.getState().panes.filter((other) => other.paneId !== pane.paneId)
    const shared = panesOnFolderOf(chosen, others, data.sessionsById, t('sidebar.newChat'))
    if (shared.length > 0) {
      toast.warning(t('board.sameProject.title'), { description: t('board.sameProject.body', { project: chosen.name || chosen.root, panes: shared.join(', ') }) })
    }
  }, [data.projects, data.sessionsById, pane.paneId, t])

  if (pane.collapsed) {
    return (
      <div data-pane-id={pane.paneId} data-draft className={cn('pane-strip', focused && 'is-focused')}>
        <button type="button" className="pane-strip-expand" aria-label={t('board.pane.expand')} title={title} onClick={() => expandPane(pane.paneId, { focus: true })}>
          <MessageSquarePlus size={13} aria-hidden="true" />
          <span className="pane-strip-title" aria-hidden="true">{title}</span>
        </button>
      </div>
    )
  }

  return (
    <section
      aria-label={title}
      data-pane-id={pane.paneId}
      data-draft
      data-focused={focused || undefined}
      data-pointed={pointed || undefined}
      className={cn('session-pane', focused && 'is-focused')}
      style={{ width: pane.width }}
      onPointerDownCapture={focus}
      onFocusCapture={focus}
    >
      <header className={cn('pane-header', focused && 'is-focused')} data-testid="pane-header">
        <div className="pane-header-identity">
          <span className="pane-header-title" title={title}>{title}</span>
          {project && <span className="pane-header-project" title={project.root}>{project.name}</span>}
        </div>
        <div className="pane-header-controls">
          <button type="button" aria-label={t('board.pane.collapse')} title={t('board.pane.collapse')} className="pane-header-icon" onClick={() => setCollapsed(pane.paneId, true)}>
            <ChevronsLeft size={15} />
          </button>
          <button type="button" aria-label={t('board.pane.remove')} title={t('board.pane.remove')} className="pane-header-icon" onClick={() => onRemove(pane.paneId)}>
            <X size={15} />
          </button>
        </div>
      </header>
      <div className="session-pane-body">
        <div className="session-pane-chat">
          <ChatView
            homeContext={{ projectName: project?.name ?? null, changedFiles: null }}
            homeVariant="pane"
            messages={[]}
            sessionId=""
            composerDraftKey={key}
            draftProject={{
              projectId: pane.draft.projectId,
              onChange: chooseProject,
              engine,
              onEngineChange: (next) => setDraftEngine(pane.paneId, next),
              locked: Boolean(pane.draft.sessionId),
            }}
            isStreaming={false}
            engineReady={connected}
            onSend={send}
            onStop={() => {}}
            onOpenProviders={onOpenProviders}
            models={catalog.models}
            providers={catalog.providers}
            activeAlias={shownAlias(activeModel, catalog)}
            activeModel={activeModel}
            onUseModel={(model: ModelSummary) => updatePaneDraft(pane.paneId, { model })}
            onDiscoverModels={catalog.discover}
            onRefreshModels={catalog.refresh}
            sessionMode={pane.draft.mode}
            onModeChange={(mode) => updatePaneDraft(pane.paneId, { mode })}
            reasoningEffort={reasoningEffort}
            onReasoningChange={(effort) => setReasoningFor(key, effort)}
            timelines={{}}
            onResolveApproval={() => {}}
            permissionProfile={pane.draft.permissionProfile}
            effectivePermissionProfile={pane.draft.permissionProfile}
            permissionProfilesV2={capabilities.permission_profiles_v2 === true}
            onPermissionChange={(profile) => updatePaneDraft(pane.paneId, { permissionProfile: profile as DraftPermission })}
            onSearchFiles={() => EMPTY_SEARCH}
            historyNote={null}
            historyPhase="loaded"
            composerPrimary={false}
            composerAcceptsGlobalFocus={focused}
          />
        </div>
      </div>
    </section>
  )
}
