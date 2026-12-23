import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { Download, LoaderCircle, Mic, Square } from 'lucide-react'
import { toast } from 'sonner'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { useI18n, type I18nKey } from '../../i18n'
import { commandMessage, engineApi, type SpeechStatus } from '../../services/engine'
import { useUIStore } from '../../stores/ui'
import { formatSize, useSpeechModelEvents } from './DictationSettings'
import { useDictation } from './useDictation'
import { ProgressBar } from '../../components/ui/progress-bar'

const ERROR_KEYS: Record<string, I18nKey> = {
  MIC_DENIED: 'dictation.error.micDenied',
  MIC_MISSING: 'dictation.error.micMissing',
  EMPTY: 'dictation.error.empty',
  TOO_LONG: 'dictation.error.tooLong',
  TIMEOUT: 'dictation.error.timeout',
  NOT_INSTALLED: 'dictation.noBinary',
  MODEL_MISSING: 'dictation.error.modelMissing',
}

/**
 * Barras del micrófono: las últimas muestras del nivel real de entrada. Si no
 * llega audio, se quedan planas; no hay una animación que finja escuchar.
 */
function LevelBars({ level }: { level: number }) {
  const [history, setHistory] = useState<number[]>(() => Array(9).fill(0))
  useEffect(() => { setHistory((previous) => [...previous.slice(1), level]) }, [level])
  return (
    <span className="dictation-bars" aria-hidden="true">
      {history.map((value, index) => <i key={index} style={{ height: `${Math.round(3 + Math.min(1, value * 6) * 15)}px` }} />)}
    </span>
  )
}

/**
 * Micrófono del composer. Clic para empezar y clic para terminar, o mantener
 * Ctrl+Espacio en el texto. Lo dicho se inserta en el cursor; el composer
 * decide si se envía (ajuste «enviar al terminar», apagado por defecto).
 * `engine`: el entorno de la conversación, si no es el que está en uso; lo que
 * se dicta en un panel de este equipo no va al servidor que esté abierto.
 */
