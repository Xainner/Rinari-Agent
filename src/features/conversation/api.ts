import { platform } from '../../platform'
import type { VoiceCall, VoiceFragment, VoiceLayer, VoiceSettings } from '../../types/protocol.generated'

/** Una voz integrada por nombre, o una diseñada por el usuario (`{ id: "voice_…" }`). */
export type VoiceChoice = string | { id: string }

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
}

export interface VoiceTranscriptPage {
  items: VoiceFragment[]
  next_cursor: number | null
}

export type VoiceControl = 'heartbeat' | 'mute' | 'unmute' | 'language' | 'speech_ended' | 'cancel_work'

/** La conversación por voz (`voice_conversation_v1`, idea-conversacion.md). */
export const voiceApi = {
  catalog: () => platform().command<{ layers: VoiceLayer[] }>('voice_catalog_get'),
  settings: () => platform().command<VoiceSettings>('voice_settings_get'),
  update: (settings: Partial<Omit<VoiceSettings, 'voice'>> & { voice?: VoiceChoice }) =>
    platform().command<VoiceSettings>('voice_settings_update', { settings }),
  usage: () => platform().command<VoiceUsage>('voice_usage_get'),
  design: (name: string, description: string) =>
    platform().command<VoiceDesigned>('voice_voice_design', { name, description }),
  target: (focusedSessionId?: string) =>
    platform().command<VoiceTarget>('voice_target_resolve', focusedSessionId ? { focused_session_id: focusedSessionId } : {}),
  start: (args: { request_id: string; session_id: string; sdp: string; language?: string }) =>
    platform().command<VoiceCall>('voice_call_start', args),
  get: (callId: string) => platform().command<VoiceCall>('voice_call_get', { call_id: callId }),
  signaling: (callId: string, requestId: string) =>
    platform().command<VoiceSignaling>('voice_call_signaling_get', { call_id: callId, request_id: requestId }),
  ready: (callId: string, requestId: string) =>
    platform().command<VoiceCall>('voice_call_client_ready', { call_id: callId, request_id: requestId }),
  control: (callId: string, requestId: string, action: VoiceControl, language?: 'es' | 'en') =>
    platform().command<VoiceCall>('voice_call_control', { call_id: callId, request_id: requestId, action, ...(language ? { language } : {}) }),
  hangUp: (callId: string, requestId: string) =>
    platform().command<VoiceCall>('voice_call_hang_up', { call_id: callId, request_id: requestId }),
  transcript: (sessionId: string, cursor = 0, limit = 200) =>
    platform().command<VoiceTranscriptPage>('voice_transcript_list', { session_id: sessionId, cursor, limit }),
}

/** El nombre que se muestra de una voz: la integrada tal cual, la diseñada por su id corto. */
export function voiceKey(voice: VoiceSettings['voice'] | VoiceChoice): string {
  return typeof voice === 'string' ? voice : String((voice as { id?: unknown }).id ?? '')
}

export const ENDED_STATES: ReadonlySet<VoiceCall['state']> = new Set(['closed', 'error', 'interrupted'])
