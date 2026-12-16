import { describe, expect, it } from 'vitest'
import { voiceSocketAllowed } from '../../../electron/shared/voiceHosts'
import { fromBase64, fromPcm16, pcmRate, toBase64, toPcm16 } from './layerSocket'

describe('El audio del WebSocket de la capa', () => {
  it('el micrófono va como PCM16 y vuelve igual', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 2, -2])
    const bytes = toPcm16(samples)
    expect(bytes.byteLength).toBe(14)
    const back = fromPcm16(fromBase64(toBase64(bytes)))
    expect(Array.from(back).map((value) => Math.round(value * 100) / 100)).toEqual([0, 0.5, -0.5, 1, -1, 1, -1])
  })

  it('base64 aguanta bloques grandes', () => {
    const big = new Uint8Array(200_000).map((_, index) => index % 251)
    expect(fromBase64(toBase64(big))).toEqual(big)
  })

  it('solo se reproduce PCM, y a su frecuencia', () => {
    expect(pcmRate('pcm_16000')).toBe(16000)
    expect(pcmRate('pcm_44100')).toBe(44100)
    expect(pcmRate('ulaw_8000')).toBeNull()
    expect(pcmRate(undefined)).toBeNull()
  })

  it('solo abre los hosts de ElevenLabs, por wss y sin credenciales en la URL', () => {
    expect(voiceSocketAllowed('wss://api.elevenlabs.io/v1/convai/conversation?conversation_signature=x')).toBe(true)
    expect(voiceSocketAllowed('wss://api.eu.residency.elevenlabs.io/v1/convai/conversation')).toBe(true)
    expect(voiceSocketAllowed('ws://api.elevenlabs.io/v1/convai/conversation')).toBe(false)
    expect(voiceSocketAllowed('wss://evil.example/v1/convai/conversation')).toBe(false)
    expect(voiceSocketAllowed('wss://api.elevenlabs.io.evil.example/')).toBe(false)
    expect(voiceSocketAllowed('wss://user:pass@api.elevenlabs.io/')).toBe(false)
    expect(voiceSocketAllowed('not a url')).toBe(false)
  })
})
