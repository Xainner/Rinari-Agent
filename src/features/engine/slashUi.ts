import { toast } from 'sonner'
import { commandMessage, engineApi } from '../../services/engine'
import { dispatchAction } from '../../services/actions'
import { engineOfSession } from '../../platform/environments'
import { useUIStore } from '../../stores/ui'
import { translate } from '../../i18n'
import { useGoalStore } from '../goal/goalStore'
import { showUsageReport } from '../usage/usageReport'
import { formatTokenAmount, parseTokenAmount } from '../context/tokenAmount'
import type { DockSurface, WorkspaceTab } from '../../stores/sessionDock'

export interface UiCommandDeps {
  sessionId: string
  reveal: (sessionId: string, surface: DockSurface, options?: { workspaceTab?: WorkspaceTab }) => void
  fork: (sessionId: string) => Promise<unknown>
  rename: (sessionId: string, title: string) => Promise<void>
  /** Confirmación con el estilo de la app (`useConfirm().ask`); sin ella, la nativa. */
  confirm?: (options: { title: string; body?: string; confirmLabel: string; cancelLabel: string }) => Promise<boolean>
  /** La conversación está en un proyecto (`/init` solo tiene sentido ahí). */
  hasProject?: boolean
  /** Crea la sesión de una conversación nueva que aún no existe; `null` si no puede. */
  ensureSession?: () => Promise<string | null>
}

/**
 * Comandos `/` de interfaz: lo que el escritorio hace por sí mismo, sin turno.
 * Devuelve `false` si no lo reconoce o le falta texto, y el borrador vuelve.
 */
/**
 * `/goal <objetivo>` lo crea (o reemplaza) y arranca; `/goal pause | resume |
 * clear` lo maneja; `/goal` solo dice cómo va (plan 0.4.0 #23).
 */
async function goal(deps: UiCommandDeps, text: string): Promise<boolean> {
  const lang = useUIStore.getState().lang
  const store = useGoalStore.getState()
  const word = text.trim().toLowerCase()
  const setting = Boolean(word) && !['pause', 'resume', 'clear'].includes(word)
  // A new conversation has no session yet: an objective creates it, the rest
  // has nothing to act on.
  const sessionId = deps.sessionId || (setting ? (await deps.ensureSession?.()) || '' : '')
  if (!sessionId) {
    toast(translate(lang, setting ? 'init.needsConversation' : 'goal.none'))
    return !setting
  }
  const confirm = deps.confirm
  const apply = (result: { goal: Parameters<typeof store.apply>[1] }) => store.apply(sessionId, result.goal)
  if (!word) {
    const current = (await engineApi.sessionGoal(sessionId)).goal
    store.apply(sessionId, current)
    if (!current) toast(translate(lang, 'goal.none'))
    return true
  }
  if (word === 'pause') apply(await engineApi.goalPause(sessionId))
  else if (word === 'resume') apply(await engineApi.goalResume(sessionId))
  else if (word === 'clear') apply(await engineApi.goalClear(sessionId))
  else {
    const current = store.bySession[sessionId]?.goal
    if (current && current.state !== 'achieved') {
      const replace = confirm
        ? await confirm({
          title: translate(lang, 'goal.replaceTitle'),
          body: translate(lang, 'goal.replaceBody', { objective: current.objective }),
          confirmLabel: translate(lang, 'goal.replace'),
          cancelLabel: translate(lang, 'common.cancel'),
        })
        : window.confirm(translate(lang, 'goal.replaceConfirm', { objective: current.objective }))
      if (!replace) return true
    }
    apply(await engineApi.goalSet(sessionId, text.trim()))
  }
  return true
}

/**
 * `/init` (#81): Rinari recorre el proyecto en solo lectura y propone su
 * RINARI.md en una tarjeta. En una conversación nueva, la crea primero.
 */
async function init(deps: UiCommandDeps): Promise<boolean> {
  const lang = useUIStore.getState().lang
  if (!deps.hasProject) {
    toast(translate(lang, 'init.needsProject'))
    return true
  }
  const sessionId = deps.sessionId || (await deps.ensureSession?.()) || ''
  if (!sessionId) {
    toast(translate(lang, 'init.needsConversation'))
    return true
  }
  await engineApi.projectInitStart(sessionId)
  return true
}

