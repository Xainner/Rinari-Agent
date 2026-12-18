import { describe, expect, it } from 'vitest'

import { EngineCommandError } from '../engine/EngineSupervisor'
import { hostContextView, nativeContextView, noNativeBrowser } from './contextView'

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

describe('hostContextView', () => {
  it('el navegador que este equipo guarda para Presencia en un servidor es nativo, está listo y lo maneja el dueño', () => {
    const tab = { target_id: 't1', url: 'https://chat.example.com/', title: '(2) Chat', active: true }
    expect(hostContextView('ses-server', [tab], 't1')).toEqual({
      session_id: 'ses-server',
      supported: true,
      host_registered: true,
      context_state: 'ready',
      available: true,
      backend: 'electron-native',
      control: 'user',
      control_state: 'user',
      control_revision: 0,
      active_target_id: 't1',
      targets: [tab],
    })
  })
})
