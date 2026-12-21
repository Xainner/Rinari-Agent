import { useEffect, useRef } from 'react'

import type { OrbAction, OrbFile, OrbView } from '../../../electron/shared/orb'
import { attachmentCategory, attachmentKind, newAttachmentId } from '../../components/composer/attachmentRules'
import { translate } from '../../i18n'
import { platform } from '../../platform'
import { desktopApi, type QuestionRequest } from '../../services/desktop'
import { engineApi, onEngineEvent } from '../../services/engine'
import { LOCAL_ENGINE } from '../../platform/environments'
import { unreadTurnIds, useBoardAttentionStore, type TerminalOutcome } from '../../stores/boardAttention'
import { usePresenceStore } from '../../stores/presence'
import { useUIStore } from '../../stores/ui'
import type { AttachmentRef } from '../../types'
import { transcribe } from '../dictation/transcribe'
import type { RuntimeStore } from '../engine/runtimeStore'
import { attentionText } from '../presence/autonomy'
import { buildOrbView, latestTimeline } from './orbView'
import { orbVoice } from '../conversation/orbVoice'
import { callController, useCallStore } from '../conversation/call'
import { useWakeStore } from '../conversation/wake'
import { useConversationAvailability } from '../conversation/availability'
import { useSessionPendingStore } from '../notifications/attentionIndicators'
import { getPendingQuestions } from '../questions/usePendingQuestions'

/** Lo que el puente necesita de la sesión del Engine (`useEngineSession`). */
export interface OrbSession {
  runtime: RuntimeStore
  sendTo(sessionId: string, text: string, attachments?: AttachmentRef[]): Promise<boolean>
  steerTo(sessionId: string, message: string, attachments?: AttachmentRef[]): Promise<boolean>
  cancelTurnFor(sessionId: string): Promise<void>
  resolveApproval(approvalId: string, decision: string): Promise<void>
  ensureHistoryLoaded(sessionId: string): Promise<void>
}

/** Lo que hace el orbe con los chats que esperan al dueño. */
export interface OrbChats {
  openChat?: (sessionId: string) => void
  titleOf?: (sessionId: string) => string
}

/** Las preguntas pendientes de los chats que esperan al dueño (no las de Presencia). */
export function waitingQuestions(presenceId: string | null): QuestionRequest[] {
  const out: QuestionRequest[] = []
  for (const [sessionId, pending] of Object.entries(useSessionPendingStore.getState().bySession)) {
    if (sessionId === presenceId || !pending.needsYou) continue
    out.push(...getPendingQuestions(sessionId))
  }
  return out
}

/** Publicar como mucho cada tanto: un turno manda muchos deltas por segundo. */
const PUBLISH_MS = 120
const NOTICE_MS = 8_000
const SPEECH_REFRESH_MS = 5 * 60_000