/**
 * `/autocompact [500k | off]`: when this chat's model compacts. With an
 * amount it sets the model's own (every chat with that model); `off` removes
 * it; alone it says what applies now. Settings › Context lists them.
 */
async function autocompact(deps: UiCommandDeps, text: string): Promise<boolean> {
  const lang = useUIStore.getState().lang
  if (!deps.sessionId) {
    toast(translate(lang, 'init.needsConversation'))
    return true
  }
  const status = await engineApi.contextStatus({ session_id: deps.sessionId })
  const modelId = status.model_id
  if (!modelId) {
    toast(translate(lang, 'autocompact.noModel'))
    return true
  }
  if (text.trim()) {
    const amount = parseTokenAmount(text)
    if (amount === undefined) {
      toast.error(translate(lang, 'autocompact.invalid'))
      return false
    }
    const engine = engineOfSession(deps.sessionId) ?? undefined
    const settings = await engineApi.contextSettingsGet(engine)
    const own = { ...(settings.model_compact_at ?? {}) }
    if (amount === null) delete own[modelId]
    else own[modelId] = amount
    await engineApi.contextSettingsSet({ ...settings, model_compact_at: own }, engine)
  }
  const now = text.trim() ? await engineApi.contextStatus({ session_id: deps.sessionId }) : status
  const model = now.model_alias ?? modelId
  const n = formatTokenAmount(now.compact_at_tokens ?? 0)
  const percent = now.compact_at_percent ?? 80
  const key = now.compact_at_source === 'model' ? 'autocompact.model' : now.compact_at_source === 'settings' ? 'autocompact.general' : 'autocompact.percent'
  toast(translate(lang, key, { model, n, percent }))
  return true
}

/** `/usage` (#78): el informe de esta conversación, como foto en el chat; sin turno. */
async function usage(deps: UiCommandDeps): Promise<boolean> {
  const sessionId = deps.sessionId || (await deps.ensureSession?.()) || ''
  if (!sessionId) {
    toast(translate(useUIStore.getState().lang, 'init.needsConversation'))
    return true
  }
  await showUsageReport(sessionId)
  return true
}

/** `/child <tarea>`: la tarea va a una sesión hija que informa aquí (plan-sesiones-hijas 5.4). */
async function child(text: string, deps: UiCommandDeps): Promise<boolean> {
  if (!text.trim()) return false
  const lang = useUIStore.getState().lang
  const sessionId = deps.sessionId || (await deps.ensureSession?.()) || ''
  if (!sessionId) {
    toast(translate(lang, 'init.needsConversation'))
    return true
  }
  const opened = await engineApi.sessionChildStart(sessionId, text.trim())
  toast(translate(lang, 'children.opened', { title: opened.title }))
  return true
}

export async function runUiCommand(name: string, text: string, deps: UiCommandDeps): Promise<boolean> {
  const workspace = (tab: WorkspaceTab) => {
    deps.reveal(deps.sessionId, 'workspace', { workspaceTab: tab })
    return true
  }
  try {
    switch (name) {
      case 'new':
        dispatchAction('new-chat')
        return true
      case 'compact':
        await engineApi.contextCompact(deps.sessionId)
        return true
      case 'autocompact':
        return await autocompact(deps, text)
      // El contexto está en el informe de uso (#78): ya no hay pestaña propia.
      case 'context':
        return await usage(deps)
      case 'diff':
        return workspace('changes')
      case 'skills':
        useUIStore.getState().goSettings('skills', engineOfSession(deps.sessionId))
        return true
      case 'fork':
        await deps.fork(deps.sessionId)
        return true
      case 'rename':
        if (!text) return false
        await deps.rename(deps.sessionId, text)
        return true
      case 'goal':
        return await goal(deps, text)
      case 'init':
        return await init(deps)
      case 'child':
        return await child(text, deps)
      case 'usage':
        return await usage(deps)
      default:
        return false
    }
  } catch (err) {
    toast.error(commandMessage(err))
    // The command did not happen: its text goes back to the composer.
    return false
  }
}
