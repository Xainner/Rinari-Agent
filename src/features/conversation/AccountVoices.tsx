import { useEffect, useRef, useState } from 'react'
import { Play, Square } from 'lucide-react'
import { toast } from 'sonner'
import { Select, type SelectOption } from '../../components/ui/select'
import { hasTranslation, useI18n } from '../../i18n'
import { commandMessage } from '../../services/engine'
import type { VoiceSettings } from '../../types/protocol.generated'
import { voiceApi, type AccountModel, type AccountVoice, type VoiceChoice } from './api'

const DEFAULT = '__layer_default__'

/**
 * Lo que dice de una voz su ficha: tipo, acento, género, edad. Los valores que
 * la capa repite (tipo, género, edad) van en el idioma de la app; el acento y
 * lo demás quedan como los escribió quien hizo la voz.
 */
function detailOf(voice: AccountVoice, t: (key: string) => string): string | undefined {
  const word = (group: string, value: string | undefined) => {
    const raw = (value ?? '').trim()
    const key = `conversation.voiceLabel.${group}.${raw.toLowerCase().replace(/[\s-]+/g, '_')}`
    return raw && hasTranslation(key) ? t(key) : raw
  }
  const parts = [word('category', voice.category), (voice.labels.accent ?? '').trim(), word('gender', voice.labels.gender), word('age', voice.labels.age)].filter(Boolean)
  return parts.length ? parts.join(' · ') : undefined
}

/**
 * Las voces de la biblioteca del usuario en la capa (ElevenLabs): las de
 * fábrica, las clonadas y las diseñadas allá. Cada una se escucha antes de
 * elegirla; la muestra la trae el Engine.
 */
export default function AccountVoices({ layer, product, value, enabled, onChange, id = 'conversation-voice', onModels }: {
  layer: string
  product: string
  value: VoiceSettings['voice'] | null
  enabled: boolean
  onChange: (voice: VoiceChoice) => void
  /** El id del selector (y su testId): dos en la misma pantalla no se pisan. */
  id?: string
  /** Los modelos de voz de la cuenta, que vienen con la lista de voces. */
  onModels?: (models: AccountModel[]) => void
}) {
  const { t } = useI18n()
  const [voices, setVoices] = useState<AccountVoice[] | null>(null)
  const [playing, setPlaying] = useState(false)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)
  const chosen = typeof value === 'string' || value === null ? null : (value as { id?: unknown; name?: unknown })
  const selected = typeof chosen?.id === 'string' ? chosen.id : ''
  const savedName = typeof chosen?.name === 'string' ? chosen.name : undefined

  useEffect(() => {
    let alive = true
    if (!enabled) {
      setVoices(null)
      return
    }
    setVoices(null)
    voiceApi
      .voices(layer)
      .then((found) => {
        if (!alive) return
        setVoices(found.voices)
        onModels?.(found.models ?? [])
      })
      .catch((err) => {
        if (!alive) return
        setVoices([])
        toast.error(commandMessage(err))
      })
    return () => {
      alive = false
    }
  }, [layer, enabled])

  useEffect(() => () => audio.current?.pause(), [])

  const options: SelectOption[] = [
    { value: DEFAULT, label: t('conversation.voiceLayerDefault') },
    ...(voices ?? []).map((voice) => ({ value: voice.id, label: voice.name, detail: detailOf(voice, t as (key: string) => string) })),
  ]
  if (selected && !(voices ?? []).some((voice) => voice.id === selected)) {
    options.push({ value: selected, label: savedName ?? selected })
  }
  const current = (voices ?? []).find((voice) => voice.id === selected)

  async function preview() {
    if (playing) {
      audio.current?.pause()
      setPlaying(false)
      return
    }
    if (!current) return
    setLoadingPreview(true)
    try {
      const sample = await voiceApi.preview(layer, current.id)
      audio.current?.pause()
      const player = (audio.current = new Audio(`data:${sample.mime};base64,${sample.data}`))
      player.onended = () => setPlaying(false)
      await player.play()
      setPlaying(true)
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setLoadingPreview(false)
    }
  }

  if (!enabled) {
    return <p className="text-xs text-[var(--text-subtle)]" data-testid="conversation-voices-need-key">{t('conversation.voicesNeedKey', { product })}</p>
  }
  return (
    <div className="space-y-2" data-testid="conversation-account-voices">
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Select
            id={id}
            value={selected || DEFAULT}
            options={options}
            label={t('conversation.voice')}
            placeholder={voices === null ? t('conversation.voicesLoading') : undefined}
            onChange={(next) => {
              if (next === DEFAULT) onChange('')
              else {
                const voice = (voices ?? []).find((item) => item.id === next)
                onChange({ id: next, ...(voice ? { name: voice.name } : {}) })
              }
            }}
            testId={id}
          />
        </div>
        {current?.has_preview && (
          <button type="button" className="btn btn-secondary btn-sm" disabled={loadingPreview} onClick={() => void preview()} data-testid={`${id}-preview`}>
            {playing ? <Square size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
            {playing ? t('conversation.voicePreviewStop') : t('conversation.voicePreview')}
          </button>
        )}
      </div>
      <p className="text-xs text-[var(--text-subtle)]">{t('conversation.voiceLibraryDesc', { product })}</p>
    </div>
  )
}
