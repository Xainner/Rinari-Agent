import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { toast } from 'sonner'
import { labelClass } from '../../components/settings/parts'
import { useI18n } from '../../i18n'
import { commandMessage } from '../../services/engine'
import { voiceApi } from './api'

/**
 * La llave de una capa que no es proveedor de modelos (ElevenLabs): se guarda
 * aquí, en el almacén de credenciales del Engine, y nunca vuelve a la app.
 */
export default function LayerKey({ layer, product, saved, onChanged }: { layer: string; product: string; saved: boolean; onChanged: () => void }) {
  const { t } = useI18n()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)

  async function store() {
    const key = value.trim()
    if (!key) return
    setBusy(true)
    try {
      await voiceApi.setKey(layer, key)
      setValue('')
      setEditing(false)
      toast.success(t('conversation.keySavedToast'))
      onChanged()
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    setBusy(true)
    try {
      await voiceApi.clearKey(layer)
      toast.success(t('conversation.keyClearedToast'))
      onChanged()
    } catch (err) {
      toast.error(commandMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-testid="conversation-layer-key">
      <label className={labelClass} htmlFor="conversation-key-input">{t('conversation.keyLabel', { product })}</label>
      {saved && !editing ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--line-2)] px-3 py-2" data-testid="conversation-key-saved">
          <KeyRound size={14} aria-hidden="true" className="text-[var(--text-muted)]" />
          <span className="flex-1 text-xs text-[var(--text-muted)]">{t('conversation.keySaved')}</span>
          <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => setEditing(true)}>{t('conversation.keyChange')}</button>
          <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => void remove()} data-testid="conversation-key-clear">{t('conversation.keyClear')}</button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <input
            id="conversation-key-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            className="field-input flex-1"
            value={value}
            maxLength={512}
            placeholder={t('conversation.keyPlaceholder', { product })}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') void store() }}
            data-testid="conversation-key-input"
          />
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !value.trim()} onClick={() => void store()} data-testid="conversation-key-save">
            {t('conversation.keySave')}
          </button>
          {saved && (
            <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => { setEditing(false); setValue('') }}>
              {t('common.cancel')}
            </button>
          )}
        </div>
      )}
      <p className="mt-1.5 text-xs text-[var(--text-subtle)]">{t('conversation.keyDesc', { product })}</p>
    </div>
  )
}
