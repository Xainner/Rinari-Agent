import { useEffect, useState, useSyncExternalStore } from 'react'
import { Copy, Mic, MicOff, PhoneOff, Settings2, Square, X } from 'lucide-react'
import { toast } from 'sonner'
import { useI18n, type I18nKey } from '../../i18n'
import { usePresenceStore } from '../../stores/presence'
import { useUIStore } from '../../stores/ui'
import { useOptionalRuntimeStore } from '../engine/EngineContext'
import { copyErrorText } from '../library/library'
import { copyProviderKey } from '../environments/providerKey'
import { useConversationAvailability, watchRemoteVoice } from './availability'
import { callController, liveCaption, useCallStore } from './call'

/**
 * La llamada en curso, en cualquier vista: con quién, si escucha, habla o
 * trabaja, el subtítulo de lo último que se dijo, silenciar, detener el
 * trabajo, colgar y lo que va costando. En Presencia el subtítulo también
 * vive bajo su orbe.
 */
export default function CallBar({ labelFor }: { labelFor?: (sessionId: string) => string }) {
  const { t } = useI18n()
  const goSettings = useUIStore((s) => s.goSettings)
  const presenceId = usePresenceStore((s) => s.sessionId)
  const phase = useCallStore((s) => s.phase)
  const sessionId = useCallStore((s) => s.sessionId)
  const muted = useCallStore((s) => s.muted)
  const speaking = useCallStore((s) => s.speaking)
  const hearing = useCallStore((s) => s.hearing)
  const cost = useCallStore((s) => s.costUsd)
  const error = useCallStore((s) => s.error)
  const fragments = useCallStore((s) => s.fragments)
  const busy = useBusy(sessionId)
  const [copying, setCopying] = useState(false)

  // Al abrir la app: si se puede llamar (para el orbe y los botones de llamada),
  // también donde vive una conversación de otro entorno cuando se conecta.
  useEffect(() => {
    void useConversationAvailability.getState().refresh()
    return watchRemoteVoice()
  }, [])

  if (phase === 'idle') return null
  if (phase === 'error') {
    const text = error?.text || t(error?.key ?? 'conversation.error.connection', { where: error?.where ?? '' })
    const copy = error?.copy
    const copyAndCall = async () => {
      if (!copy || !sessionId) return
      setCopying(true)
      try {
        await copyProviderKey(copy)
        toast.success(t('conversation.call.keyCopied', { where: copy.where }))
        callController.dismiss()
        void callController.start(sessionId, { presence: sessionId === presenceId })
      } catch (failure) {
        toast.error(copyErrorText(t, failure))
      } finally {
        setCopying(false)
      }
    }
    return (
      <div className="call-bar" data-state="error" role="alert" data-testid="call-bar">
        <p className="call-bar-error">{text}</p>
        {copy ? (
          <button type="button" className="btn btn-primary btn-sm" disabled={copying} onClick={() => void copyAndCall()} data-testid="call-copy-key">
            <Copy size={13} aria-hidden="true" /> {t('conversation.call.copyKey')}
          </button>
        ) : (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { callController.dismiss(); goSettings('conversation') }}>
            <Settings2 size={13} aria-hidden="true" /> {t('conversation.call.settings')}
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={t('conversation.call.dismiss')} onClick={() => callController.dismiss()}>
          <X size={13} aria-hidden="true" />
        </button>
      </div>
    )
  }

  const presence = sessionId !== null && sessionId === presenceId
  const who = presence ? t('conversation.call.presence') : sessionId ? labelFor?.(sessionId) ?? t('conversation.call.chat') : ''
  const state: I18nKey = phase === 'connecting'
    ? 'conversation.call.connecting'
    : speaking
      ? 'conversation.call.speaking'
      : busy
        ? 'conversation.call.working'
        : muted
          ? 'conversation.call.muted'
          : hearing
            ? 'conversation.call.hearing'
            : 'conversation.call.listening'
  const caption = liveCaption(fragments)

  return (
    <div className="call-bar" data-state={phase} data-speaking={speaking ? '' : undefined} data-testid="call-bar" role="region" aria-label={t('conversation.call.region')}>
      <span className="call-bar-pulse" aria-hidden="true" />
      <div className="call-bar-main">
        <p className="call-bar-title">
          <span className="call-bar-who">{who}</span>
          <span className="call-bar-state" role="status">{t(state)}</span>
          {cost > 0 && <span className="call-bar-cost" data-testid="call-cost">US${cost.toFixed(2)}</span>}
        </p>
        {caption && (
          <p className="call-bar-caption" data-speaker={caption.speaker} aria-live="polite" data-testid="call-caption">
            <span className="call-bar-speaker">{caption.speaker === 'user' ? t('conversation.call.you') : presence ? t('conversation.call.presence') : t('conversation.call.voice')}</span>
            {caption.text}
          </p>
        )}
      </div>
      <div className="call-bar-actions">
        {busy && (
          <button type="button" className="btn btn-ghost btn-sm btn-icon" title={t('conversation.call.stopWork')} aria-label={t('conversation.call.stopWork')} onClick={() => void callController.cancelWork()}>
            <Square size={12} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-icon"
          disabled={phase !== 'active'}
          aria-pressed={muted}
          title={t(muted ? 'conversation.call.unmute' : 'conversation.call.mute')}
          aria-label={t(muted ? 'conversation.call.unmute' : 'conversation.call.mute')}
          onClick={() => void callController.toggleMute()}
          data-testid="call-mute"
        >
          {muted ? <MicOff size={14} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
        </button>
        <button type="button" className="btn btn-sm call-bar-hangup" onClick={() => void callController.hangUp()} data-testid="call-hang-up">
          <PhoneOff size={14} aria-hidden="true" /> {t('conversation.call.hangUpShort')}
        </button>
      </div>
    </div>
  )
}

/** El chat de la llamada tiene un turno en curso (lo que la voz le pidió u otro). */
function useBusy(sessionId: string | null): boolean {
  const runtime = useOptionalRuntimeStore()
  const busySessions = useSyncExternalStore(
    (listener) => (runtime ? runtime.subscribe(listener) : () => {}),
    () => (runtime ? runtime.getState().busySessions : EMPTY),
  )
  return sessionId !== null && busySessions.has(sessionId)
}

const EMPTY: ReadonlySet<string> = new Set()
