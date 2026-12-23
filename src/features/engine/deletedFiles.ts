import { translate } from '../../i18n'
import type { Language } from '../../types'
import type { DeletedFiles } from '../../services/engine'

/** How many folders are named before the rest are only counted. */
const NAMED = 3

/**
 * What to tell after a deletion, from what the Engine answered; nothing when
 * there is nothing to tell. What went, or is still to go, is only said when the
 * files were asked to: without that it is Rinari's own and a count would alarm.
 */
export function describeDeletedFiles(lang: Language, files: DeletedFiles | undefined, askedToRemove = false): string | undefined {
  if (!files) return undefined
  const lines: string[] = []
  if (askedToRemove && files.removed > 0) lines.push(translate(lang, 'files.deleted.removed', { n: files.removed }))
  if (askedToRemove && files.pending > 0) lines.push(translate(lang, 'files.deleted.pending', { n: files.pending }))
  if (files.kept.length > 0) {
    const named = files.kept
      .slice(0, NAMED)
      .map((place) => (place.in_use ? translate(lang, 'files.deleted.inUse', { path: place.path }) : place.path))
      .join(', ')
    const more = files.kept.length - NAMED
    lines.push(
      more > 0
        ? translate(lang, 'files.deleted.keptMore', { paths: named, n: more })
        : translate(lang, 'files.deleted.kept', { paths: named }),
    )
  }
  return lines.length > 0 ? lines.join(' ') : undefined
}
