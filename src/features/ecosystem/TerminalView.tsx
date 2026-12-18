import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n'
import { Row, Section } from '../../components/settings/parts'
import { Select } from '../../components/ui/select'
import { engineApi, type PtyShell } from '../../services/engine'
import { useEngineData } from '../engine/EngineContext'
import { TERMINAL_FONT_SIZES, useTerminalPrefs } from '../terminal/terminalStore'

/**
 * Ajustes > Terminal: el shell con el que se abre una terminal nueva y el
 * tamaño de letra. Los shells los detecta el Engine (`pty.shells`); la
 * preferencia es de este escritorio.
 */
export default function TerminalView() {
  const { t } = useI18n()
  const data = useEngineData()
  const enabled = data.status?.capabilities.desktop_terminal_v1 === true
  const prefs = useTerminalPrefs((state) => state.prefs)
  const setPrefs = useTerminalPrefs((state) => state.setPrefs)
  const [shells, setShells] = useState<PtyShell[]>([])
  const [supported, setSupported] = useState(true)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    engineApi
      .ptyShells()
      .then((result) => {
        if (cancelled) return
        setShells(result.shells)
        setSupported(result.supported)
      })
      .catch(() => {
        if (!cancelled) setSupported(false)
      })
    return () => {
      cancelled = true
    }
  }, [enabled])

  return (
    <div className="space-y-4">
      <h2 className="font-display text-lg font-bold text-[var(--text)]">{t('terminal.title')}</h2>
      {!enabled || !supported ? (
        <Section title={t('terminal.status')}>
          <p className="text-sm text-[var(--text-muted)]">{enabled ? t('terminal.unsupported') : t('terminal.unavailable')}</p>
        </Section>
      ) : (
        <Section title={t('terminal.settings')} desc={t('terminal.settingsHint')}>
          <Row
            title={t('terminal.shell')}
            desc={t('terminal.shellHint')}
            control={
              <Select
                className="w-56"
                label={t('terminal.shell')}
                value={shells.some((shell) => shell.id === prefs.shellId) ? prefs.shellId : ''}
                onChange={(shellId) => setPrefs({ shellId })}
                options={[
                  { value: '', label: t('terminal.shellDefault', { name: shells[0]?.label ?? '—' }) },
                  ...shells.map((shell) => ({ value: shell.id, label: shell.label })),
                ]}
              />
            }
          />
          <Row
            title={t('terminal.fontSize')}
            control={
              <Select
                className="w-28"
                label={t('terminal.fontSize')}
                value={String(prefs.fontSize)}
                onChange={(size) => setPrefs({ fontSize: Number(size) })}
                options={TERMINAL_FONT_SIZES.map((size) => ({ value: String(size), label: `${size} px` }))}
              />
            }
          />
        </Section>
      )}
    </div>
  )
}
