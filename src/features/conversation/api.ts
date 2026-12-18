import { platform } from '../../platform'
import type { VoiceCall, VoiceFragment, VoiceLayer, VoiceSettings } from '../../types/protocol.generated'

/**
 * Una voz integrada por nombre, una diseñada por el usuario (`{ id: "voice_…" }`)
 * o una de su biblioteca en la capa (`{ id, name }`; "" deja la de la capa).
 */
export type VoiceChoice = string | { id: string; name?: string }

export interface VoiceConnection {
  id: string
  name: string
}

export interface VoiceUsage {
  spent_today_usd: number
  daily_cap_usd: number | null
}

export interface VoiceDesigned {
  id: string
  name: string
}

export interface VoiceTarget {
  session_id: string
  presence: boolean
}

export interface VoiceSignaling {
  call: VoiceCall
  sdp: string | null
  /** Capa con su propio WebSocket: la URL firmada (sirve para esta llamada) y el primer mensaje. */
  url?: string | null
  initiation?: Record<string, unknown> | null
}

/** Una voz de la biblioteca del usuario en la capa (ElevenLabs). */
export interface AccountVoice {
  id: string
  name: string
  category: string
  labels: Record<string, string>
  has_preview: boolean
}

/** Un modelo de voz de la cuenta (ElevenLabs), para las notas de voz. */
export interface AccountModel {
  id: string
  name: string
}

/** Lo que pueden usar sus notas de voz (`voice_notes_v1`). */
export interface VoiceNotesCatalog {
  sources: Array<'conversation' | 'openai' | 'elevenlabs'>
  openai_voices: string[]
  openai_default_voice: string
  elevenlabs_default_model: string
}

/** De dónde salen sus notas de voz (ajuste `notes` de la conversación). */
export type VoiceNotes = {
  source: 'conversation' | 'openai' | 'elevenlabs'
  provider_id: string | null
  voice: VoiceChoice | null
  model: string | null
}

export interface VoiceTranscriptPage {
  items: VoiceFragment[]
  next_cursor: number | null
}

export type VoiceControl = 'heartbeat' | 'mute' | 'unmute' | 'language' | 'speech_ended' | 'cancel_work'

/** El Engine de otro entorno (Presencia en el servidor); sin él, el de siempre. */
const on = (engine?: string) => (engine ? { engine } : undefined)

/** La conversación por voz (`voice_conversation_v1`, idea-conversacion.md). */
export const voiceApi = {
  catalog: (engine?: string) => platform().command<{ layers: VoiceLayer[]; notes?: VoiceNotesCatalog }>('voice_catalog_get', undefined, on(engine)),
  settings: (engine?: string) => platform().command<VoiceSettings>('voice_settings_get', undefined, on(engine)),
  update: (settings: Partial<Omit<VoiceSettings, 'voice'>> & { voice?: VoiceChoice }) =>
    platform().command<VoiceSettings>('voice_settings_update', { settings }),
  usage: () => platform().command<VoiceUsage>('voice_usage_get'),
  design: (name: string, description: string) =>
    platform().command<VoiceDesigned>('voice_voice_design', { name, description }),
  /** Una descripción de voz escrita desde el Soul, para editarla antes de diseñar. */
  suggest: (language: string, sessionId?: string) =>
    platform().command<{ description: string }>('voice_voice_suggest', { language, ...(sessionId ? { session_id: sessionId } : {}) }),
  setKey: (layer: string, apiKey: string) => platform().command<{ layer: string; has_key: boolean }>('voice_key_set', { layer, api_key: apiKey }),
  clearKey: (layer: string) => platform().command<{ layer: string; has_key: boolean }>('voice_key_clear', { layer }),
  voices: (layer: string) => platform().command<{ voices: AccountVoice[]; models?: AccountModel[] }>('voice_voices_list', { layer }),
  /** Una nota corta con la voz de las notas tal como está, para oírla antes de usarla. */
  notesTest: (language: string) =>
    platform().command<{ mime: string; data: string; voice: string; note?: string }>('voice_notes_test', { language }),
  preview: (layer: string, voiceId: string) =>
    platform().command<{ mime: string; data: string }>('voice_voices_preview', { layer, voice_id: voiceId }),
  relay: (callId: string, requestId: string, events: Record<string, unknown>[], engine?: string) =>
    platform().command<{ taken: number }>('voice_call_relay', { call_id: callId, request_id: requestId, events }, on(engine)),
  target: (focusedSessionId?: string) =>
    platform().command<VoiceTarget>('voice_target_resolve', focusedSessionId ? { focused_session_id: focusedSessionId } : {}),
  start: (args: { request_id: string; session_id: string; sdp?: string; language?: string }, engine?: string) =>
    platform().command<VoiceCall>('voice_call_start', args, on(engine)),
  get: (callId: string, engine?: string) => platform().command<VoiceCall>('voice_call_get', { call_id: callId }, on(engine)),
  signaling: (callId: string, requestId: string, engine?: string) =>
    platform().command<VoiceSignaling>('voice_call_signaling_get', { call_id: callId, request_id: requestId }, on(engine)),
  ready: (callId: string, requestId: string, engine?: string) =>
    platform().command<VoiceCall>('voice_call_client_ready', { call_id: callId, request_id: requestId }, on(engine)),
  control: (callId: string, requestId: string, action: VoiceControl, language?: 'es' | 'en', engine?: string) =>
    platform().command<VoiceCall>('voice_call_control', { call_id: callId, request_id: requestId, action, ...(language ? { language } : {}) }, on(engine)),
  hangUp: (callId: string, requestId: string, engine?: string) =>
    platform().command<VoiceCall>('voice_call_hang_up', { call_id: callId, request_id: requestId }, on(engine)),
  transcript: (sessionId: string, cursor = 0, limit = 200) =>
    platform().command<VoiceTranscriptPage>('voice_transcript_list', { session_id: sessionId, cursor, limit }),
}

/** El nombre que se muestra de una voz: la integrada tal cual, la diseñada por su id corto. */
export function voiceKey(voice: VoiceSettings['voice'] | VoiceChoice): string {
  return typeof voice === 'string' ? voice : String((voice as { id?: unknown }).id ?? '')
}

export const ENDED_STATES: ReadonlySet<VoiceCall['state']> = new Set(['closed', 'error', 'interrupted'])
