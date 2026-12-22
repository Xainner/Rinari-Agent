import { expect, it, vi } from 'vitest'

import type { BrowserRegistry, ContextEntry, TargetEntry } from './BrowserRegistry'
import { HOST_CAPABILITIES, NativeBrowserHost } from './NativeBrowserHost'

const binding = { binding_id: 'binding-a', engine_instance_id: 'engine-a', generation: 1 }

/** El host con una página delante: `answer` es lo que contesta cada comando. */
async function page(answer: (method: string, params: Record<string, unknown>) => unknown) {
  let attached = true
  const sent: [string, Record<string, unknown>][] = []
  const debug = {
    isAttached: () => attached,
    sendCommand: vi.fn(async (method: string, params: Record<string, unknown>) => {
      sent.push([method, params])
      return answer(method, params)
    }),
  }
  const context = { contextId: 'ctx', engineContextId: 'ctx-engine', generation: 1 } as ContextEntry
  const entry = {
    targetId: 't1',
    view: { webContents: { debugger: debug, isDestroyed: () => false } },
  } as unknown as TargetEntry
  const replies: Record<string, unknown>[] = []
  const host = new NativeBrowserHost({
    registry: {
      ensureContext: () => context,
      target: () => entry,
      attach: async () => {},
    } as unknown as BrowserRegistry,
    request: vi.fn(async (method: string, params: unknown) => {
      if (method === 'host.browser.register') return binding
      replies.push(params as Record<string, unknown>)
      return {}
    }),
    focusTrustedRenderer: () => {},
  })
  await host.register()
  let id = 0
  return {
    sent,
    detach: () => (attached = false),
    async ask(params: Record<string, unknown>) {
      id += 1
      host.handleEngineEvent({
        type: 'event',
        event: 'host.browser.request',
        payload: {
          type: 'host.browser.request',
          request_id: `r${id}`,
          ...binding,
          session_id: 's1',
          context_id: 'ctx-engine',
          operation: 'page.evaluateOnNode',
          target_id: 't1',
          params,
          timeout_ms: 1000,
        },
      })
      await vi.waitFor(() => expect(replies).toHaveLength(id))
      return replies[id - 1]
    },
  }
}

const FUNCTION = 'function () { return this.id }'

it('la función corre en el nodo de la captura y su handle se suelta aquí', async () => {
  const { ask, sent } = await page((method) => {
    if (method === 'DOM.resolveNode') return { object: { objectId: 'obj-7' } }
    return method === 'Runtime.callFunctionOn' ? { result: { value: 'max' } } : {}
  })
  const reply = await ask({ backendNodeId: 7, functionDeclaration: FUNCTION, returnByValue: false })
  expect(reply.result).toEqual({ result: { value: 'max' } })
  expect(sent).toEqual([
    ['DOM.enable', {}],
    ['DOM.resolveNode', { backendNodeId: 7 }],
    // Vuelve el valor y nunca un handle, lo pida quien lo pida.
    ['Runtime.callFunctionOn', { objectId: 'obj-7', functionDeclaration: FUNCTION, returnByValue: true }],
    ['Runtime.releaseObject', { objectId: 'obj-7' }],
  ])
  expect(HOST_CAPABILITIES).toContain('browser_element_ids_v1')
})

it('un nodo que la página ya no tiene no es otro nodo', async () => {
  const { ask, sent } = await page((method) => {
    if (method === 'DOM.resolveNode') throw new Error('No node with given id found')
    return {}
  })
  const reply = await ask({ backendNodeId: 7, functionDeclaration: FUNCTION })
  expect(reply.error).toMatchObject({ code: 'TARGET_NOT_FOUND', retryable: false })
  expect(sent.map(([method]) => method)).not.toContain('Runtime.callFunctionOn')
})

it('una página que se desenganchó se dice como tal', async () => {
  const test = await page((method) => {
    if (method !== 'DOM.resolveNode') return {}
    test.detach()
    throw new Error('target closed while handling command')
  })
  const reply = await test.ask({ backendNodeId: 7, functionDeclaration: FUNCTION })
  expect(reply.error).toMatchObject({ code: 'BROWSER_DISCONNECTED' })
})

it('sin nodo o sin función no se toca la página', async () => {
  const { ask, sent } = await page(() => ({}))
  for (const params of [
    { functionDeclaration: FUNCTION },
    { backendNodeId: '7', functionDeclaration: FUNCTION },
    { objectId: 'obj-7', functionDeclaration: FUNCTION },
    { backendNodeId: 7 },
  ]) {
    expect((await ask(params)).error).toMatchObject({ code: 'INVALID_ARGUMENT' })
  }
  expect(sent).toEqual([])
})
