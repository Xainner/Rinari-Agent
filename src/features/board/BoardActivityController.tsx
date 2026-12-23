import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useEngineData, useOptionalEngineCommands, useRuntimeStore } from '../engine/EngineContext'
import { findSession, sessionConnection } from '../engine/findSession'
import { queuedMessages, subscribeSessionQueue } from '../engine/sessionQueue'
import { onNotificationActivated, onNotificationReplied, sendSystemNotification } from '../../services/notifications'
import { useComposerStore } from '../../stores/composer'
import { useAgencyStore } from '../../stores/agency'
import {
  derivePaneStatus,
  samePaneFacts,
  samePaneStatus,
  selectLiveSessions,
  selectSessionApprovals,
  selectSessionTimelines,
  terminalOutcomeOf,
  turnsBySession,
  type PaneFacts,
  type PaneStatus,
  type TerminalOutcome,
} from '../engine/sessionSelectors'
import type { TurnTimeline } from '../activity/types'
import { isDraftPane, useBoardStore } from '../../stores/board'
import { useBoardAttentionStore, type TerminalSource } from '../../stores/boardAttention'
import { useBoardStatusStore } from '../../stores/boardStatus'
import { useEnvironments } from '../../stores/environments'
import { LOCAL_ENGINE, homeOfSession } from '../../platform/environments'
import { readMarksOf, useSessionReads } from '../../stores/sessionReads'
import { knownPendingQuestions, subscribePendingQuestions } from '../questions/usePendingQuestions'
import { useAttentionIndicators } from '../notifications/attentionIndicators'
import { openTarget } from '../notifications/openTarget'
import { useUIStore } from '../../stores/ui'
import { getWindowAttention } from '../../hooks/useWindowAttention'
import { hasResultBlock } from '../activity/resultBlock'
import { isDirectUse } from '../environments/directUse'
import { useWindowTitle } from '../../hooks/useWindowTitle'
import { projectDisplayName } from '../projects/workspaceModel'
import { useI18n } from '../../i18n'
import { openOnBoard } from './boardCommands'
import { useBoardNotifications, type ConversationTarget } from './useBoardNotifications'
import { usePanePreparation } from './panePreparation'
import { useCallback } from 'react'

const ACTIVE = new Set(['running', 'approval', 'cancelling'])

interface SessionWatch {
  /** Its turns the last time they were looked at: the same ones have nothing new. */
  turns: Record<string, TurnTimeline> | undefined
  /** Último estado conocido por turno para detectar transiciones. */
  statuses: Map<string, string>
  /** Terminales vistos en vivo antes de inicializar (no se degradan a baseline). */
  liveBeforeInit: Set<string>
}

/**
 * Controlador sin UI, montado **una vez** bajo el contexto del Engine. Sigue a
 * las sesiones del board y a las de Normal que tiene el runtime mientras el
 * shell viva (Normal, Boards o Ajustes) y traduce el runtime a recibos de
 * lectura (el número de la barra de tareas los usa):
 *
 * - primera observación con historial cargado → los terminales existentes son
 *   baseline (no "resultados nuevos");
 * - un turno activo se rastrea; si termina (en vivo o tras reconectar) queda
 *   unread salvo cancelación voluntaria;
 * - la distinción live/history/snapshot sale de la transición observada, no
 *   de un enum: un turno que aparece ya terminado no es un suceso nuevo.
 *
 * No abre otro stream del Engine ni decide avisos: solo recibos.
 */
