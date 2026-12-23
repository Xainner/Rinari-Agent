// A counter reads right for one and for many: «1 agente», «2 agentes». This
// reads every text with a 1 in it and stops the ones that only know the plural.
import { expect, it } from 'vitest'
import { translate, type I18nKey } from '.'
import { en } from './en'
import { es } from './es'

/** The placeholders that count things. Limits and amounts («{max} caracteres») are never one. */
const COUNTS = new Set(['n', 'count', 'total', 'messages', 'checkpoints', 'artifacts', 'turns', 'rules', 'errands', 'open', 'blocked', 'shown', 'reviewed', 'p'])
/** «1 agentes», «1 more files»: in English a word may come between the number and the plural. */
const PLURAL_OF_ONE = {
  es: /(?<!\S)1 (?!(?:más|mientras|tokens)\b)\p{L}+s\b/u,
  en: /(?<!\S)1 (?!(?:with|of|tokens)\b)(?:\p{L}+ )?(?!(?:is|was|has|needs|uses|matches|process|dangerous|tokens)\b)\p{L}+s\b/u,
}
/** The code picks another text for one, and that one is not called `<key>One`. */
const OTHER_FOR_ONE: Record<string, string> = {
  'connectors.tools.leftOut.no_name.many': 'connectors.tools.leftOut.no_name.one',
  'connectors.tools.leftOut.repeated_name.many': 'connectors.tools.leftOut.repeated_name.one',
  'indicators.pendingMany': 'indicators.pendingOne',
  'present.pages': 'present.pageOne',
  'processes.needsAttentionPlural': 'processes.needsAttention',
  'providers.savedModelCount': 'providers.savedModelOne',
  'providers.windowHours': 'providers.windowHourOne',
  'schedules.run.moreFiles': 'schedules.run.moreFile',
  'summary.background.schedules': 'summary.background.scheduleOne',
  'summary.plan.plans': 'summary.plan.oneplan',
  'turnResult.left.many': 'turnResult.left.one',
  'usage.warning.tool_heavy': 'usage.warning.tool_heavy_one',
}
/** Only shown for two or more. */
const NEVER_ONE = new Set([
  'activity.parallelActions', 'board.softLimit', 'board.toast.grouped', 'connectors.import.sourceMissingIn', 'conversation.minutes', 'conversation.seconds',
  'flow.stage.sessions', 'goal.reason.stalled', 'models.showAll', 'notify.grouped', 'presence.away.full', 'schedules.missedMany',
  'schedules.run.times', 'schedules.run.timesSince',
])

it.each([['es', es], ['en', en]] as const)('no text in %s says «1» with a plural', (lang, texts) => {
  const found = (Object.entries(texts) as [I18nKey, string][]).flatMap(([key, text]) => {
    if (NEVER_ONE.has(key) || `${key}One` in texts || OTHER_FOR_ONE[key]! in texts) return []
    const vars = Object.fromEntries([...text.matchAll(/\{(\w+)/g)].map(([, name]) => [name!, COUNTS.has(name!) ? 1 : '…']))
    const shown = translate(lang, key, vars)
    return PLURAL_OF_ONE[lang].test(shown) ? [`${key}: ${shown}`] : []
  })
  expect(found).toEqual([])
})
