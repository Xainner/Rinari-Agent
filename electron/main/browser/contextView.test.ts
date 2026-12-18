import { describe, expect, it } from 'vitest'

import { EngineCommandError } from '../engine/EngineSupervisor'
import { nativeContextView, noNativeBrowser } from './contextView'

describe('nativeContextView', () => {
  it('devuelve lo que dice el Engine de este equipo', async () => {
    const view = { session_id: 'ses-here', supported: true, context_state: 'ready' }
    await expect(nativeContextView('ses-here', async () => view)).resolves.toBe(view)
  })

  it('una conversación que el Engine de aquí no tiene (la de un servidor) no tiene navegador aquí', async () => {
    // Lo que contesta el Engine de este equipo por la conversación de Presencia en un servidor.
    const ask = async () => {
      throw new EngineCommandError('NOT_FOUND', 'Session not found: ses-server')
    }
    await expect(nativeContextView('ses-server', ask)).resolves.toEqual(noNativeBrowser('ses-server'))
    expect(noNativeBrowser('ses-server')).toMatchObject({ supported: false, context_state: 'absent', backend: null })
  })

  it('cualquier otro fallo sigue siendo un fallo', async () => {
    const ask = async () => {
      throw new EngineCommandError('ENGINE_DOWN', 'engine is not running')
    }
    await expect(nativeContextView('ses-here', ask)).rejects.toMatchObject({ code: 'ENGINE_DOWN' })
  })
})
