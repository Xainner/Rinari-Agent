import { useCallback, useEffect, useState } from 'react'
import { Plus, RotateCcw, Sparkles, Wand2 } from 'lucide-react'
import { toast } from 'sonner'
import EffortPicker from '../../components/composer/EffortPicker'
import ModelPicker from '../../components/composer/ModelPicker'
import ProviderLogo from '../../components/ProviderLogo'
import { Row, Section, labelClass } from '../../components/settings/parts'
import { Select, type SelectOption } from '../../components/ui/select'
import { Switch } from '../../components/ui/switch'
import { useI18n } from '../../i18n'
import { brandForProduct } from '../../lib/providerBrand'
import { connectorLogoSource } from '../connectors/ConnectorLogo'
import type { ReasoningEffort } from '../../lib/reasoning'
import { platform } from '../../platform'
import { commandMessage, type ModelSummary, type ProviderSummary } from '../../services/engine'
import { useUIStore } from '../../stores/ui'
import type { VoiceLayer, VoiceSettings } from '../../types/protocol.generated'
import AccountVoices from './AccountVoices'
import { voiceApi, voiceKey, type VoiceChoice, type VoiceNotes, type VoiceNotesCatalog, type VoiceUsage } from './api'
import { useConversationAvailability } from './availability'
import LayerKey from './LayerKey'
import VoiceNotesSettings from './VoiceNotesSettings'
import { useWakeStore } from './wake'

/**
 * «Oye Rinari»: qué tan seguro debe estar el detector (el Engine acepta de 0,5
 * a 1). Medido con 81 frases habladas: el habla normal no pasa de 0,02 y la
 * frase cae por encima de 0,9 o muy abajo.
 */
const WAKE_LEVELS = [
  { value: 'high', threshold: 0.6 },
  { value: 'normal', threshold: 0.9 },
  { value: 'low', threshold: 0.98 },
] as const

/** El nivel más cercano a un umbral guardado. */
export function wakeLevel(threshold: number): (typeof WAKE_LEVELS)[number]['value'] {
  return WAKE_LEVELS.reduce((best, level) => (Math.abs(level.threshold - threshold) < Math.abs(best.threshold - threshold) ? level : best)).value
}

/** Los segundos de «colgar sola» que se ofrecen; el Engine acepta de 30 a 3600. */
const IDLE_CHOICES = [60, 120, 300, 600]

const usd = (value: number) => `US$${value.toFixed(2)}`

/**
 * La marca de una capa: la de su proveedor (GPT-Live → OpenAI) o, si no es un
 * proveedor de modelos, su logo oficial de conector (ElevenLabs).
 */
function LayerLogo({ product }: { product: string }) {
  const connector = brandForProduct(product) ? undefined : connectorLogoSource(product, 'remote')
  if (!connector) return <ProviderLogo productId={product} size={15} />
  return <img src={connector.src} alt="" aria-hidden="true" draggable={false} width={15} height={15} className="shrink-0 rounded-[4px]" />
}
const DESIGNED = 'designed:'

/**
 * Ajustes › Conversación (idea-conversacion.md §6). Todo lo define el
 * usuario: la capa de voz y su conexión, la voz, el cerebro, las aprobaciones
 * habladas, cuándo cuelga y el tope de gasto. Las llaves de GPT-Live viven en
 * Proveedores; la de una capa que no es proveedor de modelos (ElevenLabs), aquí.
 */
