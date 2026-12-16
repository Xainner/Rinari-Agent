import { useCallback, useEffect, useState } from 'react'
import { AudioLines, Plus, Wand2 } from 'lucide-react'
import { toast } from 'sonner'
import { Switch } from '../../components/ui/switch'
import { useI18n } from '../../i18n'
import { platform } from '../../platform'
import { commandMessage, type ModelSummary } from '../../services/engine'
import { useUIStore } from '../../stores/ui'
import type { VoiceLayer, VoiceSettings } from '../../types/protocol.generated'
import { voiceApi, voiceKey, type VoiceChoice, type VoiceUsage } from './api'
import { useConversationAvailability } from './availability'

const field = 'mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-sm text-[var(--text)]'
const card = 'settings-card p-4'

/** Los segundos de «colgar sola» que se ofrecen; el Engine acepta de 30 a 3600. */
const IDLE_CHOICES = [60, 120, 300, 600]

const usd = (value: number) => `US$${value.toFixed(2)}`

/**
 * Ajustes › Conversación (idea-conversacion.md §6). Todo lo define el
 * usuario: la capa de voz y su conexión, la voz, el cerebro, las aprobaciones
 * habladas, cuándo cuelga y el tope de gasto. Las llaves viven en Proveedores.
 */
export default function ConversationSettings({ models }: { models: ModelSummary[] }) {
  const { t } = useI18n()
  const goSettings = useUIStore((s) => s.goSettings)
  const [supported, setSupported] = useState<boolean | null>(null)
  const [settings, setSettings] = useState<VoiceSettings | null>(null)
  const [layers, setLayers] = useState<VoiceLayer[]>([])
  const [usage, setUsage] = useState<VoiceUsage | null>(null)
  const [cap, setCap] = useState('')
  const [designing, setDesigning] = useState(false)
  const [design, setDesign] = useState({ name: '', description: '' })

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
      // Los botones de llamada aparecen o se van con estos ajustes.
      void useConversationAvailability.getState().refresh()
      setCap(next.daily_cap_usd === null ? '' : String(next.daily_cap_usd))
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

  if (supported === false) return <p className="text-sm text-[var(--text-muted)]" data-testid="conversation-unsupported">{t('conversation.unsupported')}</p>
  if (!settings) return null
  const layer = layers.find((item) => item.id === settings.layer) ?? layers[0]
  const connections = (layer?.connections ?? []) as Array<{ id: string; name: string }>
  const price = layer?.price_per_minute as { active?: number; standby?: number } | undefined
  const currentVoice = voiceKey(settings.voice)
  const designed = typeof settings.voice !== 'string'
  const voices = layer?.voices ?? {}
  const brainModels = models.filter((model) => model.saved !== false)

  return (
    <section className="space-y-4" data-testid="conversation-settings">
      <div>
        <h2 className="flex items-center gap-2 font-display text-lg font-bold text-[var(--text)]">
          <AudioLines size={17} aria-hidden="true" /> {t('settings.nav.conversation')}
        </h2>
        <p className="mt-1 text-sm text-[var(--text-muted)]">{t('conversation.desc')}</p>
      </div>

      <label className={`${card} flex items-center justify-between gap-4`}>
        <span className="min-w-0">
          <span className="block text-sm font-medium text-[var(--text)]">{t('conversation.enabled')}</span>
          <span className="mt-0.5 block text-xs text-[var(--text-subtle)]">{t('conversation.enabledDesc')}</span>
        </span>
        <Switch checked={settings.enabled} onCheckedChange={(enabled) => void save({ enabled })} aria-label={t('conversation.enabled')} data-testid="conversation-enabled" />
      </label>

      <div className={card}>
        <h3 className="text-sm font-semibold text-[var(--text)]">{t('conversation.layer')}</h3>
        <p className="mt-1 text-xs text-[var(--text-subtle)]">{t('conversation.layerDesc')}</p>
        <select id="conversation-layer" aria-label={t('conversation.layer')} value={settings.layer} onChange={(event) => void save({ layer: event.target.value })} className={field}>
          {layers.map((item) => (
            <option key={item.id} value={item.id}>{item.name}</option>
          ))}
        </select>
        {price?.active !== undefined && (
          <p className="mt-2 text-xs text-[var(--text-subtle)]" data-testid="conversation-price">
            {t('conversation.price', { active: usd(price.active), standby: usd(price.standby ?? 0) })}
          </p>
        )}

        <label className="mt-4 block text-sm font-semibold text-[var(--text)]" htmlFor="conversation-connection">{t('conversation.connection')}</label>
        <p className="mt-1 text-xs text-[var(--text-subtle)]">{t('conversation.connectionDesc')}</p>
        {connections.length === 0 ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[var(--border)] px-3 py-2" data-testid="conversation-no-connection">
            <span className="text-xs text-[var(--text-muted)]">{t('conversation.noConnection')}</span>
            <button type="button" onClick={() => goSettings('providers')} className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2 py-1 text-xs font-semibold hover:bg-[var(--bg-hover)]">
              <Plus size={12} aria-hidden="true" /> {t('conversation.addConnection')}
            </button>
          </div>
        ) : (
          <select id="conversation-connection" value={settings.provider_id ?? ''} onChange={(event) => void save({ provider_id: event.target.value || null })} className={field}>
            <option value="">{t('conversation.chooseConnection')}</option>
            {connections.map((connection) => (
              <option key={connection.id} value={connection.id}>{connection.name}</option>
            ))}
          </select>
        )}

        <label className="mt-4 block text-sm font-semibold text-[var(--text)]" htmlFor="conversation-model">{t('conversation.model')}</label>
        <select id="conversation-model" value={settings.model} onChange={(event) => void save({ model: event.target.value })} className={field}>
          {(layer?.models ?? [settings.model]).map((model) => (
            <option key={model} value={model}>{model}</option>
          ))}
        </select>
      </div>

      <div className={card}>
        <label className="block text-sm font-semibold text-[var(--text)]" htmlFor="conversation-voice">{t('conversation.voice')}</label>
        <p className="mt-1 text-xs text-[var(--text-subtle)]">{t('conversation.voiceDesc')}</p>
        <select
          id="conversation-voice"
          value={designed ? `designed:${currentVoice}` : currentVoice}
          onChange={(event) => {
            const value = event.target.value
            const voice: VoiceChoice = value.startsWith('designed:') ? { id: value.slice('designed:'.length) } : value
            void save({ voice })
          }}
          className={field}
        >
          {Object.entries(voices).map(([language, names]) => (
            <optgroup key={language} label={t(language === 'es' ? 'conversation.voicesEs' : 'conversation.voicesEn')}>
              {names.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </optgroup>
          ))}
          {designed && <option value={`designed:${currentVoice}`}>{t('conversation.designedVoice', { id: currentVoice })}</option>}
        </select>
        {layer?.designed_voices && (
          <details className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-2" data-testid="conversation-design">
            <summary className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
              <Wand2 size={12} aria-hidden="true" /> {t('conversation.designTitle')}
            </summary>
            <p className="mt-2 text-xs text-[var(--text-subtle)]">{t('conversation.designDesc')}</p>
            <input
              aria-label={t('conversation.designName')}
              placeholder={t('conversation.designName')}
              value={design.name}
              maxLength={80}
              onChange={(event) => setDesign((current) => ({ ...current, name: event.target.value }))}
              className={field}
            />
            <textarea
              aria-label={t('conversation.designDescription')}
              placeholder={t('conversation.designPlaceholder')}
              value={design.description}
              maxLength={2000}
              rows={3}
              onChange={(event) => setDesign((current) => ({ ...current, description: event.target.value }))}
              className={field}
            />
            <button
              type="button"
              disabled={designing || !design.name.trim() || !design.description.trim() || !settings.provider_id}
              onClick={() => void createVoice()}
              className="mt-2 inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2 py-1 text-xs font-semibold hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              <Wand2 size={12} aria-hidden="true" /> {designing ? t('conversation.designing') : t('conversation.designCreate')}
            </button>
          </details>
        )}
      </div>

      <div className={card}>
        <label className="block text-sm font-semibold text-[var(--text)]" htmlFor="conversation-brain">{t('conversation.brain')}</label>
        <p className="mt-1 text-xs text-[var(--text-subtle)]">{t('conversation.brainDesc')}</p>
        <select id="conversation-brain" value={settings.brain_model_id ?? ''} onChange={(event) => void save({ brain_model_id: event.target.value || null })} className={field}>
          <option value="">{t('conversation.brainChat')}</option>
          {brainModels.map((model) => (
            <option key={model.id} value={model.id}>{model.alias}{model.provider ? ` · ${model.provider}` : ''}</option>
          ))}
        </select>
      </div>

      <label className={`${card} flex items-center justify-between gap-4`}>
        <span className="min-w-0">
          <span className="block text-sm font-medium text-[var(--text)]">{t('conversation.spokenApprovals')}</span>
          <span className="mt-0.5 block text-xs text-[var(--text-subtle)]">{t('conversation.spokenApprovalsDesc')}</span>
        </span>
        <Switch checked={settings.spoken_approvals} onCheckedChange={(spoken_approvals) => void save({ spoken_approvals })} aria-label={t('conversation.spokenApprovals')} />
      </label>

      <div className={card}>
        <label className="block text-sm font-semibold text-[var(--text)]" htmlFor="conversation-idle">{t('conversation.idle')}</label>
        <p className="mt-1 text-xs text-[var(--text-subtle)]">{t('conversation.idleDesc')}</p>
        <select id="conversation-idle" value={settings.idle_hangup_seconds} onChange={(event) => void save({ idle_hangup_seconds: Number(event.target.value) })} className={field}>
          {[...new Set([...IDLE_CHOICES, settings.idle_hangup_seconds])].sort((a, b) => a - b).map((seconds) => (
            <option key={seconds} value={seconds}>{seconds < 120 ? t('conversation.seconds', { n: seconds }) : t('conversation.minutes', { n: Math.round(seconds / 60) })}</option>
          ))}
        </select>

        <label className="mt-4 block text-sm font-semibold text-[var(--text)]" htmlFor="conversation-cap">{t('conversation.cap')}</label>
        <p className="mt-1 text-xs text-[var(--text-subtle)]">{t('conversation.capDesc')}</p>
        <input
          id="conversation-cap"
          inputMode="decimal"
          value={cap}
          placeholder={t('conversation.noCap')}
          onChange={(event) => setCap(event.target.value)}
          onBlur={() => {
            const text = cap.trim().replace(',', '.')
            const value = text === '' ? null : Number(text)
            if (value !== null && (!Number.isFinite(value) || value <= 0)) {
              toast.error(t('conversation.capInvalid'))
              setCap(settings.daily_cap_usd === null ? '' : String(settings.daily_cap_usd))
              return
            }
            if (value !== settings.daily_cap_usd) void save({ daily_cap_usd: value })
          }}
          className={field}
        />
        {usage && (
          <p className="mt-2 text-xs text-[var(--text-subtle)]" data-testid="conversation-usage">
            {t('conversation.spentToday', { spent: usd(usage.spent_today_usd) })}
          </p>
        )}

        <label className="mt-4 block text-sm font-semibold text-[var(--text)]" htmlFor="conversation-language">{t('conversation.language')}</label>
        <select id="conversation-language" value={settings.language} onChange={(event) => void save({ language: event.target.value as VoiceSettings['language'] })} className={field}>
          <option value="app">{t('conversation.languageApp')}</option>
          <option value="es">Español</option>
          <option value="en">English</option>
        </select>
      </div>

      <p className="text-xs text-[var(--text-subtle)]">{t('conversation.privacy')}</p>
    </section>
  )
}
