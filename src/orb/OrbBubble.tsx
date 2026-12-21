import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react'
import { ArrowUp, AudioLines, ChevronDown, LoaderCircle, Maximize2, Mic, Paperclip, PhoneOff, Square, X } from 'lucide-react'

import { MAX_ORB_INLINE_BYTES, type OrbFile, type OrbState, type OrbTranscript, type OrbView } from '../../electron/shared/orb'
import { attachmentCategory, maxBytes } from '../components/composer/attachmentRules'
import { startRecording, type Recording } from '../features/dictation/recorder'
import { toBase64 } from '../features/dictation/wav'
import { RinariAvatar, type RinariState } from '../features/rinari/RinariAvatar'
import { useI18n, type I18nKey } from '../i18n'
import type { OrbBridge } from './bridge'
import { OrbSphere } from './OrbSphere'

/** La carita de Rinari con la expresión del estado real del orbe. */
const FACE: Record<OrbState, RinariState> = {
  idle: 'idle',
  thinking: 'thinking',
  working: 'working',
  hands: 'working',
  message: 'done',
  approval: 'waiting',
  error: 'error',
  paused: 'idle',
  listening: 'listening',
  speaking: 'streaming',
}

export const ORB_TONE: Partial<Record<OrbState, string>> = {
  working: 'accent',
  thinking: 'accent',
  hands: 'warning',
  approval: 'warning',
  error: 'danger',
  message: 'accent',
}

export const orbStateKey = (state: OrbState) => `orb.state.${state}` as I18nKey

type DictationPhase = 'idle' | 'recording' | 'transcribing'

/**
 * La burbuja (idea-orbe.md §3, boceto «La burbuja»): la carita de Rinari con
 * su estado, el último intercambio, la acción en curso con «Detener», la
 * aprobación que espera y la caja para escribir, con archivos y dictado.
 */
/** Lo que la burbuja mandó, por si la ventana principal no pudo enviarlo (`OrbView.returned`). */
export interface OrbSent {
  id: string
  text: string
  files: OrbFile[]
}

