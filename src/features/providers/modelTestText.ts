import type { I18nKey } from '../../i18n'
import type { ModelTest, ModelTestCheck } from '../../types/protocol.generated'

const MAKES: Record<ModelTest['purpose'], I18nKey> = {
  text: 'models.test.notAsked.other',
  image: 'models.test.notAsked.image',
  audio: 'models.test.notAsked.audio',
  video: 'models.test.notAsked.video',
  embedding: 'models.test.notAsked.embedding',
  other: 'models.test.notAsked.other',
}

/**
 * What a model's test says, in the app's language. One that makes pictures,
 * sound or video is never asked for one, since each is charged: that is no
 * failure, and its provider's list is all there is to say.
 */
export function modelTestText(
  result: { ok: boolean; detail: string; test?: ModelTest | null },
  t: (key: I18nKey) => string,
): { tone: 'success' | 'info' | 'error'; text: string } {
  const checks = (result.test?.checks ?? {}) as Record<string, ModelTestCheck | undefined>
  const is = (check: string, value: ModelTestCheck['result']) => checks[check]?.result === value
  if (result.ok) {
    const text = !result.test ? result.detail
      : t(is('tools', 'yes') ? 'models.test.worksTools' : is('tools', 'no') ? 'models.test.worksNoTools' : 'models.test.works')
    return { tone: 'success', text }
  }
  if (!result.test || !is('answered', 'not_tried') || result.test.purpose === 'text') return { tone: 'error', text: result.detail }
  const failed: I18nKey | null = is('reached', 'no') ? 'models.test.noReach' : is('signed_in', 'no') ? 'models.test.noSignIn' : is('listed', 'no') ? 'models.test.noList' : null
  if (failed) return { tone: 'error', text: t(failed) }
  const seen: I18nKey | null = is('listed', 'yes') ? 'models.test.listed' : is('reached', 'yes') ? 'models.test.reached' : null
  return { tone: 'info', text: [t(MAKES[result.test.purpose]), ...(seen ? [t(seen)] : [])].join(' ') }
}
