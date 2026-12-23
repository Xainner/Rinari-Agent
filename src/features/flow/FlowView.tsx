import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { AlertTriangle, Archive, Folder, GitBranch, MessageSquare, RefreshCw, Workflow } from 'lucide-react'
import { useI18n } from '../../i18n'
import type { FlowStage } from '../../services/engine'
import { dockNamespaceKey, useSessionDockStore } from '../../stores/sessionDock'
import { useUIStore, type FlowScope } from '../../stores/ui'
import { engineOfSession } from '../../platform/environments'
import { useEngineCommands, useEngineData } from '../engine/EngineContext'
import { useCapabilities } from '../engine/capabilities'
import { useEnvironmentCatalog } from '../engine/environmentCatalog'
import { sessionConnection } from '../engine/findSession'
import { requestTurnReveal, revealBoardAttention } from '../board/boardCommands'
import { useProfilePanes } from '../board/profilePanes'
import { projectDisplayName } from '../projects/workspaceModel'
import { cn } from '../../lib/utils'
import { clockLabel, groupByCycle, percent, useFlowReducedMotion } from './flowModel'
import FlowStageCard from './FlowStageCard'
import FlowStageDetail from './FlowStageDetail'
import { useFlow } from './useFlow'
import { SegTabPill } from '../../components/ui/SegTabPill'

/**
 * Vista Flujos: cómo avanzó la conversación activa y cómo intervino la IA,
 * como etapas ordenadas en el tiempo. El canvas es horizontal con columnas en
 * píxeles, como Boards. Los datos son del Engine (`flow.get`):
 * la vista no estima nada y rotula lo que falta.
 */
