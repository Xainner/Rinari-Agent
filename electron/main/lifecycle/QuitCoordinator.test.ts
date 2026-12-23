// QUIT-01..07: una sola autoridad de salida, y preguntar antes de detener.
//
// El fallo que fijan: `Cmd+Q` y el menú entraban por `before-quit`, que
// detenía el Engine **antes** del diálogo. Cancelar dejaba la ventana abierta
// con el turno ya interrumpido.
import { describe, expect, it, vi } from 'vitest'

import { hostText } from '../native/hostText'
import { QuitCoordinator, confirmsQuit, quitQuestion, quitStops, type QuitDeps } from './QuitCoordinator'

function coordinator(overrides: Partial<QuitDeps> = {}) {
  const calls = {
    confirm: 0,
    shutdown: 0,
    commit: 0,
    commitReasons: [] as string[],
    errors: [] as unknown[],
  }
  const deps: QuitDeps = {
    shouldConfirm: () => true,
    confirm: async () => {
      calls.confirm += 1
      return true
    },
    shutdown: async () => {
      calls.shutdown += 1
    },
    commit: (reason) => {
      calls.commit += 1
      calls.commitReasons.push(reason)
    },
    onShutdownError: (error) => calls.errors.push(error),
    ...overrides,
  }
  // Los overrides que cuentan se envuelven para no perder el contador.
  if (overrides.confirm) {
    deps.confirm = async (reason) => {
      calls.confirm += 1
      return overrides.confirm!(reason)
    }
  }
  if (overrides.shutdown) {
    deps.shutdown = async () => {
      calls.shutdown += 1
      return overrides.shutdown!()
    }
  }
  return { quit: new QuitCoordinator(deps), calls }
}

describe('QUIT-01/03 — cancelar no toca el Engine', () => {
  it('cerrar la ventana y cancelar deja el Engine en marcha', async () => {
    const { quit, calls } = coordinator({ confirm: async () => false })
    await expect(quit.requestQuit('window-close')).resolves.toBe(false)
    expect(calls.shutdown).toBe(0)
    expect(calls.commit).toBe(0)
    expect(quit.isCommitted()).toBe(false)
    expect(quit.current).toBe('idle')
  })

  it('Cmd+Q o app.quit y cancelar tampoco', async () => {
    // Esta es la ruta que antes detenía el Engine antes de preguntar.
    const { quit, calls } = coordinator({ confirm: async () => false })
    await expect(quit.requestQuit('app')).resolves.toBe(false)
    expect(calls.shutdown).toBe(0)
  })

  it('tras cancelar se puede volver a intentar', async () => {
    let answer = false
    const { quit, calls } = coordinator({ confirm: async () => answer })
    expect(await quit.requestQuit('app')).toBe(false)
    answer = true
    expect(await quit.requestQuit('app')).toBe(true)
    expect(calls.confirm).toBe(2)
    expect(calls.shutdown).toBe(1)
  })
})

describe('QUIT-02/04 — confirmar detiene una sola vez', () => {
  it('confirmar cierra el Engine y compromete la salida', async () => {
    const { quit, calls } = coordinator()
    await expect(quit.requestQuit('window-close')).resolves.toBe(true)
    expect(calls.shutdown).toBe(1)
    expect(calls.commit).toBe(1)
    expect(quit.isCommitted()).toBe(true)
  })

  it('el menú Salir usa la misma ruta', async () => {
    const { quit, calls } = coordinator()
    await quit.requestQuit('menu')
    expect(calls.confirm).toBe(1)
    expect(calls.shutdown).toBe(1)
  })

  it('sin nada que confirmar no se pregunta, pero sí se cierra', async () => {
    const { quit, calls } = coordinator({ shouldConfirm: () => false })
    await expect(quit.requestQuit('app')).resolves.toBe(true)
    expect(calls.confirm).toBe(0)
    expect(calls.shutdown).toBe(1)
  })

  it('conserva update como razón hasta la autoridad de instalación', async () => {
    const { quit, calls } = coordinator()
    await expect(quit.requestQuit('update')).resolves.toBe(true)
    expect(calls.commitReasons).toEqual(['update'])
  })

  it('lo que ya confirmó el diálogo de la app no se vuelve a preguntar', async () => {
    const { quit, calls } = coordinator()
    await expect(quit.requestQuit('update', { confirmed: true })).resolves.toBe(true)
    expect(calls.confirm).toBe(0)
    expect(calls.shutdown).toBe(1)
    expect(calls.commitReasons).toEqual(['update'])
  })
})

