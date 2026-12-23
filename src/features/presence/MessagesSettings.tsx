import { Globe, LogIn, Plug, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useI18n, type I18nKey } from '../../i18n'
import { Row, Section } from '../../components/settings/parts'
import { Select } from '../../components/ui/select'
import { Switch } from '../../components/ui/switch'
import { useConfirm } from '../../components/ui/useConfirm'
import {
  commandMessage,
  engineApi,
  type McpServer,
  type PresenceMessageInbox,
  type PresenceMessageRule,
  type PresenceMessages,
} from '../../services/engine'
import { usePresenceStore, type PresenceMessagesChange } from '../../stores/presence'

type Mode = PresenceMessageRule['mode']
type Every = NonNullable<PresenceMessageInbox['every_minutes']>

const MODES: Mode[] = ['nothing', 'notify', 'propose', 'auto']
const EVERY: Every[] = [5, 10, 15, 30, 60]
const IN_ROW = [1, 2, 3, 5, 10] as const

/**
 * Ajustes → Presencia → Mensajes (plan 0.4.6 §11.2, «Rinari atiende tus
 * mensajes»): las bandejas que vigila, las reglas por persona o grupo, qué
 * hace con quien no tiene regla y cuántas respuestas suyas seguidas recibe
 * una persona. Las listas se guardan enteras.
 */