export default function BoardActivityController() {
  const data = useEngineData()
  const store = useRuntimeStore()
  const watches = useRef(new Map<string, SessionWatch>())
  const phases = useRef(data.historyPhases)
  phases.current = data.historyPhases
  const panes = useBoardStore((state) => state.panes)
  // Los borradores no tienen sesión ni actividad que observar.
  const members = useMemo(() => panes.filter((pane) => !isDraftPane(pane)), [panes])
  const memberIds = members.map((pane) => pane.sessionId).join('|')

  // Reinicio del Engine de este equipo: las transiciones anteriores de lo suyo
  // ya no son comparables. Lo de un servidor sigue donde iba.
  useEffect(() => {
    for (const id of [...watches.current.keys()]) if (homeOfSession(id) === LOCAL_ENGINE) watches.current.delete(id)
  }, [data.engineGeneration])

  useEffect(() => {
    const members = memberIds ? memberIds.split('|') : []
    // También los chats de Normal: un resultado que llega mientras miras otro
    // chat queda pendiente igual que en un panel. Sin historial cargado no se
    // inicializa (no hay baseline), así que el pasado nunca cuenta como nuevo.
    const syncWatches = (known: Iterable<string>) => {
      const ids = new Set(members)
      for (const id of known) ids.add(id)
      for (const id of [...watches.current.keys()]) if (!ids.has(id)) watches.current.delete(id)
      for (const id of ids) if (!watches.current.has(id)) watches.current.set(id, { turns: undefined, statuses: new Map(), liveBeforeInit: new Set() })
    }

    const attention = useBoardAttentionStore.getState()

    const observe = (turn: TurnTimeline, watch: SessionWatch, previousStatus: string | undefined) => {
      const outcome = terminalOutcomeOf(turn)
      const wasActive = previousStatus !== undefined && ACTIVE.has(previousStatus)
      const session = useBoardAttentionStore.getState().sessions[turn.sessionId]
      if (!outcome) {
        if (ACTIVE.has(turn.status) && session?.initialized) attention.trackActiveTurn(turn.sessionId, turn.turnId)
        return
      }
      if (!session?.initialized) {
        // Antes del baseline: recordar los que terminaron delante de nosotros.
        if (wasActive) watch.liveBeforeInit.add(turn.turnId)
        if (!wasActive || phases.current?.[turn.sessionId] === 'loading') return
        // Una conversación cuyo historial no se carga (una hija, una tarea
        // programada) también se sigue: lo que se vio empezar y terminar en
        // vivo es nuevo; lo demás que ya conocemos, baseline (#103).
        const known = Object.values(selectSessionTimelines(store.getState(), turn.sessionId)).flatMap((other) => {
          const done = other.turnId !== turn.turnId ? terminalOutcomeOf(other) : null
          return done ? [{ turnId: other.turnId, outcome: done as TerminalOutcome, completedAt: other.completedAt, seq: other.terminalSeq }] : []
        })
        watch.liveBeforeInit.delete(turn.turnId)
        attention.initializeSessionAttention(turn.sessionId, known, { liveTerminalTurnIds: [...watch.liveBeforeInit] })
        watch.liveBeforeInit.clear()
      }
      const source: TerminalSource = wasActive ? 'live' : previousStatus === undefined ? 'history' : 'snapshot'
      attention.observeTerminal(turn.sessionId, turn.turnId, outcome, source, turn.completedAt, {
        // Sin resultado que leer, o una vuelta de uso directo (`isDirectUse`):
        // queda vista, sin aviso ni «sin leer».
        quiet: !hasResultBlock(turn) || isDirectUse(turn.origin),
        away: !getWindowAttention().attended,
        seq: turn.terminalSeq,
      })
    }

    const scan = () => {
      const groups = turnsBySession(store.getState().timelines)
      syncWatches(groups.keys())
      const historyInfo = data.historyInfo
      for (const [sessionId, watch] of watches.current) {
        const group = groups.get(sessionId)
        const session = useBoardAttentionStore.getState().sessions[sessionId]
        const needsBaseline = !session?.initialized && Boolean(historyInfo[sessionId])
        if (watch.turns === group && !needsBaseline) continue
        watch.turns = group
        const turns = Object.values(group ?? {})
        if (needsBaseline) {
          // Historial cargado: los terminales conocidos son baseline.
          const terminals = turns.flatMap((turn) => {
            const outcome = terminalOutcomeOf(turn)
            return outcome ? [{ turnId: turn.turnId, outcome: outcome as TerminalOutcome, completedAt: turn.completedAt, seq: turn.terminalSeq }] : []
          })
          attention.initializeSessionAttention(sessionId, terminals, { liveTerminalTurnIds: [...watch.liveBeforeInit] })
          watch.liveBeforeInit.clear()
          for (const turn of turns) if (ACTIVE.has(turn.status)) attention.trackActiveTurn(sessionId, turn.turnId)
        }
        for (const turn of turns) {
          const previous = watch.statuses.get(turn.turnId)
          if (previous === turn.status) continue
          observe(turn, watch, previous)
          watch.statuses.set(turn.turnId, turn.status)
        }
      }
    }

    scan()
    return store.subscribe(scan)
  }, [store, memberIds, data.historyInfo, data.engineGeneration])

  // -- recibos huérfanos (#84): una conversación borrada o archivada no deja
  // un «sin leer» que nadie puede limpiar. Lo que la lista no trae se pregunta
  // donde vive; si quien puede saberlo no contesta (un servidor sin conexión),
  // no se borra nada y se vuelve a preguntar cuando cambian los entornos.
  const { t, lang } = useI18n()
  const places = useEnvironments((state) => state.environments.map((item) => `${item.engine}:${item.state}`).join('|'))
  /** Con qué entornos se preguntó por cada una; `null` si ya se sabe que existe. */
  const asked = useRef(new Map<string, string | null>())
  useEffect(() => {
    if (!data.ready || !data.sessionsLoaded || data.sessionsError) return
    const { sessions, forgetSession } = useBoardAttentionStore.getState()
    for (const id of Object.keys(sessions)) {
      const row = data.sessionsById[id]
      if (row) {
        if (row.state === 'archived') forgetSession(id)
        continue
      }
      const before = asked.current.get(id)
      if (before === null || before === places) continue
      asked.current.set(id, places)
      void findSession(id, t).then((found) => {
        if (found.status === 'unknown') return
        if (found.status === 'not_found' || found.session.state === 'archived') forgetSession(id)
        else asked.current.set(id, null)
      })
    }
  }, [data.ready, data.sessionsLoaded, data.sessionsError, data.sessionsById, places, t])

  // -- estado derivado central por panel (toolbar, barra superior, título) ----
  // With the same facts the open pane reads (`usePaneSession`), so they agree.
  const memberKey = members.map((pane) => `${pane.paneId}:${pane.sessionId}`).join('|')
  const known = useRef(data)
  known.current = data
  const publishStatus = useRef<() => void>(() => undefined)
  useEffect(() => {
    const panes = memberKey ? memberKey.split('|').map((item) => { const [paneId, sessionId] = item.split(':'); return { paneId, sessionId } }) : []
    const sessionIds = [...new Set(panes.map((pane) => pane.sessionId))]
    const last = new Map<string, PaneFacts>()
    const publish = () => {
      const runtime = store.getState()
      const attention = useBoardAttentionStore.getState().sessions
      const prepared = usePanePreparation.getState().bySession
      const { ready, sessionsById, historyPhases } = known.current
      const previous = useBoardStatusStore.getState().byPane
      const next: Record<string, PaneStatus> = {}
      let changed = Object.keys(previous).length !== panes.length
      for (const { paneId, sessionId } of panes) {
        const facts: PaneFacts = {
          sessionId,
          row: sessionsById[sessionId],
          timelines: selectSessionTimelines(runtime, sessionId),
          approvals: selectSessionApprovals(runtime, sessionId),
          questions: knownPendingQuestions(sessionId),
          receipts: attention[sessionId],
          marks: readMarksOf(sessionId),
          queued: queuedMessages(sessionId),
          connection: sessionConnection(sessionId, ready),
          prepared: prepared[sessionId],
          historyPhase: historyPhases?.[sessionId],
        }
        const before = previous[paneId] ?? null
        const status = before && samePaneFacts(last.get(paneId), facts) ? before : derivePaneStatus(facts)
        last.set(paneId, facts)
        if (samePaneStatus(before, status)) next[paneId] = before as PaneStatus
        else { next[paneId] = status; changed = true }
      }
      if (changed) useBoardStatusStore.getState().publish(next)
    }
    publishStatus.current = publish
    const unsubscribers = [
      store.subscribe(publish),
      useBoardAttentionStore.subscribe(publish),
      useSessionReads.subscribe(publish),
      useEnvironments.subscribe(publish),
      usePanePreparation.subscribe(publish),
      ...sessionIds.flatMap((sessionId) => [subscribePendingQuestions(sessionId, publish), subscribeSessionQueue(sessionId, publish)]),
    ]
    return () => {
      for (const stop of unsubscribers) stop()
    }
  }, [store, memberKey])
  useEffect(() => publishStatus.current(), [memberKey, data.ready, data.sessionsById, data.historyPhases])

  // -- avisos y título de ventana -------------------------------------------------
  // Avisos de todas las conversaciones (#33): nombre de cualquiera, preguntas
  // de las que tienen un turno vivo, y «Ir» abre la conversación en el turno.
  const titleFor = useCallback((sessionId: string): string | null => {
    const record = data.sessionsById[sessionId]
    // Las conversaciones de la Agency no están en la lista de Rinari: se nombran por su agente (y su equipo).
    if (!record) return useAgencyStore.getState().sessionLabels[sessionId] ?? null
    return record.title || (record.project_root ? projectDisplayName(record.project_root) : null) || t('sidebar.newChat')
  }, [data.sessionsById, t])
  const projectFor = useCallback((sessionId: string): string | null => {
    const root = data.sessionsById[sessionId]?.project_root
    return root ? projectDisplayName(root) : null
  }, [data.sessionsById])
  // Como clave estable: las que tienen un turno vivo (preguntas que vigilar).
  const activeKey = useSyncExternalStore(store.subscribe, () => selectLiveSessions(store.getState()).join('|'))
  const watchedSessionIds = useMemo(
    () => [...new Set([...members.map((pane) => pane.sessionId), ...(data.activeSession ? [data.activeSession] : []), ...(activeKey ? activeKey.split('|') : [])])],
    [members, data.activeSession, activeKey],
  )
  const commands = useOptionalEngineCommands()
  const openConversation = useCallback((target: ConversationTarget) => {
    if (!commands) return
    const select = (sessionId: string) => void commands.selectSession(sessionId)
    openTarget({ kind: 'session', ...target }, {
      active: data.activeSession || null,
      listed: data.sessionsById,
      select,
      // In Boards the conversation gets (or has) its pane; Normal keeps its own.
      choose: (sessionId) => {
        if (useUIStore.getState().view === 'board') { openOnBoard(sessionId); return }
        select(sessionId)
        useUIStore.getState().goChat()
      },
      use: (engine) => { commands.openDraft(); useEnvironments.getState().setDraftEngine(engine) },
    })
  }, [commands, data.sessionsById, data.activeSession])
  useBoardNotifications({
    runtime: store,
    labelFor: titleFor,
    projectFor,
    activeSessionId: data.activeSession,
    // Electron no pide un permiso aparte: decide el soporte del sistema.
    systemPermission: 'granted',
    memberKey: watchedSessionIds.join('|'),
    watchedSessionIds,
    openConversation,
  })
  // Clic (o «Abrir» / «Revisar plan») en la notificación del sistema de un
  // turno: abre la conversación ahí. Las de tareas programadas no llevan
  // turno; las abre ScheduleNotifier. «Responder» manda el texto a esa
  // conversación sin abrir la ventana: un mensaje nuevo, o uno durante el
  // turno si Rinari está trabajando (#64, #54). Si no sale, el texto queda en
  // la caja de esa conversación y un aviso lo dice: la app no está delante.
  const openRef = useRef(openConversation)
  openRef.current = openConversation
  const commandsRef = useRef(commands)
  commandsRef.current = commands
  const wordsRef = useRef({ t, titleFor })
  wordsRef.current = { t, titleFor }
  useEffect(() => {
    const stops: Array<() => void> = []
    let disposed = false
    // Conversaciones con un «Responder» que no salió y cuyo aviso aún no se pulsó.
    const returned = new Set<string>()
    const keep = (unsubscribe: () => void) => { if (disposed) unsubscribe(); else stops.push(unsubscribe) }
    void onNotificationActivated(({ sessionId, turnId, requestId, proposalId, engine }) => {
      if (sessionId && (turnId || requestId)) openRef.current({ sessionId, turnId, requestId, engine })
      else if (sessionId && !proposalId && returned.delete(sessionId)) openRef.current({ sessionId, engine })
    }).then(keep).catch(() => undefined)
    void onNotificationReplied(({ target, text }) => {
      const engine = commandsRef.current
      // Cambiar una respuesta que Presencia propuso no es escribirle a ella:
      // lo atiende su notificador.
      if (!engine || !target.sessionId || target.proposalId || !text.trim()) return
      const sessionId = target.sessionId
      const delivered = engine.isBusy(sessionId) ? engine.steerTo(sessionId, text) : engine.sendTo(sessionId, text)
      void delivered.catch(() => false).then((sent) => {
        if (sent || disposed) return
        useComposerStore.getState().keepTextFor(sessionId, text.trim())
        returned.add(sessionId)
        const { t: say, titleFor: nameOf } = wordsRef.current
        const title = say('notify.replyKept.title')
        const body = say('notify.replyKept.body', { title: nameOf(sessionId) ?? say('sidebar.newChat') })
        void sendSystemNotification({ title, body, target: { sessionId } }).then((shown) => {
          // What they answered went nowhere: if the system does not say it, the app does.
          if (shown || disposed) return
          toast.warning(title, {
            description: body,
            duration: 30_000,
            action: { label: say('notify.open'), onClick: () => { returned.delete(sessionId); openRef.current({ sessionId }) } },
          })
        })
      })
    }).then(keep).catch(() => undefined)
    return () => { disposed = true; for (const stop of stops.splice(0)) stop() }
  }, [])
  // Una sola cuenta para el título, la barra de tareas y la bandeja.
  // Más las que el Engine dice que esperan una respuesta a una pregunta: así
  // cuentan como «te espera» aunque se preguntara antes de conectar (plan
  // «Entornos», sección 9).
  const waitingKey = Object.values(data.sessionsById)
    .filter((row) => (row.waiting?.questions ?? 0) > 0)
    .map((row) => row.id)
    .sort()
    .join('|')
  const liveSessionIds = useMemo(
    () => [...new Set([
      ...members.map((pane) => pane.sessionId),
      ...(data.activeSession ? [data.activeSession] : []),
      ...(waitingKey ? waitingKey.split('|') : []),
    ])],
    [members, data.activeSession, waitingKey],
  )
  // One whose Rinari does not say it (a server without profiles) belongs to no
  // profile: counted in one, it would wait in a list that does not have it.
  const profileFor = useCallback((sessionId: string) => data.sessionsById[sessionId]?.rinari_profile_id ?? null, [data.sessionsById])
  // What counts outside the window is what works and what waits: a word of an
  // answer moves neither, so nothing is counted again for it.
  const signals = useMemo(() => {
    const now = () => {
      const state = store.getState()
      const live = selectLiveSessions(state)
      return [state.approvals, live.join('|'), ...live.map(knownPendingQuestions)]
    }
    return {
      getState: store.getState,
      subscribe: (listener: () => void) => {
        let last = now()
        return store.subscribe(() => {
          const next = now()
          if (next.length === last.length && next.every((sign, index) => sign === last[index])) return
          last = next
          listener()
        })
      },
    }
  }, [store])
  const summary = useAttentionIndicators(signals, { ready: data.ready, lang, liveSessionIds, titleFor, profileFor })
  useWindowTitle(summary.count)

  return null
}
