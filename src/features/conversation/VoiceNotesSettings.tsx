import { useEffect, useRef, useState } from 'react'
import { Play, Plus, Square } from 'lucide-react'
import { toast } from 'sonner'
import { Section, labelClass } from '../../components/settings/parts'
import { Select, type SelectOption } from '../../components/ui/select'
import { useI18n } from '../../i18n'
import { commandMessage } from '../../services/engine'
import { useUIStore } from '../../stores/ui'
import type { VoiceLayer } from '../../types/protocol.generated'
import AccountVoices from './AccountVoices'
import LayerKey from './LayerKey'
import { voiceApi, type AccountModel, type VoiceChoice, type VoiceNotes, type VoiceNotesCatalog } from './api'

const DEFAULT_MODEL = '__default_model__'
const DESIGNED = 'designed:'

/**
 * Con qué voz manda Rinari sus notas de voz (audio.speak): la de la conversación
 * o una solo para eso, de OpenAI o de ElevenLabs. La prueba usa estos ajustes tal
 * como están, para oírla antes de que salga una nota.
 */
export default function VoiceNotesSettings({ notes, catalog, layers, conversationLayer, lang, onSave, onKeyChanged }: {
  notes: VoiceNotes
  catalog: VoiceNotesCatalog
  layers: VoiceLayer[]
  /** La capa de la conversación: si es ElevenLabs, su llave se guarda arriba. */
  conversationLayer: string
  lang: string
  onSave: (notes: VoiceNotes) => Promise<void>
  onKeyChanged: () => void
}) {
  const { t } = useI18n()
  const goSettings = useUIStore((s) => s.goSettings)
  const [models, setModels] = useState<AccountModel[]>([])
  const [testing, setTesting] = useState(false)
  const [playing, setPlaying] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)
  useEffect(() => () => audio.current?.pause(), [])

  const openai = layers.find((layer) => layer.id === 'gpt-live')
  const eleven = layers.find((layer) => layer.id === 'elevenlabs')
  const openaiConnections = (openai?.connections ?? []) as Array<{ id: string; name: string }>
  const elevenSaved = ((eleven?.connections ?? []) as unknown[]).length > 0

  const change = (patch: Partial<VoiceNotes>) => void onSave({ ...notes, ...patch })

  const sourceOptions: SelectOption<VoiceNotes['source']>[] = catalog.sources
    .filter((source) => source !== 'elevenlabs' || eleven)
    .map((source) => ({ value: source, label: t(`conversation.notes.source.${source}`) }))

  const chosen = notes.voice
  const designedId = chosen && typeof chosen === 'object' ? chosen.id : null
  const voiceOptions: SelectOption[] = [
    ...catalog.openai_voices.map((name) => ({ value: name, label: name })),
    ...(designedId ? [{ value: `${DESIGNED}${designedId}`, label: t('conversation.designedVoice', { id: designedId }) }] : []),
  ]
  const modelOptions: SelectOption[] = [
    { value: DEFAULT_MODEL, label: t('conversation.notes.modelDefault', { model: catalog.elevenlabs_default_model }) },
    ...models.map((model) => ({ value: model.id, label: model.name, detail: model.id })),
  ]
  if (notes.model && !models.some((model) => model.id === notes.model)) {
    modelOptions.push({ value: notes.model, label: notes.model })
  }

  async function test() {
    if (playing) {
      audio.current?.pause()
      setPlaying(false)
      return
    }
    setTesting(true)
    try {
      const sample = await voiceApi.notesTest(lang)
      audio.current?.pause()
      const player = (audio.current = new Audio(`data:${sample.mime};base64,${sample.data}`))
      player.onended = () => setPlaying(false)
      await player.play()
      setPlaying(true)
      if (sample.note) toast.info(t('conversation.notes.fallback', { voice: sample.voice }))
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setTesting(false)
    }
  }

  return (
    <Section title={t('conversation.notes.title')} desc={t('conversation.notes.desc')}>
      <div data-testid="conversation-notes">
        <Select
          id="conversation-notes-source"
          value={notes.source}
          options={sourceOptions}
          label={t('conversation.notes.source')}
          onChange={(source) => change({ source, provider_id: null, voice: null, model: null })}
          testId="conversation-notes-source"
        />
      </div>

      {notes.source === 'openai' && (
        <>
          <div>
            <label className={labelClass} htmlFor="conversation-notes-connection">{t('conversation.connection')}</label>
            {openaiConnections.length === 0 ? (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[var(--line-2)] px-3 py-2.5" data-testid="conversation-notes-no-connection">
                <span className="text-xs text-[var(--text-muted)]">{t('conversation.noConnection')}</span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => goSettings('providers')}>
                  <Plus size={13} aria-hidden="true" /> {t('conversation.addConnection')}
                </button>
              </div>
            ) : (
              <Select
                id="conversation-notes-connection"
                value={notes.provider_id}
                options={openaiConnections.map((connection) => ({ value: connection.id, label: connection.name }))}
                placeholder={t('conversation.chooseConnection')}
                onChange={(provider_id) => change({ provider_id })}
                testId="conversation-notes-connection"
              />
            )}
          </div>
          <Select
            id="conversation-notes-voice"
            value={designedId ? `${DESIGNED}${designedId}` : typeof chosen === 'string' && chosen ? chosen : catalog.openai_default_voice}
            options={voiceOptions}
            label={t('conversation.voice')}
            onChange={(value) => {
              const voice: VoiceChoice = value.startsWith(DESIGNED) ? { id: value.slice(DESIGNED.length) } : value
              change({ voice })
            }}
            testId="conversation-notes-voice"
          />
        </>
      )}

      {notes.source === 'elevenlabs' && eleven && (
        <>
          {!elevenSaved && conversationLayer !== eleven.id && <LayerKey layer={eleven.id} product={eleven.name} saved={false} onChanged={onKeyChanged} />}
          <AccountVoices
            id="conversation-notes-voice"
            layer={eleven.id}
            product={eleven.name}
            value={chosen ?? null}
            enabled={elevenSaved}
            onChange={(voice) => change({ voice: voice === '' ? null : voice })}
            onModels={setModels}
          />
          {elevenSaved && (
            <div>
              <label className={labelClass} htmlFor="conversation-notes-model">{t('conversation.notes.model')}</label>
              <Select
                id="conversation-notes-model"
                value={notes.model ?? DEFAULT_MODEL}
                options={modelOptions}
                onChange={(value) => change({ model: value === DEFAULT_MODEL ? null : value })}
                testId="conversation-notes-model"
              />
            </div>
          )}
        </>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-secondary btn-sm" disabled={testing} onClick={() => void test()} data-testid="conversation-notes-test">
          {playing ? <Square size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
          {testing ? t('conversation.notes.testing') : playing ? t('conversation.voicePreviewStop') : t('conversation.notes.test')}
        </button>
        <span className="text-xs text-[var(--text-subtle)]">{t('conversation.notes.testCost')}</span>
      </div>
    </Section>
  )
}