export default function MessagesSettings() {
  const { t, lang } = useI18n()
  const messages = usePresenceStore((state) => state.messages)
  const setMessages = usePresenceStore((state) => state.setMessages)
  const [saving, setSaving] = useState(false)
  const [adding, setAdding] = useState<'inbox' | 'rule' | null>(null)
  const { ask, dialog } = useConfirm()
  if (!messages) return null

  const save = async (change: PresenceMessagesChange) => {
    setSaving(true)
    try {
      await setMessages(change)
      return true
    } catch (err) {
      toast.error(commandMessage(err))
      return false
    } finally {
      setSaving(false)
    }
  }

  const inboxName = (id: string | null) =>
    id === null ? t('presence.messages.allInboxes') : messages.inboxes.find((inbox) => inbox.id === id)?.name ?? '—'

  const removeInbox = async (inbox: PresenceMessageInbox) => {
    const yes = await ask({
      title: t('presence.messages.removeInbox', { name: inbox.name }),
      body: t('presence.messages.removeInboxConfirm'),
      confirmLabel: t('presence.messages.remove'),
      cancelLabel: t('presence.messages.cancel'),
    })
    if (yes) await save({ inboxes: messages.inboxes.filter((item) => item.id !== inbox.id) })
  }

  const untilText = (iso: string) => {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return iso
    return t('presence.messages.untilAt', { when: date.toLocaleString(lang === 'es' ? 'es' : 'en', { dateStyle: 'medium', timeStyle: 'short' }) })
  }

  return (
    <Section title={t('presence.messages.title')} desc={t('presence.messages.desc')}>
      <div className="space-y-5" data-testid="presence-messages-settings">
        <div className="space-y-2">
          <p className="field-label">{t('presence.messages.inboxes')}</p>
          {messages.inboxes.length === 0 && <p className="field-hint">{t('presence.messages.inboxesEmpty')}</p>}
          {messages.inboxes.map((inbox) => (
            <div key={inbox.id} className="presence-msg-item" data-testid="presence-msg-inbox">
              <span className="presence-card-icon" aria-hidden="true">{inbox.kind === 'browser' ? <Globe size={13} /> : <Plug size={13} />}</span>
              <span className="presence-msg-text">
                <b>{inbox.name}</b>
                <span>
                  {inbox.kind === 'browser'
                    ? inbox.url
                    : `${inbox.server} · ${inbox.tool} · ${everyLabel(inbox.every_minutes ?? 15, t)}`}
                </span>
              </span>
              {inbox.kind === 'browser' && (
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  title={t('presence.messages.signInHint')}
                  onClick={() => window.dispatchEvent(new CustomEvent('rinari-action', { detail: 'presence-browser' }))}
                  data-testid="presence-msg-sign-in"
                >
                  <LogIn size={12} aria-hidden="true" />
                  {t('presence.messages.signIn')}
                </button>
              )}
              <Switch
                checked={inbox.enabled}
                disabled={saving}
                onCheckedChange={(enabled) => void save({ inboxes: messages.inboxes.map((item) => (item.id === inbox.id ? { ...item, enabled } : item)) })}
                aria-label={t('presence.messages.inboxOn', { name: inbox.name })}
              />
              <button
                type="button"
                className="btn btn-quiet btn-icon btn-sm"
                aria-label={t('presence.messages.removeInbox', { name: inbox.name })}
                title={t('presence.messages.removeInbox', { name: inbox.name })}
                disabled={saving}
                onClick={() => void removeInbox(inbox)}
              >
                <Trash2 size={12} aria-hidden="true" />
              </button>
            </div>
          ))}
          {adding === 'inbox' ? (
            <InboxForm
              saving={saving}
              onCancel={() => setAdding(null)}
              onSave={async (draft) => { if (await save({ inboxes: [...messages.inboxes, draft] })) setAdding(null) }}
            />
          ) : (
            <button type="button" className="btn btn-secondary btn-sm" disabled={saving || adding !== null} onClick={() => setAdding('inbox')} data-testid="presence-msg-add-inbox">
              <Plus size={12} aria-hidden="true" />
              {t('presence.messages.addInbox')}
            </button>
          )}
        </div>

        <div className="space-y-2">
          <p className="field-label">{t('presence.messages.rules')}</p>
          {messages.rules.length === 0 && <p className="field-hint">{t('presence.messages.rulesEmpty')}</p>}
          {messages.rules.map((rule) => {
            const who = rule.who === '*' ? t('presence.messages.everyone') : rule.who
            return (
              <div key={rule.id} className="presence-msg-item" data-testid="presence-msg-rule">
                <span className="presence-msg-text">
                  <b>
                    {who}
                    {rule.group && <span className="r-chip presence-msg-chip">{t('presence.messages.groupTag')}</span>}
                  </b>
                  <span title={rule.instructions || undefined}>
                    {[inboxName(rule.inbox_id), rule.instructions ? `«${rule.instructions}»` : null, rule.until ? untilText(rule.until) : null].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <Select
                  value={rule.mode}
                  options={MODES.map((mode) => ({ value: mode, label: t(`presence.messages.mode.${mode}` as I18nKey), detail: t(`presence.messages.modeHint.${mode}` as I18nKey) }))}
                  onChange={(mode) => void save({ rules: messages.rules.map((item) => (item.id === rule.id ? { ...item, mode } : item)) })}
                  label={t('presence.messages.mode')}
                  disabled={saving}
                  compact
                  testId="presence-msg-rule-mode"
                />
                <button
                  type="button"
                  className="btn btn-quiet btn-icon btn-sm"
                  aria-label={t('presence.messages.removeRule', { who })}
                  title={t('presence.messages.removeRule', { who })}
                  disabled={saving}
                  onClick={() => void save({ rules: messages.rules.filter((item) => item.id !== rule.id) })}
                >
                  <Trash2 size={12} aria-hidden="true" />
                </button>
              </div>
            )
          })}
          {adding === 'rule' ? (
            <RuleForm
              inboxes={messages.inboxes}
              saving={saving}
              onCancel={() => setAdding(null)}
              onSave={async (draft) => { if (await save({ rules: [...messages.rules, draft] })) setAdding(null) }}
            />
          ) : (
            <button type="button" className="btn btn-secondary btn-sm" disabled={saving || adding !== null} onClick={() => setAdding('rule')} data-testid="presence-msg-add-rule">
              <Plus size={12} aria-hidden="true" />
              {t('presence.messages.addRule')}
            </button>
          )}
        </div>

        <Row
          title={t('presence.messages.unknown')}
          desc={t('presence.messages.unknownHint')}
          control={
            <Select
              value={messages.unknown}
              options={(['nothing', 'judge'] as const).map((value) => ({ value, label: t(`presence.messages.unknown.${value}`) }))}
              onChange={(unknown) => void save({ unknown })}
              label={t('presence.messages.unknown')}
              disabled={saving}
              testId="presence-msg-unknown"
            />
          }
        />
        <Row
          title={t('presence.messages.maxInRow')}
          desc={t('presence.messages.maxInRowHint')}
          control={
            <Select
              value={String(messages.max_in_row)}
              options={IN_ROW.map((n) => ({ value: String(n), label: t('presence.messages.maxInRowValue', { n }) }))}
              onChange={(next) => void save({ max_in_row: Number(next) })}
              label={t('presence.messages.maxInRow')}
              disabled={saving}
              testId="presence-msg-max-in-row"
            />
          }
        />
      </div>
      {dialog}
    </Section>
  )
}

type Translate = ReturnType<typeof useI18n>['t']

function everyLabel(minutes: number, t: Translate): string {
  return minutes === 60 ? t('presence.messages.everyHour') : t('presence.messages.everyMinutes', { n: minutes })
}

type InboxDraft = Omit<PresenceMessageInbox, 'id'>

/** Una bandeja nueva: una página web (su dirección) o la herramienta de un conector. */
function InboxForm({ saving, onSave, onCancel }: { saving: boolean; onSave: (draft: InboxDraft) => Promise<void>; onCancel: () => void }) {
  const { t } = useI18n()
  const [kind, setKind] = useState<PresenceMessageInbox['kind']>('browser')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [server, setServer] = useState<string | null>(null)
  const [tool, setTool] = useState<string | null>(null)
  const [args, setArgs] = useState('')
  const [every, setEvery] = useState<Every>(15)
  // Where Presence lives is who checks the inbox: only the connectors saved there can be used.
  const home = usePresenceStore((state) => state.engine)
  const servers = useConnectedServers(kind === 'connector', home)
  const tools = useServerTools(kind === 'connector' ? server : null, home)

  const submit = async () => {
    if (kind === 'browser') {
      const address = url.trim()
      if (!/^https?:\/\/\S+$/i.test(address)) {
        toast.error(t('presence.messages.urlRequired'))
        return
      }
      const fallback = (() => { try { return new URL(address).hostname } catch { return address } })()
      await onSave({ kind, name: name.trim() || fallback, enabled: true, url: address })
      return
    }
    if (!server || !tool) {
      toast.error(t('presence.messages.connectorRequired'))
      return
    }
    let parsed: Record<string, unknown> = {}
    if (args.trim()) {
      try {
        const value = JSON.parse(args) as unknown
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object')
        parsed = value as Record<string, unknown>
      } catch {
        toast.error(t('presence.messages.argumentsInvalid'))
        return
      }
    }
    await onSave({ kind, name: name.trim() || `${server} · ${tool}`, enabled: true, server, tool, arguments: parsed, every_minutes: every })
  }

  return (
    <div className="presence-msg-form" data-testid="presence-msg-inbox-form">
      <Select
        value={kind}
        options={[
          { value: 'browser', label: t('presence.messages.kindBrowser'), detail: t('presence.messages.kindBrowserHint'), icon: <Globe size={13} /> },
          { value: 'connector', label: t('presence.messages.kindConnector'), detail: t('presence.messages.kindConnectorHint'), icon: <Plug size={13} /> },
        ]}
        onChange={setKind}
        label={t('presence.messages.kind')}
        disabled={saving}
        testId="presence-msg-kind"
      />
      <label className="presence-msg-field">
        <span className="field-label">{t('presence.messages.name')}</span>
        <input className="field-input" value={name} maxLength={80} placeholder={t('presence.messages.namePlaceholder')} onChange={(event) => setName(event.target.value)} disabled={saving} />
      </label>
      {kind === 'browser' ? (
        <label className="presence-msg-field">
          <span className="field-label">{t('presence.messages.url')}</span>
          <input className="field-input" value={url} type="url" placeholder="https://" onChange={(event) => setUrl(event.target.value)} disabled={saving} data-testid="presence-msg-url" />
        </label>
      ) : servers !== null && servers.length === 0 ? (
        <p className="field-hint">{t('presence.messages.noServers')}</p>
      ) : (
        <>
          <Select
            value={server}
            options={(servers ?? []).map((item) => ({ value: item.name, label: item.name }))}
            onChange={(next) => { setServer(next); setTool(null) }}
            label={t('presence.messages.server')}
            placeholder={t('presence.messages.server')}
            disabled={saving || servers === null}
          />
          {server && (
            <Select
              value={tool}
              options={(tools ?? []).map((item) => ({ value: item.tool, label: item.title || item.tool, detail: item.description || undefined }))}
              onChange={setTool}
              label={t('presence.messages.tool')}
              placeholder={tools === null ? t('presence.messages.loadingTools') : t('presence.messages.tool')}
              disabled={saving || tools === null}
            />
          )}
          <label className="presence-msg-field">
            <span className="field-label">{t('presence.messages.arguments')}</span>
            <input className="field-input font-mono" value={args} placeholder='{"label": "inbox"}' onChange={(event) => setArgs(event.target.value)} disabled={saving} />
          </label>
          <Select
            value={String(every) as `${Every}`}
            options={EVERY.map((minutes) => ({ value: String(minutes) as `${Every}`, label: everyLabel(minutes, t) }))}
            onChange={(next) => setEvery(Number(next) as Every)}
            label={t('presence.messages.every')}
            disabled={saving}
          />
        </>
      )}
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void submit()} data-testid="presence-msg-inbox-save">{t('presence.messages.save')}</button>
        <button type="button" className="btn btn-quiet btn-sm" disabled={saving} onClick={onCancel}>{t('presence.messages.cancel')}</button>
      </div>
    </div>
  )
}