export function OrbBubble({ view, bridge, focusTick, onActivity, onSent, returned, onReturnedTaken }: {
  view: OrbView
  bridge: OrbBridge
  /** Cambia cuando el atajo global abre la burbuja: el foco va a la caja. */
  focusTick: number
  /** Algo pasó dentro: la burbuja no se recoge sola mientras se usa. */
  onActivity: (busy: boolean) => void
  /** Lo que acaba de mandar (`null`: no llegó a la ventana principal). */
  onSent: (sent: OrbSent | null) => void
  /** Un envío que no salió: vuelve a la caja. */
  returned: OrbSent | null
  onReturnedTaken: () => void
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState('')
  const [files, setFiles] = useState<OrbFile[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)
  const [sending, setSending] = useState(false)
  const [dictation, setDictation] = useState<DictationPhase>('idle')
  const recording = useRef<Recording | null>(null)
  const pendingTranscript = useRef<string | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  useEffect(() => {
    input.current?.focus()
  }, [focusTick])

  // Con algo escrito, adjunto o grabando, la burbuja no se recoge sola.
  useEffect(() => {
    onActivity(draft.trim() !== '' || files.length > 0 || dictation !== 'idle' || sending)
  }, [draft, files.length, dictation, sending, onActivity])

  useEffect(() => bridge.onTranscript((reply: OrbTranscript) => {
    if (reply.id !== pendingTranscript.current) return
    pendingTranscript.current = null
    setDictation('idle')
    if (reply.text) setDraft((current) => (current.trim() ? `${current.trimEnd()} ${reply.text}` : reply.text ?? ''))
    else setNotice(t('orb.dictationFailed'))
    input.current?.focus()
  }), [bridge, t])

  useEffect(() => () => recording.current?.cancel(), [])

  // No salió: lo escrito vuelve a la caja, debajo de lo que se escribió después.
  useEffect(() => {
    if (!returned) return
    onReturnedTaken()
    if (returned.text) setDraft((current) => (current.trim() ? `${current.trimEnd()}\n\n${returned.text}` : returned.text))
    if (returned.files.length > 0) setFiles((current) => [...returned.files, ...current])
  }, [returned, onReturnedTaken])

  const addFile = (file: File) => {
    // Las mismas reglas que el composer: tipos que Rinari lee y su tamaño.
    const category = attachmentCategory(file.name, file.type || undefined)
    if (!category) {
      setNotice(t('orb.unsupported', { name: file.name }))
      return
    }
    if (file.size > maxBytes(category)) {
      setNotice(t('orb.tooBig', { name: file.name }))
      return
    }
    const path = bridge.pathFor(file)
    if (path) {
      setFiles((current) => [...current, { name: file.name, path, mime: file.type || null, size: file.size, dataUrl: null }])
      return
    }
    // Sin ruta (una imagen pegada): viaja entera, con el límite del composer.
    if (file.size > MAX_ORB_INLINE_BYTES) {
      setNotice(t('orb.tooLarge', { name: file.name }))
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result !== 'string') return
      const dataUrl = reader.result
      setFiles((current) => [...current, { name: file.name || 'imagen.png', path: null, mime: file.type || null, size: file.size, dataUrl }])
    }
    reader.readAsDataURL(file)
  }

  const send = async () => {
    const text = draft.trim()
    if ((text === '' && files.length === 0) || sending) return
    setSending(true)
    setNotice(null)
    const id = `send-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    onSent({ id, text, files })
    try {
      await bridge.act({ kind: 'send', id, text, files })
      setDraft('')
      setFiles([])
    } catch {
      onSent(null)
      setNotice(t('orb.sendFailed'))
    } finally {
      setSending(false)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void send()
    }
  }

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    for (const file of Array.from(event.clipboardData.files)) addFile(file)
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDropping(false)
    for (const file of Array.from(event.dataTransfer.files)) addFile(file)
  }

  const toggleDictation = async () => {
    setNotice(null)
    if (dictation === 'recording' && recording.current) {
      const current = recording.current
      recording.current = null
      setDictation('transcribing')
      const wav = await current.stop()
      const id = `orb-${Date.now()}`
      pendingTranscript.current = id
      try {
        await bridge.act({ kind: 'transcribe', id, audio: toBase64(wav) })
      } catch {
        pendingTranscript.current = null
        setDictation('idle')
        setNotice(t('orb.dictationFailed'))
      }
      return
    }
    if (dictation !== 'idle') return
    try {
      recording.current = await startRecording()
      setDictation('recording')
    } catch {
      setNotice(t('orb.micDenied'))
    }
  }

  const state = view.state
  const tone = ORB_TONE[state]
  const shortcut = t('orb.shortcut')

  return (
    <div
      className="orb-bubble"
      data-testid="orb-bubble"
      data-drop={dropping ? '' : undefined}
      onDragOver={(event) => {
        event.preventDefault()
        setDropping(true)
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={onDrop}
    >
      <div className="orb-bubble-head">
        <RinariAvatar state={FACE[state]} size={36} />
        <div className="orb-bubble-name">
          <b>{t('rinari.name')}</b>
          <span>{t('presence.settings.title')}</span>
        </div>
        {state !== 'idle' && (
          <span className="r-chip" data-tone={tone} role="status" data-testid="orb-status">
            {t(orbStateKey(state))}
          </span>
        )}
        <button type="button" className="btn btn-sm btn-icon btn-ghost" title={t('orb.openApp')} aria-label={t('orb.openApp')} onClick={() => void bridge.act({ kind: 'open' })}>
          <Maximize2 size={14} aria-hidden="true" />
        </button>
        <button type="button" className="btn btn-sm btn-icon btn-ghost" title={t('orb.close')} aria-label={t('orb.close')} onClick={() => void bridge.collapse()}>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="orb-bubble-body">
        {view.ask && <div className="orb-ask" data-testid="orb-ask">{view.ask}</div>}
        {view.reply ? (
          <div className="orb-reply" data-testid="orb-reply">{view.reply}</div>
        ) : (
          !view.ask && <p className="orb-empty">{t('orb.empty')}</p>
        )}
        {view.busy && !view.approval && !view.question && (
          <div className="orb-action" data-testid="orb-action">
            <OrbSphere state={state === 'thinking' ? 'thinking' : 'working'} size="xs" />
            <span>{view.pill ?? t(orbStateKey(state === 'thinking' ? 'thinking' : 'working'))}</span>
            <button type="button" className="btn btn-sm" onClick={() => void bridge.act({ kind: 'stop' })} data-testid="orb-stop">
              <Square size={10} fill="currentColor" aria-hidden="true" />
              {t('orb.stop')}
            </button>
          </div>
        )}
        {view.pick && (
          <div className="orb-approval" data-testid="orb-pick" data-session-id={view.pick.session_id}>
            <div className="orb-approval-head">
              <span className="orb-approval-mark" aria-hidden="true">?</span>
              <div className="orb-approval-text">
                {view.pick.chat && <span className="orb-approval-chat">{t('orb.inChat', { chat: view.pick.chat })}</span>}
                <b>{view.pick.title}</b>
              </div>
            </div>
            <div className="orb-approval-actions orb-pick-options">
              {view.pick.options.length > 0
                ? view.pick.options.map((option) => (
                    <button key={option} type="button" className="btn btn-sm" data-testid="orb-pick-option" onClick={() => void bridge.act({ kind: 'answer', id: view.pick!.id, option })}>
                      {option}
                    </button>
                  ))
                : (
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => void bridge.act(view.pick!.chat ? { kind: 'open', sessionId: view.pick!.session_id } : { kind: 'open' })}>
                      {t('orb.question.answer')}
                    </button>
                  )}
            </div>
          </div>
        )}
        {view.question && !view.pick && (
          <div className="orb-approval" data-testid="orb-question">
            <div className="orb-approval-head">
              <span className="orb-approval-mark" aria-hidden="true">?</span>
              <div className="orb-approval-text">
                <b>{t('orb.pill.question')}</b>
                <span>{view.question}</span>
              </div>
            </div>
            <div className="orb-approval-actions">
              <button type="button" className="btn btn-sm btn-primary" onClick={() => void bridge.act({ kind: 'open' })}>
                {t('orb.question.answer')}
              </button>
            </div>
          </div>
        )}
        {view.approval && (
          <div className="orb-approval" data-testid="orb-approval">
            <div className="orb-approval-head">
              <span className="orb-approval-mark" aria-hidden="true">!</span>
              <div className="orb-approval-text">
                {view.approval.chat && <span className="orb-approval-chat">{t('orb.inChat', { chat: view.approval.chat })}</span>}
                <b>{view.approval.title}</b>
                {view.approval.target && <span>{view.approval.target}</span>}
              </div>
            </div>
            <div className="orb-approval-actions">
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => void bridge.act(view.approval!.session_id ? { kind: 'open', sessionId: view.approval!.session_id } : { kind: 'open' })}>
                {t('orb.approval.more')}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void bridge.act({ kind: 'approval', id: view.approval!.id, decision: 'deny' })} data-testid="orb-deny">
                {t('orb.approval.deny')}
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => void bridge.act({ kind: 'approval', id: view.approval!.id, decision: 'allow_once' })} data-testid="orb-allow">
                {t('orb.approval.allow')}
              </button>
            </div>
          </div>
        )}
      </div>

      {files.length > 0 && (
        <div className="orb-files">
          {files.map((file, index) => (
            <span className="orb-file" key={`${file.name}-${index}`}>
              <span title={file.path ?? file.name}>{file.name}</span>
              <button type="button" aria-label={t('orb.removeFile', { name: file.name })} onClick={() => setFiles((current) => current.filter((_, at) => at !== index))}>
                <X size={11} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}
      {(notice ?? view.notice) && <p className="orb-notice" role="alert">{notice ?? view.notice}</p>}

      <div className="orb-composer">
        <textarea
          ref={input}
          rows={1}
          value={draft}
          placeholder={t('orb.placeholder')}
          aria-label={t('orb.messageLabel')}
          data-testid="orb-input"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            for (const file of Array.from(event.target.files ?? [])) addFile(file)
            event.target.value = ''
          }}
        />
        <button type="button" className="btn btn-sm btn-icon btn-ghost" title={t('orb.attach')} aria-label={t('orb.attach')} onClick={() => picker.current?.click()}>
          <Paperclip size={14} aria-hidden="true" />
        </button>
        {view.dictation && (
          <button
            type="button"
            className="btn btn-sm btn-icon btn-ghost"
            title={t(dictation === 'recording' ? 'orb.dictateStop' : dictation === 'transcribing' ? 'orb.transcribing' : 'orb.dictate')}
            aria-label={t(dictation === 'recording' ? 'orb.dictateStop' : dictation === 'transcribing' ? 'orb.transcribing' : 'orb.dictate')}
            aria-pressed={dictation === 'recording'}
            disabled={dictation === 'transcribing'}
            onClick={() => void toggleDictation()}
            data-testid="orb-dictate"
          >
            {dictation === 'transcribing' ? <LoaderCircle size={14} className="motion-safe:animate-spin" aria-hidden="true" /> : dictation === 'recording' ? <Square size={12} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
          </button>
        )}
        {view.call && view.call !== 'off' && (
          <button
            type="button"
            className="btn btn-sm btn-icon btn-ghost"
            data-live={view.call === 'live' ? '' : undefined}
            title={t(view.call === 'live' ? 'orb.hangUp' : 'orb.call')}
            aria-label={t(view.call === 'live' ? 'orb.hangUp' : 'orb.call')}
            aria-pressed={view.call === 'live'}
            onClick={() => void bridge.act({ kind: 'call' })}
            data-testid="orb-call"
          >
            {view.call === 'live' ? <PhoneOff size={14} aria-hidden="true" /> : <AudioLines size={14} aria-hidden="true" />}
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm btn-icon btn-primary"
          title={t('orb.send')}
          aria-label={t('orb.send')}
          disabled={sending || (draft.trim() === '' && files.length === 0)}
          onClick={() => void send()}
          data-testid="orb-send"
        >
          <ArrowUp size={15} aria-hidden="true" />
        </button>
      </div>
      <span className="orb-hint">{t('orb.hint', { shortcut })}</span>
    </div>
  )
}
