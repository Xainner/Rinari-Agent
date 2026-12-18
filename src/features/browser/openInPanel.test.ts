// @vitest-environment jsdom
// Abrir una dirección en el navegador del panel de una conversación: solo si
// es de este equipo. Una de un servidor no tiene el navegador de aquí.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { setPlatformForTests } from '../../platform'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import { resetSessionDockForTests, useSessionDockStore } from '../../stores/sessionDock'

import { openInConversationBrowser } from './openInPanel'

let bridge: TestBridge
let restore: () => void

beforeEach(() => {
  bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  resetSessionDockForTests()
})

afterEach(() => {
  restore()
  bridge.reset()
  resetEnvironmentsForTests()
  resetSessionDockForTests()
})

const browserShown = (sessionId: string) => {
  const layout = useSessionDockStore.getState().layoutFor(sessionId)
  return layout.visible && layout.views.includes('browser')
}

describe('openInConversationBrowser', () => {
  it('una conversación de este equipo la abre en su panel', async () => {
    rememberSessionEngine('ses-here', 'local')
    const outside: string[] = []
    openInConversationBrowser('ses-here', 'https://example.com', () => outside.push('outside'))
    await Promise.resolve()
    expect(browserShown('ses-here')).toBe(true)
    expect(bridge.browserCalls).toContainEqual({ kind: 'navigate', sessionId: 'ses-here', url: 'https://example.com' })
    expect(outside).toEqual([])
  })

  it('una conversación de un servidor la abre fuera, sin abrirle el panel', async () => {
    rememberSessionEngine('ses-server', 'srv-1')
    const outside: string[] = []
    openInConversationBrowser('ses-server', 'https://example.com', () => outside.push('outside'))
    await Promise.resolve()
    expect(outside).toEqual(['outside'])
    expect(browserShown('ses-server')).toBe(false)
    expect(bridge.browserCalls.some((call) => call.kind === 'navigate')).toBe(false)
  })

  it('sin conversación, fuera', () => {
    const outside: string[] = []
    openInConversationBrowser(null, 'https://example.com', () => outside.push('outside'))
    expect(outside).toEqual(['outside'])
  })

  it('si el panel no puede navegar, fuera', async () => {
    rememberSessionEngine('ses-here', 'local')
    bridge.browser.navigate = async () => {
      throw new Error('the browser host is not ready')
    }
    const outside: string[] = []
    openInConversationBrowser('ses-here', 'https://example.com', () => outside.push('outside'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(outside).toEqual(['outside'])
  })
})
