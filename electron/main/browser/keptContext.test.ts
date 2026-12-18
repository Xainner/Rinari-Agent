import { describe, expect, it } from 'vitest'

import { adoptKept, directToShare, keptKind, keptToAdopt, type KeptContext } from './keptContext'

const PRESENCE = 'persist:rinari-presence'
const CHATS = 'persist:rinari-browser'

function registry(...contexts: Array<KeptContext & { keys?: string[] }>) {
  const byKey = new Map<string, KeptContext>()
  for (const context of contexts) for (const key of context.keys ?? [context.sessionId]) byKey.set(key, context)
  return (sessionId: string) => byKey.get(sessionId)
}

describe('el navegador que esta PC guarda para Presencia en un servidor y su uso directo', () => {
  it('su uso directo de aquí adopta el que le guarda este equipo, y su conversación del servidor lo sigue viendo', () => {
    // Las pestañas de sus bandejas, solo del host, con la llave de su conversación del servidor.
    const kept: KeptContext = { sessionId: 'ses_on_server', partition: PRESENCE, hostOnly: true }
    const find = registry(kept)
    const adopted = keptToAdopt('ses_on_server', find)
    expect(adopted).toBe(kept)
    adoptKept(kept, 'ses_direct')
    expect(kept).toEqual({ sessionId: 'ses_direct', partition: PRESENCE, hostOnly: false, keptFor: 'ses_on_server' })
    // Su panel en el servidor lo describe el Engine de aquí; el de la conversación de uso directo, como siempre.
    expect(keptKind(kept, 'ses_on_server')).toBe('direct')
    expect(keptKind(kept, 'ses_direct')).toBeNull()
  })

  it('nada que adoptar: una conversación que no es su uso directo, o sin navegador guardado', () => {
    const kept: KeptContext = { sessionId: 'ses_on_server', partition: PRESENCE, hostOnly: true }
    expect(keptToAdopt(null, registry(kept))).toBeUndefined()
    expect(keptToAdopt('ses_other', registry(kept))).toBeUndefined()
    // Ya adoptado por otra: no se adopta dos veces.
    const taken: KeptContext & { keys: string[] } = {
      sessionId: 'ses_direct',
      partition: PRESENCE,
      keptFor: 'ses_on_server',
      keys: ['ses_direct', 'ses_on_server'],
    }
    expect(keptToAdopt('ses_on_server', registry(taken))).toBeUndefined()
  })

  it('si su uso directo ya tiene navegador en su perfil, las bandejas van a ese', () => {
    const direct: KeptContext = { sessionId: 'ses_direct', partition: PRESENCE }
    expect(directToShare('ses_direct', PRESENCE, registry(direct))).toBe(direct)
    // En el perfil de los chats no: sus bandejas no se abren ahí.
    const inChats: KeptContext = { sessionId: 'ses_direct', partition: CHATS }
    expect(directToShare('ses_direct', PRESENCE, registry(inChats))).toBeUndefined()
    expect(directToShare(null, PRESENCE, registry(direct))).toBeUndefined()
  })

  it('el que solo guarda el host lo describe el host', () => {
    expect(keptKind({ sessionId: 'ses_on_server', partition: PRESENCE, hostOnly: true }, 'ses_on_server')).toBe('host')
    expect(keptKind({ sessionId: 'ses_chat', partition: CHATS }, 'ses_chat')).toBeNull()
    expect(keptKind(undefined, 'ses_chat')).toBeNull()
  })
})