describe('QUIT-05/06 — peticiones simultáneas comparten una sola operación', () => {
  it('dos salidas a la vez preguntan y cierran una vez', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const { quit, calls } = coordinator({
      confirm: async () => {
        await gate
        return true
      },
    })
    const first = quit.requestQuit('window-close')
    const second = quit.requestQuit('menu')
    release()
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(calls.confirm).toBe(1)
    expect(calls.shutdown).toBe(1)
    expect(calls.commit).toBe(1)
  })

  it('un quit que llega durante el shutdown espera al mismo', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const { quit, calls } = coordinator({ shutdown: () => gate })
    const first = quit.requestQuit('app')
    await Promise.resolve()
    const second = quit.requestQuit('window-all-closed')
    release()
    await Promise.all([first, second])
    expect(calls.shutdown).toBe(1)
    expect(calls.commit).toBe(1)
  })
})

describe('QUIT-07 — una salida comprometida no vuelve a preguntar', () => {
  it('la siguiente petición pasa sin diálogo ni segundo cierre', async () => {
    const { quit, calls } = coordinator()
    await quit.requestQuit('menu')
    // `before-quit` se emite otra vez tras `app.quit()`: debe dejar pasar.
    await expect(quit.requestQuit('app')).resolves.toBe(true)
    expect(calls.confirm).toBe(1)
    expect(calls.shutdown).toBe(1)
    expect(calls.commit).toBe(1)
  })
})

describe('un cierre fallido no deja el coordinador bloqueado', () => {
  it('registra el error, no compromete y permite reintentar', async () => {
    let fails = true
    const { quit, calls } = coordinator({
      shutdown: async () => {
        if (fails) throw new Error('el Engine no respondió')
      },
    })
    await expect(quit.requestQuit('app')).resolves.toBe(false)
    expect(calls.commit).toBe(0)
    expect(quit.isCommitted()).toBe(false)
    expect(calls.errors).toHaveLength(1)

    fails = false
    await expect(quit.requestQuit('app')).resolves.toBe(true)
    expect(calls.commit).toBe(1)
  })
})

describe('cierre sin diálogo', () => {
  it('la sonda de paridad cierra el Engine sin preguntar', async () => {
    // Terminar el host no basta: su hijo sigue vivo si no se le cierra.
    const { quit, calls } = coordinator()
    await expect(quit.shutdownWithoutPrompt()).resolves.toBe(true)
    expect(calls.confirm).toBe(0)
    expect(calls.shutdown).toBe(1)
    expect(quit.isCommitted()).toBe(true)
  })

  it('si falla, lo dice y no se marca comprometido', async () => {
    const { quit, calls } = coordinator({
      shutdown: async () => {
        throw new Error('sin respuesta')
      },
    })
    await expect(quit.shutdownWithoutPrompt()).resolves.toBe(false)
    expect(quit.isCommitted()).toBe(false)
    expect(calls.errors).toHaveLength(1)
  })
})

describe('no hay bucle entre cerrar y salir', () => {
  it('el manejador de ventana deja pasar una vez comprometido', async () => {
    const { quit } = coordinator()
    const windowClose = vi.fn(async () => {
      if (quit.isCommitted()) return 'allow'
      return (await quit.requestQuit('window-close')) ? 'allow' : 'block'
    })
    expect(await windowClose()).toBe('allow')
    // Tras `app.quit()` la ventana recibe `close` otra vez.
    expect(await windowClose()).toBe('allow')
    expect(windowClose).toHaveBeenCalledTimes(2)
  })
})