/** Un archivo de la burbuja como adjunto del composer (las mismas reglas, #57). */
export function attachmentFromOrb(file: OrbFile): AttachmentRef | null {
  const category = attachmentCategory(file.name, file.mime ?? undefined)
  if (!category) return null
  const base: AttachmentRef = {
    id: newAttachmentId(),
    path: file.path ?? file.name,
    name: file.name,
    mime_type: file.mime ?? undefined,
    size: file.size,
    source: 'native',
    kind: attachmentKind(category),
    status: 'ready',
  }
  if (file.path) return base
  return file.dataUrl ? { ...base, data_url: file.dataUrl, previewUrl: category === 'image' ? file.dataUrl : undefined } : null
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/** La pregunta pendiente del último turno de esa sesión (la de Presencia vive en su timeline). */
export function latestQuestion(runtime: RuntimeStore, sessionId: string): QuestionRequest | null {
  const timeline = latestTimeline(runtime.getState().timelines, sessionId)
  const item = timeline?.items.find((entry) => entry.type === 'question' && entry.request.status === 'pending')
  return item?.type === 'question' ? item.request : null
}

/** Cómo terminó el último turno de esa sesión que el dueño todavía no vio. */
export function latestUnread(sessionId: string): TerminalOutcome | null {
  const attention = useBoardAttentionStore.getState().sessions[sessionId]
  if (!attention) return null
  let latest: { outcome: TerminalOutcome; at: number } | null = null
  for (const receipt of Object.values(attention.turns)) {
    if (receipt.state !== 'unread') continue
    const at = receipt.completedAt ?? 0
    if (!latest || at >= latest.at) latest = { outcome: receipt.outcome, at }
  }
  return latest?.outcome ?? null
}

/**
 * El orbe de Presencia en el escritorio (idea-orbe.md §3), visto desde el
 * renderer principal: publica en qué anda ella y hace lo que el dueño pide en
 * la burbuja con la misma lógica que el chat (enviar, guiar el turno en
 * curso, detener, aprobar). Escucha los stores sin repintar la app.
 */
export function useOrbBridge(session: OrbSession, openPresence: () => void, chats: OrbChats = {}): void {
  const sessionRef = useRef(session)
  sessionRef.current = session
  const openRef = useRef(openPresence)
  openRef.current = openPresence
  const chatsRef = useRef(chats)
  chatsRef.current = chats
  const dictation = useRef<{ ready: boolean; language: string }>({ ready: false, language: '' })
  const notice = useRef<string | null>(null)
  /** El último envío de la burbuja que no salió: ella devuelve lo escrito a su caja. */
  const returned = useRef<string | null>(null)
  const schedule = useRef<() => void>(() => {})

  useEffect(() => {
    let last = ''
    let timer: ReturnType<typeof setTimeout> | null = null
    let disposed = false
    const system = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null

    const publish = () => {
      timer = null
      if (disposed) return
      const runtime = sessionRef.current.runtime.getState()
      const presence = usePresenceStore.getState()
      const ui = useUIStore.getState()
      const lang = ui.lang
      const view: OrbView = buildOrbView({
        presence: { enabled: presence.enabled, sessionId: presence.sessionId },
        timelines: runtime.timelines,
        threads: runtime.threads,
        busySessions: runtime.busySessions,
        approvals: runtime.approvals,
        unread: presence.sessionId ? latestUnread(presence.sessionId) : null,
        lang,
        calm: Boolean(ui.reduceMotion || system?.matches),
        dictation: dictation.current.ready,
        notice: notice.current,
        returned: returned.current,
        voice: orbVoice(88),
        wake: useWakeStore.getState().listening,
        questions: presence.enabled ? waitingQuestions(presence.sessionId) : [],
        titleOf: chatsRef.current.titleOf,
        t: (key, vars) => translate(lang, key, vars),
      })
      const text = JSON.stringify(view)
      if (text === last) return
      last = text
      void Promise.resolve().then(() => platform().orb.publish(view)).catch(() => {
        // Sin host (pruebas) o recargando: el próximo cambio lo vuelve a mandar.
        last = ''
      })
    }
    const queue = () => {
      if (!timer && !disposed) timer = setTimeout(publish, PUBLISH_MS)
    }
    schedule.current = queue

    const off = [
      sessionRef.current.runtime.subscribe(queue),
      usePresenceStore.subscribe(queue),
      useBoardAttentionStore.subscribe(queue),
      useUIStore.subscribe(queue),
      useCallStore.subscribe(queue),
      useConversationAvailability.subscribe(queue),
      useWakeStore.subscribe(queue),
      useSessionPendingStore.subscribe(queue),
    ]
    system?.addEventListener?.('change', queue)
    queue()
    return () => {
      disposed = true
      if (timer) clearTimeout(timer)
      off.forEach((unsubscribe) => unsubscribe())
      system?.removeEventListener?.('change', queue)
    }
  }, [session.runtime])

  // Con Presencia encendida: su historial cargado (para el último intercambio)
  // y si el dictado está listo para ofrecer el micrófono en la burbuja.
  const presenceId = usePresenceStore((state) => (state.enabled ? state.sessionId : null))
  useEffect(() => {
    if (!presenceId) return
    void sessionRef.current.ensureHistoryLoaded(presenceId).catch(() => undefined)
    let stopped = false
    const refresh = async () => {
      try {
        const status = await engineApi.speechStatus()
        if (!stopped) dictation.current = { ready: status.ready, language: status.language }
      } catch {
        if (!stopped) dictation.current = { ready: false, language: '' }
      }
      schedule.current()
    }
    void refresh()
    const timer = setInterval(() => void refresh(), SPEECH_REFRESH_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [presenceId])

  // Lo que Presencia no quiere que esperes (su autonomía): el orbe lo dice un rato.
  useEffect(() => {
    let off: (() => void) | null = null
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | null = null
    void Promise.resolve().then(() => onEngineEvent((event) => {
      if (event.event !== 'presence.attention') return
      const presence = usePresenceStore.getState()
      if (!presence.enabled || (event.engine ?? LOCAL_ENGINE) !== presence.engine) return
      const lang = useUIStore.getState().lang
      const told = attentionText(event.payload, (key, vars) => translate(lang, key, vars))
      if (!told) return
      notice.current = told.body ? `${told.title}: ${told.body}` : told.title
      schedule.current()
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        notice.current = null
        schedule.current()
      }, NOTICE_MS)
    })).then((unsubscribe) => {
      if (disposed) unsubscribe()
      else off = unsubscribe
    }).catch(() => undefined)
    return () => {
      disposed = true
      off?.()
      if (timer) clearTimeout(timer)
    }
  }, [])

  // Lo que el dueño hizo en el orbe.
  useEffect(() => {
    let off: (() => void) | null = null
    let disposed = false
    let noticeTimer: ReturnType<typeof setTimeout> | null = null
    const say = (key: Parameters<typeof translate>[1]) => {
      notice.current = translate(useUIStore.getState().lang, key)
      schedule.current()
      if (noticeTimer) clearTimeout(noticeTimer)
      noticeTimer = setTimeout(() => {
        notice.current = null
        schedule.current()
      }, NOTICE_MS)
    }

    // Lo que no salió vuelve a la burbuja, con su aviso.
    const giveBack = (id: string | undefined) => {
      if (id) returned.current = id
      say('orb.sendFailed')
    }

    const handle = async (action: OrbAction) => {
      const current = sessionRef.current
      const presence = usePresenceStore.getState()
      const sessionId = presence.enabled ? presence.sessionId : null
      if (action.kind === 'send' && returned.current) {
        returned.current = null
        schedule.current()
      }
      if (action.kind === 'open') {
        if (action.sessionId && action.sessionId !== sessionId && chatsRef.current.openChat) chatsRef.current.openChat(action.sessionId)
        else openRef.current()
        return
      }
      if (action.kind === 'answer') {
        // Solo una pregunta que esperaba de verdad, con una de sus opciones.
        const own = sessionId ? latestQuestion(current.runtime, sessionId) : null
        const request = [own, ...waitingQuestions(sessionId)].find((item) => item?.request_id === action.id && item.status === 'pending')
        const question = request?.questions.length === 1 ? request.questions[0] : null
        if (!request || !question || !(question.options ?? []).some((option) => option.label === action.option)) {
          say('orb.answerFailed')
          return
        }
        try {
          await desktopApi.answer(request, { [question.id]: action.option })
        } catch {
          say('orb.answerFailed')
        }
        return
      }
      if (!sessionId) {
        if (action.kind === 'send') giveBack(action.id)
        return
      }
      switch (action.kind) {
        case 'send': {
          const attachments = action.files.map(attachmentFromOrb)
          const usable = attachments.filter((item): item is AttachmentRef => item !== null)
          if (usable.length < attachments.length) say('orb.attachmentsSkipped')
          // Con un turno en curso, el mensaje lo guía (como el composer); si no, empieza uno.
          const busy = current.runtime.getState().busySessions.has(sessionId)
          const ok = busy
            ? await current.steerTo(sessionId, action.text, usable)
            : await current.sendTo(sessionId, action.text, usable)
          if (!ok) giveBack(action.id)
          return
        }
        case 'stop':
          await current.cancelTurnFor(sessionId)
          return
        case 'approval':
          await current.resolveApproval(action.id, action.decision)
          return
        case 'seen': {
          const attention = useBoardAttentionStore.getState()
          const unread = unreadTurnIds(attention.sessions[sessionId])
          if (unread.length > 0) attention.markSessionResultsSeen(sessionId, unread)
          return
        }
        case 'call': {
          // Llamar a Presencia desde la burbuja, o colgar si ya se habla con ella.
          const call = useCallStore.getState()
          const live = call.phase === 'connecting' || call.phase === 'active'
          if (live && call.sessionId === sessionId) await callController.hangUp()
          else if (!live) await callController.start(sessionId, { presence: true })
          return
        }
        case 'transcribe': {
          const language = dictation.current.language || useUIStore.getState().lang
          try {
            const text = (await transcribe(fromBase64(action.audio), language)).trim()
            await platform().orb.transcript({ id: action.id, text: text || null, error: text ? null : 'empty' })
          } catch (error) {
            const code = (error as { code?: unknown })?.code
            await platform().orb.transcript({ id: action.id, text: null, error: typeof code === 'string' ? code : 'failed' })
          }
          return
        }
      }
    }

    // Sin host de escritorio (pruebas, navegador) no hay orbe: no pasa nada.
    void Promise.resolve().then(() => platform().events.onOrbAction((action) => {
      void handle(action).catch((error) => console.warn('[rinari] acción del orbe:', error))
    })).then((unsubscribe) => {
      if (disposed) unsubscribe()
      else off = unsubscribe
    }).catch(() => undefined)
    return () => {
      disposed = true
      off?.()
      if (noticeTimer) clearTimeout(noticeTimer)
    }
  }, [])
}
