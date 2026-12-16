/**
 * Adónde puede abrir el renderer el WebSocket de una capa de voz que lleva su
 * propio audio (ElevenLabs Agents, idea-conversacion.md §5). Lo usan la CSP
 * (connect-src) y la llamada, que rechaza cualquier otra URL aunque el Engine
 * la firme. Son los hosts del servicio y los de residencia de datos.
 */
export const VOICE_SOCKET_ORIGINS = [
  'wss://api.elevenlabs.io',
  'wss://api.us.elevenlabs.io',
  'wss://api.eu.residency.elevenlabs.io',
  'wss://api.in.residency.elevenlabs.io',
  'wss://api.sg.residency.elevenlabs.io',
] as const

export function voiceSocketAllowed(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'wss:' && !parsed.username && !parsed.password && (VOICE_SOCKET_ORIGINS as readonly string[]).includes(`wss://${parsed.host}`)
  } catch {
    return false
  }
}
