import { expect, it } from 'vitest'

import { isDirectUse } from './directUse'

it('knows a direct use by its origin, and nothing else', () => {
  expect(isDirectUse({ kind: 'environment', direct: { run_id: 'direct_1', tool: 'fs.read' } })).toBe(true)
  expect(isDirectUse({ kind: 'environment', request: 'x' })).toBe(false)
  expect(isDirectUse({ kind: 'schedule', direct: {} })).toBe(false)
  expect(isDirectUse({ kind: 'environment', direct: 'yes' })).toBe(false)
  expect(isDirectUse(null)).toBe(false)
  expect(isDirectUse(undefined)).toBe(false)
})