export default function DictationButton({
  textareaRef,
  engine,
  disabled,
  onText,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>
  engine?: string
  disabled?: boolean
  onText: (text: string) => void
}) {
  const { t, lang } = useI18n()
  const goSettings = useUIStore((s) => s.goSettings)
  // What an environment said is of that one: another one is asked again.
  const [said, setSaid] = useState<{ engine?: string; status: SpeechStatus } | null>(null)
  const status = said && said.engine === engine ? said.status : null
  const [setupOpen, setSetupOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const refresh = useCallback(async () => {
    try {
      const next = await engineApi.speechStatus(engine)
      setSaid({ engine, status: next })
      return next
    } catch {
      setSaid(null)
      return null
    }
  }, [engine])
  const progress = useSpeechModelEvents(refresh)

  const dictation = useDictation({
    language: status?.language || lang,
    engine,
    onText,
    onError: (code) => toast.error(ERROR_KEYS[code] ? t(ERROR_KEYS[code]) : t('dictation.error.generic')),
  })

  /** Only start when the Engine can transcribe; otherwise say what is missing. */
  const begin = useCallback(async () => {
    const current = status?.ready ? status : await refresh()
    if (!current?.ready) {
      setSetupOpen(true)
      return
    }
    void dictation.start()
  }, [dictation, refresh, status])

  const toggle = () => {
    if (dictation.state === 'recording' || dictation.state === 'starting') void dictation.stop()
    else if (dictation.state === 'idle') void begin()
  }

  // Hold Ctrl+Space in the message box to talk; release to transcribe.
  const holding = useRef(false)
  useEffect(() => {
    const box = textareaRef.current
    if (!box || disabled) return
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || !(event.ctrlKey || event.metaKey) || event.repeat) return
      event.preventDefault()
      if (holding.current) return
      holding.current = true
      void begin()
    }
    const up = (event: KeyboardEvent) => {
      if (!holding.current) return
      if (event.code === 'Space' || event.key === 'Control' || event.key === 'Meta') {
        holding.current = false
        void dictation.stop()
      }
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && (dictation.state === 'recording' || dictation.state === 'starting')) {
        event.preventDefault()
        // Escape here only cancels the dictation (not the turn nor a dialog).
        event.stopPropagation()
        holding.current = false
        dictation.cancel()
      }
    }
    box.addEventListener('keydown', down)
    // On the window, not the textarea: a click on the mic moves the focus to the button.
    window.addEventListener('keydown', escape, true)
    window.addEventListener('keyup', up)
    return () => {
      box.removeEventListener('keydown', down)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('keyup', up)
    }
  }, [begin, dictation, disabled, textareaRef])

  useEffect(() => {
    if (dictation.state !== 'recording') return
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [dictation.state])

  async function download() {
    if (!status) return
    try {
      await engineApi.speechModelDownload(status.model, engine)
      setSaid({ engine, status: { ...status, downloading: [...(status.downloading ?? []), status.model] } })
    } catch (err) {
      toast.error(commandMessage(err))
    }
  }

  const recording = dictation.state === 'recording'
  const busy = dictation.state === 'starting' || dictation.state === 'transcribing'
  const seconds = recording && dictation.startedAt ? Math.max(0, Math.floor((now - dictation.startedAt) / 1000)) : 0
  const model = status?.models.find((m) => m.id === status.model)
  const share = status ? progress[status.model] : undefined
  const downloadingModel = Boolean(status && (share !== undefined || status.downloading?.includes(status.model)))
  const label = recording
    ? t('dictation.stop')
    : dictation.state === 'transcribing'
      ? t('dictation.transcribing')
      : t('dictation.start')

  return (
    <Popover open={setupOpen} onOpenChange={setSetupOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="dictation-button"
          data-state={dictation.state}
          disabled={disabled || dictation.state === 'transcribing'}
          aria-label={label}
          aria-pressed={recording}
          title={`${label} (Ctrl+Espacio)`}
          onClick={(event) => {
            // The popover opens only when something is missing, never on a plain click.
            event.preventDefault()
            toggle()
          }}
          className={`composer-chip ${recording ? 'dictation-live' : 'composer-chip-icon'}`}
        >
          {busy ? (
            <LoaderCircle size={15} aria-hidden="true" className="motion-safe:animate-spin" />
          ) : recording ? (
            <Square size={13} aria-hidden="true" />
          ) : (
            <Mic size={15} aria-hidden="true" />
          )}
          {recording && (
            <>
              <LevelBars level={dictation.level} />
              <span className="text-[11px] tabular-nums">{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</span>
            </>
          )}
          <span className="sr-only" aria-live="polite">{recording ? t('dictation.listening') : dictation.state === 'transcribing' ? t('dictation.transcribing') : ''}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 space-y-2 p-3 text-sm" data-testid="dictation-setup">
        {!status ? (
          <p className="text-[var(--text-muted)]">{t('dictation.unavailable')}</p>
        ) : !status.binary_found ? (
          <p className="text-[var(--text-muted)]">{t(status.from_source ? 'dictation.noBinarySource' : 'dictation.noBinary')}</p>
        ) : (
          <>
            <p className="font-medium text-[var(--text)]">{t('dictation.setupTitle')}</p>
            <p className="text-xs text-[var(--text-muted)]">
              {t('dictation.setupBody', { model: status.model, size: model ? formatSize(model.size) : '' })}
            </p>
            {downloadingModel ? (
              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <ProgressBar value={share} label={t('dictation.downloading', { model: status.model })} className="flex-1" />
                {share !== undefined ? `${Math.round(share * 100)}%` : t('dictation.starting')}
              </div>
            ) : (
              <button type="button" onClick={() => void download()} className="btn btn-primary btn-sm inline-flex items-center gap-1.5">
                <Download size={12} aria-hidden="true" /> {t('dictation.downloadSize', { size: model ? formatSize(model.size) : '' })}
              </button>
            )}
          </>
        )}
        <button type="button" onClick={() => { setSetupOpen(false); goSettings('dictation', engine) }} className="block text-xs text-[var(--accent)] hover:underline">
          {t('dictation.openSettings')}
        </button>
      </PopoverContent>
    </Popover>
  )
}
