// What the last notices were about, kept across starts: references, never text.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { NOTICES_KEPT, createNoticeMemory } from './noticeMemory'

let folder: string
let path: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'rinari-notice-memory-'))
  path = join(folder, 'state', 'notices.json')
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

it('the next start knows what they were about, except the ones already answered', () => {
  const memory = createNoticeMemory(path)
  memory.keep({ id: 'a', target: { kind: 'connector', name: 'gmail', engine: 'srv' }, actions: [] })
  memory.keep({ id: 'b', target: { sessionId: 'ses_1', turnId: 't1' }, actions: ['open', 'review-plan'] })
  memory.keep({ id: 'c', target: {}, actions: [] })
  memory.forget('c')
  const next = createNoticeMemory(path)
  expect(next.find('a')).toEqual({ id: 'a', target: { kind: 'connector', name: 'gmail', engine: 'srv' }, actions: [] })
  expect(next.find('b')).toEqual({ id: 'b', target: { sessionId: 'ses_1', turnId: 't1' }, actions: ['open', 'review-plan'] })
  expect(next.find('c')).toBeUndefined()
})

it('keeps the last ones only', () => {
  const memory = createNoticeMemory(path)
  for (let n = 0; n <= NOTICES_KEPT; n += 1) memory.keep({ id: `n${n}`, target: { sessionId: `ses_${n}` }, actions: [] })
  const next = createNoticeMemory(path)
  expect(next.find('n0')).toBeUndefined()
  expect(next.find('n1')).toBeDefined()
  expect(next.find(`n${NOTICES_KEPT}`)).toBeDefined()
})

it('a file that is not there, is broken or says something else opens nothing by itself', () => {
  expect(createNoticeMemory(path).find('a')).toBeUndefined()
  const memory = createNoticeMemory(path)
  memory.keep({ id: 'a', target: {}, actions: [] })
  writeFileSync(path, '{ not json')
  expect(createNoticeMemory(path).find('a')).toBeUndefined()
  writeFileSync(path, JSON.stringify([
    { id: 'odd', target: { kind: 'elsewhere', sessionId: 5, taskId: 'sch_1', title: 'private' }, actions: [] },
    { id: 'button', target: {}, actions: ['approve'] },
    { target: {}, actions: [] }, null, 'x',
  ]))
  const next = createNoticeMemory(path)
  expect(next.find('odd')).toEqual({ id: 'odd', target: { taskId: 'sch_1' }, actions: [] })
  expect(next.find('button')).toBeUndefined()
  next.keep({ id: 'b', target: { sessionId: 'ses_1' }, actions: [] })
  expect(readFileSync(path, 'utf8')).not.toContain('private')
})