describe('what quitting stops', () => {
  const es = hostText('es')

  it('names the scheduled tasks when one is still to come, in the question that was asked already', () => {
    const answer = { tasks: [{ enabled: false, next_run_at: 1_800_000_000 }, { enabled: true, next_run_at: 1_800_000_000 }] }
    expect(quitStops(es, false, answer)).toBe('Si sales ahora, se detiene lo que está haciendo.\n\nCon Rinari cerrada, las tareas programadas de este equipo tampoco corren.')
    expect(quitStops(es, true, answer)).toContain(es.quitTurnsDetailTray)
    expect(quitStops(es, true, answer)).toContain(es.quitTasks)
    expect(quitStops(hostText('en'), false, answer)).toContain('While Rinari is closed, the scheduled tasks of this computer do not run either.')
  })

  it('says nothing of them when none is to come, or when that is not known', () => {
    const none = [{ tasks: [] }, { tasks: [{ enabled: false, next_run_at: 1_800_000_000 }, { enabled: true, next_run_at: null }, null] }, { tasks: 'x' }, {}, null, undefined]
    for (const answer of none) expect(quitStops(es, false, answer)).toBe(es.quitTurnsDetail)
  })
})

// Cerrar ya es la decisión de salir: pregunta un reinicio para actualizar, o
// salir con turnos en curso (auditoría 2026-11 D5).
describe('confirmsQuit', () => {
  it('sin Engine, o al cerrar la última ventana o la sonda, nunca pregunta', () => {
    for (const reason of ['window-all-closed', 'parity'] as const) {
      expect(confirmsQuit(reason, true)).toBe(false)
    }
    for (const reason of ['window-close', 'app', 'menu', 'tray', 'update'] as const) {
      expect(confirmsQuit(reason, false)).toBe(false)
    }
  })

  it('al cerrar o salir con el Engine en marcha mira los turnos: sin turnos no pregunta', () => {
    for (const reason of ['window-close', 'app', 'menu', 'tray'] as const) {
      expect(confirmsQuit(reason, true)).toBe(true)
      expect(quitQuestion(reason, 0)).toBeNull()
      expect(quitQuestion(reason, 2)).toBe('turns')
    }
    expect(quitQuestion('update', 0)).toBe('update')
  })

  it('pregunta antes de reiniciar para actualizar con el Engine en marcha', () => {
    expect(confirmsQuit('update', true)).toBe(true)
    expect(confirmsQuit('update', false)).toBe(false)
  })

  it('al cerrar sin turnos no muestra ningún diálogo y detiene el Engine antes de terminar', async () => {
    const order: string[] = []
    const quit = new QuitCoordinator({
      shouldConfirm: (reason) => confirmsQuit(reason, true),
      // Como en main: la pregunta depende de los turnos que haya.
      confirm: async (reason) => { if (quitQuestion(reason, 0)) order.push('dialog'); return true },
      shutdown: async () => { order.push('shutdown') },
      commit: () => { order.push('commit') },
    })
    await expect(quit.requestQuit('window-close')).resolves.toBe(true)
    expect(order).toEqual(['shutdown', 'commit'])
  })

  it('con turnos en curso pregunta antes de detener nada, y cancelar no toca el Engine', async () => {
    const order: string[] = []
    let answer = false
    const quit = new QuitCoordinator({
      shouldConfirm: (reason) => confirmsQuit(reason, true),
      confirm: async (reason) => { if (quitQuestion(reason, 2)) order.push('dialog'); return answer },
      shutdown: async () => { order.push('shutdown') },
      commit: () => { order.push('commit') },
    })
    await expect(quit.requestQuit('window-close')).resolves.toBe(false)
    expect(order).toEqual(['dialog'])
    expect(quit.current).toBe('idle')
    answer = true
    await expect(quit.requestQuit('menu')).resolves.toBe(true)
    expect(order).toEqual(['dialog', 'dialog', 'shutdown', 'commit'])
  })
})