type RuleDraft = Omit<PresenceMessageRule, 'id'>

/** Una regla nueva: a quién (o `*`), en qué bandeja, qué hace, con qué indicaciones y hasta cuándo. */
function RuleForm({ inboxes, saving, onSave, onCancel }: {
  inboxes: PresenceMessages['inboxes']
  saving: boolean
  onSave: (draft: RuleDraft) => Promise<void>
  onCancel: () => void
}) {
  const { t } = useI18n()
  const [who, setWho] = useState('')
  const [group, setGroup] = useState(false)
  const [inboxId, setInboxId] = useState<string>('*')
  const [mode, setMode] = useState<Mode>('propose')
  const [instructions, setInstructions] = useState('')
  const [until, setUntil] = useState('')

  const submit = async () => {
    const name = who.trim()
    if (!name) {
      toast.error(t('presence.messages.whoRequired'))
      return
    }
    const end = until ? new Date(until) : null
    await onSave({
      who: name,
      group: group && name !== '*',
      inbox_id: inboxId === '*' ? null : inboxId,
      mode,
      instructions: instructions.trim(),
      until: end && !Number.isNaN(end.getTime()) ? end.toISOString() : null,
    })
  }

  return (
    <div className="presence-msg-form" data-testid="presence-msg-rule-form">
      <label className="presence-msg-field">
        <span className="field-label">{t('presence.messages.who')}</span>
        <input className="field-input" value={who} maxLength={120} placeholder={t('presence.messages.whoPlaceholder')} onChange={(event) => setWho(event.target.value)} disabled={saving} data-testid="presence-msg-who" />
      </label>
      <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
        <input type="checkbox" className="r-checkbox" checked={group} disabled={saving || who.trim() === '*'} onChange={(event) => setGroup(event.target.checked)} />
        {t('presence.messages.group')}
      </label>
      <Select
        value={inboxId}
        options={[{ value: '*', label: t('presence.messages.allInboxes') }, ...inboxes.map((inbox) => ({ value: inbox.id, label: inbox.name }))]}
        onChange={setInboxId}
        label={t('presence.messages.inbox')}
        disabled={saving}
      />
      <Select
        value={mode}
        options={MODES.map((value) => ({ value, label: t(`presence.messages.mode.${value}` as I18nKey), detail: t(`presence.messages.modeHint.${value}` as I18nKey) }))}
        onChange={setMode}
        label={t('presence.messages.mode')}
        disabled={saving}
        testId="presence-msg-mode"
      />
      <label className="presence-msg-field">
        <span className="field-label">{t('presence.messages.instructions')}</span>
        <textarea className="field-input" rows={2} maxLength={600} value={instructions} placeholder={t('presence.messages.instructionsPlaceholder')} onChange={(event) => setInstructions(event.target.value)} disabled={saving} />
      </label>
      <label className="presence-msg-field">
        <span className="field-label">{t('presence.messages.until')}</span>
        <input className="field-input" type="datetime-local" value={until} onChange={(event) => setUntil(event.target.value)} disabled={saving} />
      </label>
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void submit()} data-testid="presence-msg-rule-save">{t('presence.messages.save')}</button>
        <button type="button" className="btn btn-quiet btn-sm" disabled={saving} onClick={onCancel}>{t('presence.messages.cancel')}</button>
      </div>
    </div>
  )
}

/** Los conectores encendidos y conectados de ese entorno; `null` mientras se preguntan. */
function useConnectedServers(enabled: boolean, engine: string): McpServer[] | null {
  const [servers, setServers] = useState<McpServer[] | null>(null)
  useEffect(() => {
    if (!enabled) return
    let alive = true
    engineApi.mcpList(engine)
      .then((result) => { if (alive) setServers(result.servers.filter((server) => server.enabled && server.connected)) })
      .catch(() => { if (alive) setServers([]) })
    return () => { alive = false }
  }, [enabled, engine])
  return servers
}

/** Las herramientas de un conector; `null` mientras se preguntan. */
function useServerTools(server: string | null, engine: string) {
  const [tools, setTools] = useState<Array<{ tool: string; title: string | null; description: string }> | null>(null)
  useEffect(() => {
    setTools(null)
    if (!server) return
    let alive = true
    engineApi.mcpToolsList(server, undefined, engine)
      .then((result) => { if (alive) setTools(result.server.tools) })
      .catch(() => { if (alive) setTools([]) })
    return () => { alive = false }
  }, [server, engine])
  return tools
}