export default function FlowView({ sessionId, embedded = false }: {
  /** La conversación del panel lateral; sin ella, la activa. */
  sessionId?: string
  /** Dentro del panel lateral (#43). */
  embedded?: boolean
} = {}) {
  const { t, lang } = useI18n()
  const reduced = useFlowReducedMotion()
  const data = useEngineData()
  const commands = useEngineCommands()
  const goBoard = useUIStore((s) => s.goBoard)
  const goNormal = useUIStore((s) => s.goNormal)
  const boardPanes = useProfilePanes()
  const boardSessionIds = useMemo(() => new Set(boardPanes.map((pane) => pane.sessionId)), [boardPanes])
  const isOnBoard = useCallback((sessionId: string) => boardSessionIds.has(sessionId), [boardSessionIds])
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null)

  const projects = useMemo(() => data.projects.filter((project) => !project.archived), [data.projects])
  // El flujo es el de la conversación en la que estás; se actualiza solo con
  // los eventos del Engine (useFlow), sin selector ni recarga manual.
  const wanted = sessionId ?? data.activeSession
  const activeSession = data.sessionsById[wanted] ? wanted : ''
  // Los modelos se nombran con los de donde vive la conversación.
  const catalog = useEnvironmentCatalog(engineOfSession(activeSession))
  // En el panel lateral (#43) se elige «Esta conversación · Proyecto»; el
  // proyecto es el de la conversación, y sin proyecto no se ofrece.
  const projectId = data.sessionsById[activeSession]?.project_id ?? null
  const scopeKind = useSessionDockStore((state) => (embedded && activeSession ? state.flowScope[dockNamespaceKey(state.homeId, activeSession)] : undefined)) ?? 'session'
  const setScopeKind = useSessionDockStore((state) => state.setFlowScope)
  const projectScope = embedded && scopeKind === 'project' && projectId !== null
  const scope = useMemo<FlowScope | null>(
    () => (!activeSession ? null : projectScope && projectId ? { kind: 'project', id: projectId } : { kind: 'session', id: activeSession }),
    [activeSession, projectScope, projectId],
  )

  // Tres estados, no dos: mientras el Engine no está `ready` no se sabe si
  // ofrece flujos. Darlo por soportado era adivinar, y adivinar bien la mayoría
  // de las veces sigue siendo adivinar; se dice «comprobando».
  const capabilities = useCapabilities(engineOfSession(activeSession))
  const connection = sessionConnection(activeSession, data.status?.state === 'ready')
  const support: 'checking' | 'supported' | 'unsupported' =
    connection === 'starting'
      ? 'checking'
      : capabilities.project_flow_v1 === true
        ? 'supported'
        : connection === 'online' ? 'unsupported' : 'checking'
  const flow = useFlow(scope, { enabled: support === 'supported' })
  const stages = flow.data?.stages ?? []
  const selected = stages.find((stage) => stage.id === selectedStageId) ?? null
  useEffect(() => {
    if (selectedStageId && !selected) setSelectedStageId(null)
  }, [selectedStageId, selected])

  /**
   * Navegar a una sesión del flujo. El Engine incluye a propósito sesiones
   * cerradas y archivadas, así que la que se ve en una tarjeta puede no ser
   * abrible: se resuelve **antes** de cambiar de vista.
   *
   * Se usa `prepareSession` y no `selectSession` porque el primero dice por
   * qué falla sin tocar la sesión activa. Cambiar a Normal y pedir el reveal
   * sin esperar dejaba la petición sin consumidor cuando la sesión no abría,
   * y el usuario en una vista que no era la suya.
   */
  const [restorePrompt, setRestorePrompt] = useState<
    { sessionId: string; turnId: string | null; state: 'closed' | 'archived'; title: string } | null
  >(null)
  const [navError, setNavError] = useState<string | null>(null)
  const [navigating, setNavigating] = useState(false)

  const enterSession = useCallback(async (sessionId: string, turnId: string | null): Promise<void> => {
    setNavError(null)
    setRestorePrompt(null)
    if (revealBoardAttention(turnId ? { sessionId, turnId } : { sessionId }, { goBoard })) return
    setNavigating(true)
    try {
      const prepared = await commands.prepareSession(sessionId)
      if (!prepared.ok) {
        if (prepared.reason === 'closed' || prepared.reason === 'archived') {
          setRestorePrompt({ sessionId, turnId, state: prepared.reason, title: prepared.message })
        } else {
          setNavError(prepared.message)
        }
        return
      }
      commands.setActiveSession(sessionId)
      goNormal()
      // ChatView consume la petición al montar la sesión y la conserva hasta que la fila exista.
      if (turnId) requestTurnReveal({ sessionId, turnId })
    } finally {
      setNavigating(false)
    }
  }, [commands, goBoard, goNormal])

  /** Restaurar es una decisión del usuario, no un efecto colateral de pulsar «ir al turno». */
  const confirmRestore = useCallback(async (): Promise<void> => {
    const target = restorePrompt
    if (!target) return
    setNavigating(true)
    setNavError(null)
    try {
      await commands.restoreSession(target.sessionId)
      // `restoreSession` avisa por toast si falla; el estado real se vuelve a
      // preguntar en vez de suponer que salió bien.
      const prepared = await commands.prepareSession(target.sessionId)
      if (!prepared.ok) {
        setNavError(prepared.message)
        return
      }
      setRestorePrompt(null)
      commands.setActiveSession(target.sessionId)
      goNormal()
      if (target.turnId) requestTurnReveal({ sessionId: target.sessionId, turnId: target.turnId })
      void flow.refresh()
    } finally {
      setNavigating(false)
    }
  }, [commands, flow, goNormal, restorePrompt])

  const goToStage = useCallback((stage: FlowStage) => {
    void enterSession(stage.anchor.session_id, stage.anchor.turn_id)
  }, [enterSession])

  const openSession = useCallback((sessionId: string) => {
    void enterSession(sessionId, null)
  }, [enterSession])

  const summary = flow.data?.summary ?? null
  const overall = percent(summary?.progress ?? null)
  const scopeTitle = flow.data?.scope.title ?? (scope?.kind === 'project'
    ? projects.find((project) => project.id === scope.id)?.name ?? ''
    : data.sessionsById[scope?.id ?? '']?.title ?? '')

  return (
    <div className="flow-view" data-testid="flow-view" data-embedded={embedded || undefined}>
      <header className="flow-header">
        {embedded && activeSession && (
          <div className="seg-tabs flow-scope" role="radiogroup" aria-label={t('flow.scopeLabel')}>
            {(['session', 'project'] as const).map((kind) => {
              const on = (kind === 'project') === projectScope
              const disabled = kind === 'project' && projectId === null
              return (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={disabled}
                  title={disabled ? t('flow.scopeNoProject') : undefined}
                  className="seg-tab"
                  onClick={() => { setSelectedStageId(null); setScopeKind(activeSession, kind) }}
                >
                  {on && <SegTabPill />}
                  <span className="relative">{t(kind === 'project' ? 'flow.scopeProject' : 'flow.scopeSession')}</span>
                </button>
              )
            })}
          </div>
        )}
        {scope && (
          <div className="flow-summary" aria-live="polite">
            <div className="flow-summary-title">
              {scope.kind === 'project' ? <Folder size={15} aria-hidden="true" /> : <MessageSquare size={15} aria-hidden="true" />}
              <h1>{scopeTitle || t('flow.title')}</h1>
              {flow.data?.scope.root && <span className="flow-summary-root" title={flow.data.scope.root}><GitBranch size={11} aria-hidden="true" />{projectDisplayName(flow.data.scope.root)}</span>}
            </div>
            <div className="flow-summary-progress" role="group" aria-label={t('flow.overallProgress')}>
              <div className="flow-summary-progress-track" aria-hidden="true">
                <div className="flow-summary-progress-fill" data-known={overall !== null || undefined} style={{ width: `${overall ?? 0}%` }} />
              </div>
              <span className="flow-summary-progress-value" data-testid="flow-overall">
                {overall === null ? t('flow.progressUnknown') : t('flow.progressDone', { n: overall })}
              </span>
            </div>
            {summary && (
              <dl className="flow-summary-facts">
                <div><dt>{t('flow.facts.stages')}</dt><dd>{summary.stages_done}/{summary.stages_total}</dd></div>
                <div><dt>{t('flow.facts.turns')}</dt><dd>{summary.turns_total}{summary.turns_failed > 0 ? ` · ${t('flow.facts.failed', { n: summary.turns_failed })}` : ''}</dd></div>
                <div><dt>{t('flow.facts.files')}</dt><dd>{summary.files_changed}</dd></div>
                <div><dt>{t('flow.facts.tasks')}</dt><dd>{summary.tasks && summary.tasks.total > 0 ? `${summary.tasks.done}/${summary.tasks.total}` : t('flow.facts.tasksNone')}</dd></div>
              </dl>
            )}
          </div>
        )}
        {scope && flow.stale && (
          <div className="flow-notice is-stale" role="status" data-testid="flow-stale">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>{t('flow.stale', { when: clockLabel(flow.updatedAt, lang), reason: flow.error ?? '' })}</span>
            <div className="flow-notice-actions">
              <button type="button" className="flow-stage-action" onClick={() => void flow.refresh()} disabled={flow.loading}>
                {t('flow.retry')}
              </button>
            </div>
          </div>
        )}
        {restorePrompt && (
          <div className="flow-notice" role="alert" data-testid="flow-restore">
            <Archive size={14} aria-hidden="true" />
            <span>
              {t(restorePrompt.state === 'archived' ? 'flow.restore.archived' : 'flow.restore.closed', {
                title: restorePrompt.title,
              })}
            </span>
            <div className="flow-notice-actions">
              <button type="button" className="flow-stage-action" onClick={() => void confirmRestore()} disabled={navigating}>
                {t('flow.restore.confirm')}
              </button>
              <button type="button" className="flow-stage-action" onClick={() => setRestorePrompt(null)} disabled={navigating}>
                {t('flow.restore.cancel')}
              </button>
            </div>
          </div>
        )}
        {navError && (
          <div className="flow-notice is-error" role="alert" data-testid="flow-nav-error">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>{t('flow.navError', { reason: navError })}</span>
          </div>
        )}
      </header>
      <div className={cn('flow-body', selected && 'has-detail')}>
        {/* En el panel lateral, el detalle de una etapa ocupa el sitio de la lista. */}
        <div className="flow-canvas" hidden={embedded && selected !== null} role="list" aria-label={t('flow.stages')} aria-busy={flow.loading || undefined}>
          {support === 'checking' && (
            <div className="flow-empty" role="status" data-testid="flow-checking">
              <RefreshCw size={22} className="motion-safe:animate-spin" aria-hidden="true" />
              <p>{t('flow.checking')}</p>
            </div>
          )}
          {support === 'unsupported' && (
            <div className="flow-empty" data-testid="flow-unsupported">
              <Workflow size={28} aria-hidden="true" />
              <p>{t('flow.unsupported')}</p>
            </div>
          )}
          {support === 'supported' && !scope && (
            <div className="flow-empty">
              <Workflow size={28} aria-hidden="true" />
              <p>{t('flow.emptyScope')}</p>
            </div>
          )}
          {/* El error sustituye a los datos solo cuando no hay datos. Con datos
              en pantalla el aviso es el de desactualizado, arriba. */}
          {scope && flow.error && !flow.data && (
            <div role="alert" className="flow-empty is-error">
              <p>{flow.error}</p>
              <button type="button" className="flow-stage-action" onClick={() => void flow.refresh()}>{t('flow.retry')}</button>
            </div>
          )}
          {scope && flow.data && stages.length === 0 && (
            <div className="flow-empty" data-testid="flow-empty">
              <Workflow size={28} aria-hidden="true" />
              <p>{scope.kind === 'project' ? t('flow.emptyProject') : t('flow.emptySession')}</p>
            </div>
          )}
          {scope && !flow.error && !flow.data && flow.loading && (
            <div className="flow-empty" role="status">
              <RefreshCw size={22} className="motion-safe:animate-spin" aria-hidden="true" />
              <p>{t('flow.loading')}</p>
            </div>
          )}
          {groupByCycle(stages).map((group, groupIndex) => (
            <Fragment key={group.cycle}>
              {groupIndex > 0 && (
                <motion.div
                  initial={reduced ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="flow-cycle-break"
                  role="separator"
                  aria-label={t('flow.cycle', { n: group.cycle })}
                >
                  <span>{t('flow.cycle', { n: group.cycle })}</span>
                </motion.div>
              )}
              {group.stages.map((stage, index) => {
                const order = group.offset + index
                return (
                  <Fragment key={stage.id}>
                    {index > 0 && (
                      // La línea entre etapas dice cómo quedó la anterior: hecha, en
                      // curso (con una luz que viaja) o detenida.
                      <div className="flow-connector" aria-hidden="true" data-from={group.stages[index - 1].status} data-to={stage.status}>
                        <span className="flow-link" />
                      </div>
                    )}
                    <div role="listitem" className="flow-stage-slot">
                      <FlowStageCard
                        stage={stage}
                        order={order}
                        selected={stage.id === selectedStageId}
                        models={catalog.models}
                        providers={catalog.providers}
                        onOpen={(item) => setSelectedStageId((current) => (current === item.id ? null : item.id))}
                        onGoToTurn={goToStage}
                        onBoard={boardSessionIds.has(stage.anchor.session_id)}
                      />
                    </div>
                  </Fragment>
                )
              })}
            </Fragment>
          ))}
        </div>
        {selected && (
          <FlowStageDetail
            stage={selected}
            models={catalog.models}
            onClose={() => setSelectedStageId(null)}
            onGoToTurn={goToStage}
            onOpenSession={openSession}
            // La acción principal de la etapa es la del anchor; cada fila de
            // sesión responde por la suya. Una etapa con varias sesiones
            // mostraba el icono y el destino de la primera para todas.
            onBoard={boardSessionIds.has(selected.anchor.session_id)}
            isOnBoard={isOnBoard}
          />
        )}
      </div>
    </div>
  )
}
