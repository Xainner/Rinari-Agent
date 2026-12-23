/**
 * What the last system notices were about, kept across starts.
 *
 * A notice outlives the app: it stays in the system's list after Rinari closes,
 * and its click starts Rinari again. Then nothing in memory says what it was,
 * so it is kept on disk: only its references (which conversation, which task),
 * never its text.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { NOTIFICATION_PLACES, type NotificationActionId, type NotificationPlace, type NotificationTarget } from '../../shared/contracts'

/** Room to spare for the ones left in the system's list. */
export const NOTICES_KEPT = 50

export interface KeptNotice {
  id: string
  target: NotificationTarget
  /** Its buttons, in order: the system says which one by its place. */
  actions: NotificationActionId[]
}

export interface NoticeMemory {
  keep(notice: KeptNotice): void
  find(id: string): KeptNotice | undefined
  forget(id: string): void
  /** The ones about a reply that a later notice tells again. */
  forgetProposal(proposalId: string): void
}

const ACTIONS: readonly NotificationActionId[] = ['open', 'review-plan', 'send-reply']
const REFERENCES = ['sessionId', 'turnId', 'requestId', 'proposalId', 'taskId', 'runId', 'name', 'engine'] as const

/** An entry of the file, or nothing if it is not one. */
function read(value: unknown): KeptNotice[] {
  const raw = (value ?? {}) as { id?: unknown; target?: unknown; actions?: unknown }
  if (typeof raw.id !== 'string' || !raw.id || !Array.isArray(raw.actions)) return []
  const entry = (raw.target ?? {}) as Record<string, unknown>
  const target: NotificationTarget = {}
  if (NOTIFICATION_PLACES.includes(entry.kind as NotificationPlace)) target.kind = entry.kind as NotificationPlace
  for (const field of REFERENCES) {
    const reference = entry[field]
    if (typeof reference === 'string' && reference.length <= 256) target[field] = reference
  }
  // One that is not known leaves the notice out: the others would change places.
  if (!raw.actions.every((action) => ACTIONS.includes(action as NotificationActionId))) return []
  return [{ id: raw.id, target, actions: raw.actions as NotificationActionId[] }]
}

export function createNoticeMemory(path: string): NoticeMemory {
  const notices = new Map<string, KeptNotice>()
  try {
    const saved: unknown = JSON.parse(readFileSync(path, 'utf8'))
    for (const notice of (Array.isArray(saved) ? saved : []).slice(-NOTICES_KEPT).flatMap(read)) notices.set(notice.id, notice)
  } catch {
    // Missing or unreadable: the notices from before are not known, and that is all.
  }

  const save = () => {
    try {
      mkdirSync(dirname(path), { recursive: true })
      const temp = `${path}.tmp`
      writeFileSync(temp, JSON.stringify([...notices.values()]), 'utf8')
      renameSync(temp, path)
    } catch (error) {
      // They are still known until Rinari closes.
      console.warn('[rinari] the notices could not be kept:', error)
    }
  }

  return {
    keep(notice) {
      notices.set(notice.id, notice)
      while (notices.size > NOTICES_KEPT) notices.delete(notices.keys().next().value as string)
      save()
    },
    find: (id) => notices.get(id),
    forget(id) {
      if (notices.delete(id)) save()
    },
    forgetProposal(proposalId) {
      const before = notices.size
      for (const { id, target } of [...notices.values()]) if (target.proposalId === proposalId) notices.delete(id)
      if (notices.size < before) save()
    },
  }
}