export default function ConversationSettings({ models, providers = [] }: { models: ModelSummary[]; providers?: ProviderSummary[] }) {
  const { t } = useI18n()
  const goSettings = useUIStore((s) => s.goSettings)
  const [supported, setSupported] = useState<boolean | null>(null)
  const [settings, setSettings] = useState<VoiceSettings | null>(null)
  const [layers, setLayers] = useState<VoiceLayer[]>([])
  const [notesCatalog, setNotesCatalog] = useState<VoiceNotesCatalog | null>(null)
  const [usage, setUsage] = useState<VoiceUsage | null>(null)
  const [cap, setCap] = useState('')
  const [designing, setDesigning] = useState(false)
  const [design, setDesign] = useState({ name: '', description: '' })
  const [suggesting, setSuggesting] = useState(false)
  const lang = useUIStore((s) => s.lang)
  const wakeError = useWakeStore((s) => s.error)

  const load = useCallback(async () => {
    try {
      const status = await platform().engine.status()
      if (!status.capabilities?.voice_conversation_v1) {
        setSupported(false)
        return
      }
      const [nextSettings, catalog, nextUsage] = await Promise.all([voiceApi.settings(), voiceApi.catalog(), voiceApi.usage()])
      setSupported(true)
      setSettings(nextSettings)
      setLayers(catalog.layers)
      setNotesCatalog(catalog.notes ?? null)
      setUsage(nextUsage)
      setCap(nextSettings.daily_cap_usd === null ? '' : String(nextSettings.daily_cap_usd))
    } catch {
      setSupported(false)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  async function save(patch: Parameters<typeof voiceApi.update>[0]) {
    try {
      const next = await voiceApi.update(patch)
      setSettings(next)
      setCap(next.daily_cap_usd === null ? '' : String(next.daily_cap_usd))
      // Los botones de llamada aparecen o se van con estos ajustes.
      void useConversationAvailability.getState().refresh()
    } catch (err) {
      toast.error(commandMessage(err))
    }
  }

  async function createVoice() {
    const name = design.name.trim()
    const description = design.description.trim()
    if (!name || !description) return
    setDesigning(true)
    try {
      const voice = await voiceApi.design(name, description)
      await save({ voice: { id: voice.id } })
      setDesign({ name: '', description: '' })
      toast.success(t('conversation.voiceDesigned', { name: voice.name }))
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setDesigning(false)
    }
  }

  /** V4: la descripción sale del Soul de quien habla en las llamadas; el usuario la edita. */
  async function suggestVoice() {
    setSuggesting(true)
    try {
      const { description } = await voiceApi.suggest(lang)
      setDesign((current) => ({ ...current, description }))
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setSuggesting(false)
    }
  }

  function saveCap() {
    if (!settings) return
    const text = cap.trim().replace(',', '.')
    const value = text === '' ? null : Number(text)
    if (value !== null && (!Number.isFinite(value) || value <= 0)) {
      toast.error(t('conversation.capInvalid'))
      setCap(settings.daily_cap_usd === null ? '' : String(settings.daily_cap_usd))
      return
    }
    if (value !== settings.daily_cap_usd) void save({ daily_cap_usd: value })
  }

  if (supported === false) {
    return (
      <Section title={t('settings.nav.conversation')} desc={t('conversation.unsupported')}>
        <span data-testid="conversation-unsupported" />
      </Section>
    )
  }
  if (!settings) return null
  const layer = layers.find((item) => item.id === settings.layer) ?? layers[0]
  const connections = (layer?.connections ?? []) as Array<{ id: string; name: string }>
  const price = layer?.price_per_minute as { active?: number; standby?: number } | undefined
  const currentVoice = voiceKey(settings.voice)
  const designed = typeof settings.voice !== 'string'
  const brain = settings.brain_model_id ? models.find((model) => model.id === settings.brain_model_id) ?? null : null
  const providerOf = (id: string) => providers.find((provider) => provider.id === id)

  const layerOptions: SelectOption[] = layers.map((item) => ({
    value: item.id,
    label: item.name,
    icon: <LayerLogo product={item.product} />,
  }))
  const connectionOptions: SelectOption[] = connections.map((connection) => {
    const record = providerOf(connection.id)
    return {
      value: connection.id,
      label: connection.name,
      icon: <ProviderLogo productId={record?.product_id ?? layer?.product} alias={record?.alias} endpoint={record?.endpoint} size={15} />,
      detail: record?.account_hint ?? undefined,
    }
  })
  const voiceOptions: SelectOption[] = [
    ...Object.entries(layer?.voices ?? {}).flatMap(([language, names]) =>
      names.map((name) => ({ value: name, label: name, detail: t(language === 'es' ? 'conversation.voicesEs' : 'conversation.voicesEn') })),
    ),
    ...(designed ? [{ value: `${DESIGNED}${currentVoice}`, label: t('conversation.designedVoice', { id: currentVoice }), detail: t('conversation.designedDetail') }] : []),
  ]
  const idleOptions: SelectOption[] = [...new Set([...IDLE_CHOICES, settings.idle_hangup_seconds])]
    .sort((a, b) => a - b)
    .map((seconds) => ({
      value: String(seconds),
      label: seconds < 120 ? t('conversation.seconds', { n: seconds }) : t('conversation.minutes', { n: Math.round(seconds / 60) }),
    }))
  const wakeOptions: SelectOption[] = WAKE_LEVELS.map((level) => ({
    value: level.value,
    label: t(`conversation.wake.level.${level.value}`),
    detail: t(`conversation.wake.level.${level.value}Detail`),
  }))
  const languageOptions: SelectOption<VoiceSettings['language']>[] = [
    { value: 'app', label: t('conversation.languageApp') },
    { value: 'es', label: 'Español' },
    { value: 'en', label: 'English' },
  ]

  return (
    <div className="space-y-6" data-testid="conversation-settings">
      <Section title={t('settings.nav.conversation')} desc={t('conversation.desc')}>
        <Row
          title={t('conversation.enabled')}
          desc={t('conversation.enabledDesc')}
          control={<Switch checked={settings.enabled} onCheckedChange={(enabled) => void save({ enabled })} aria-label={t('conversation.enabled')} data-testid="conversation-enabled" />}
        />
        {usage && <p className="text-xs text-[var(--text-subtle)]" data-testid="conversation-usage">{t('conversation.spentToday', { spent: usd(usage.spent_today_usd) })}</p>}
      </Section>

      <Section title={t('conversation.layer')} desc={t('conversation.layerDesc')}>
        <div>
          <Select id="conversation-layer" value={settings.layer} options={layerOptions} onChange={(value) => void save({ layer: value })} label={t('conversation.layer')} />
          {price?.active !== undefined && (
            <p className="mt-1.5 text-xs text-[var(--text-subtle)]" data-testid="conversation-price">
              {price.active === price.standby
                ? t('conversation.priceFlat', { active: usd(price.active) })
                : t('conversation.price', { active: usd(price.active), standby: usd(price.standby ?? 0) })}
            </p>
          )}
        </div>
        {layer?.own_key ? (
          <LayerKey
            layer={layer.id}
            product={layer.name}
            saved={connections.length > 0}
            onChanged={() => {
              void load()
              void useConversationAvailability.getState().refresh()
            }}
          />
        ) : (
        <div>
          <label className={labelClass} htmlFor="conversation-connection">{t('conversation.connection')}</label>
          {connections.length === 0 ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[var(--line-2)] px-3 py-2.5" data-testid="conversation-no-connection">
              <span className="text-xs text-[var(--text-muted)]">{t('conversation.noConnection')}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => goSettings('providers')}>
                <Plus size={13} aria-hidden="true" /> {t('conversation.addConnection')}
              </button>
            </div>
          ) : (
            <Select
              id="conversation-connection"
              value={settings.provider_id}
              options={connectionOptions}
              placeholder={t('conversation.chooseConnection')}
              onChange={(value) => void save({ provider_id: value })}
              testId="conversation-connection"
            />
          )}
          <p className="mt-1.5 text-xs text-[var(--text-subtle)]">{t('conversation.connectionDesc')}</p>
        </div>
        )}
        {(layer?.models.length ?? 0) > 1 && (
          <div>
            <label className={labelClass} htmlFor="conversation-model">{t('conversation.model')}</label>
            <Select id="conversation-model" value={settings.model} options={(layer?.models ?? []).map((model) => ({ value: model, label: model }))} onChange={(value) => void save({ model: value })} />
          </div>
        )}
      </Section>

      <Section title={t('conversation.voice')} desc={t('conversation.voiceDesc')}>
        {layer?.account_voices ? (
          <AccountVoices layer={layer.id} product={layer.name} value={settings.voice} enabled={connections.length > 0} onChange={(voice) => void save({ voice })} />
        ) : (
        <Select
          id="conversation-voice"
          value={designed ? `${DESIGNED}${currentVoice}` : currentVoice}
          options={voiceOptions}
          label={t('conversation.voice')}
          onChange={(value) => {
            const voice: VoiceChoice = value.startsWith(DESIGNED) ? { id: value.slice(DESIGNED.length) } : value
            void save({ voice })
          }}
          testId="conversation-voice"
        />
        )}
        {layer?.designed_voices && (
          <details className="conversation-design" data-testid="conversation-design">
            <summary className="conversation-design-summary">
              <Wand2 size={13} aria-hidden="true" /> {t('conversation.designTitle')}
            </summary>
            <div className="mt-3 space-y-3">
              <p className="text-xs text-[var(--text-subtle)]">{t('conversation.designDesc')}</p>
              <div>
                <label className={labelClass} htmlFor="conversation-design-name">{t('conversation.designName')}</label>
                <input id="conversation-design-name" className="field-input" value={design.name} maxLength={80} onChange={(event) => setDesign((current) => ({ ...current, name: event.target.value }))} />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className={labelClass} htmlFor="conversation-design-description">{t('conversation.designDescription')}</label>
                  <button type="button" className="btn btn-quiet btn-sm" disabled={suggesting} onClick={() => void suggestVoice()} data-testid="conversation-design-suggest">
                    <Sparkles size={13} aria-hidden="true" /> {suggesting ? t('conversation.designSuggesting') : t('conversation.designSuggest')}
                  </button>
                </div>
                <textarea
                  id="conversation-design-description"
                  className="field-input conversation-design-text"
                  placeholder={t('conversation.designPlaceholder')}
                  value={design.description}
                  maxLength={2000}
                  rows={3}
                  onChange={(event) => setDesign((current) => ({ ...current, description: event.target.value }))}
                />
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={designing || !design.name.trim() || !design.description.trim() || !settings.provider_id}
                onClick={() => void createVoice()}
              >
                <Wand2 size={13} aria-hidden="true" /> {designing ? t('conversation.designing') : t('conversation.designCreate')}
              </button>
            </div>
          </details>
        )}
      </Section>

      {settings.notes && notesCatalog && (
        <VoiceNotesSettings
          notes={settings.notes as VoiceNotes}
          catalog={notesCatalog}
          layers={layers}
          conversationLayer={settings.layer}
          lang={lang}
          onSave={(notes) => save({ notes })}
          onKeyChanged={() => {
            void load()
            void useConversationAvailability.getState().refresh()
          }}
        />
      )}

      <Section title={t('conversation.brain')} desc={t('conversation.brainDesc')}>
        <div className="conversation-brain-row" data-testid="conversation-brain">
          <div className="conversation-brain-field">
            <ModelPicker
              models={models}
              providers={providers}
              activeAlias={brain?.alias ?? null}
              activeModel={brain}
              missingLabel={settings.brain_model_id ? t('conversation.brainMissing') : t('conversation.brainChat')}
              onUseModel={(model) => void save({ brain_model_id: model.id })}
              onDiscoverModels={() => {}}
              onOpenProviders={() => goSettings('providers')}
            />
          </div>
          {brain && (
            <EffortPicker
              value={(settings.brain_reasoning ?? 'off') as ReasoningEffort}
              capabilities={brain.capabilities}
              onChange={(level) => void save({ brain_reasoning: level === 'off' ? null : level })}
            />
          )}
          {settings.brain_model_id && (
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => void save({ brain_model_id: null, brain_reasoning: null })}>
              <RotateCcw size={13} aria-hidden="true" /> {t('conversation.brainUseChat')}
            </button>
          )}
        </div>
      </Section>

      <Section title={t('conversation.duringCall')}>
        <Row
          title={t('conversation.spokenApprovals')}
          desc={t('conversation.spokenApprovalsDesc')}
          control={<Switch checked={settings.spoken_approvals} onCheckedChange={(spoken_approvals) => void save({ spoken_approvals })} aria-label={t('conversation.spokenApprovals')} />}
        />
        <Row
          title={t('conversation.idle')}
          desc={t('conversation.idleDesc')}
          control={<Select id="conversation-idle" value={String(settings.idle_hangup_seconds)} options={idleOptions} label={t('conversation.idle')} onChange={(value) => void save({ idle_hangup_seconds: Number(value) })} className="conversation-control" />}
        />
        <Row
          title={t('conversation.cap')}
          desc={t('conversation.capDesc')}
          control={
            <input
              id="conversation-cap"
              aria-label={t('conversation.cap')}
              inputMode="decimal"
              className="field-input conversation-control"
              value={cap}
              placeholder={t('conversation.noCap')}
              onChange={(event) => setCap(event.target.value)}
              onBlur={saveCap}
              onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
            />
          }
        />
        <Row
          title={t('conversation.language')}
          desc={t('conversation.languageDesc')}
          control={<Select id="conversation-language" value={settings.language} options={languageOptions} label={t('conversation.language')} onChange={(language) => void save({ language })} className="conversation-control" />}
        />
      </Section>

      <Section title={t('conversation.wake.title')}>
        <Row
          title={t('conversation.wake.enable')}
          desc={t('conversation.wake.enableDesc')}
          control={<Switch checked={settings.wake_enabled} onCheckedChange={(wake_enabled) => void save({ wake_enabled })} aria-label={t('conversation.wake.enable')} data-testid="conversation-wake" />}
        />
        {settings.wake_enabled && (
          <Row
            title={t('conversation.wake.sensitivity')}
            desc={t('conversation.wake.sensitivityDesc')}
            control={
              <Select
                id="conversation-wake-level"
                value={wakeLevel(settings.wake_threshold)}
                options={wakeOptions}
                label={t('conversation.wake.sensitivity')}
                onChange={(value) => void save({ wake_threshold: WAKE_LEVELS.find((level) => level.value === value)?.threshold ?? 0.9 })}
                className="conversation-control"
              />
            }
          />
        )}
        {settings.wake_enabled && wakeError && <p className="text-xs text-[var(--danger)]" role="alert">{t('conversation.wake.failed', { reason: wakeError })}</p>}
      </Section>

      <p className="text-xs text-[var(--text-subtle)]">{t('conversation.privacy')}</p>
    </div>
  )
}
