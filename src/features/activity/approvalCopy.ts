import type { I18nKey } from '../../i18n'
import type { ApprovalTimelineItem } from './types'

type Translate = (key: I18nKey, vars?: Record<string, string | number>) => string

/** La regla del Engine que pidió la aprobación, en palabras de quien decide. */
const RULE_TITLE: Record<string, I18nKey> = {
  network_send: 'approval.rule.networkSend',
  network_host: 'approval.rule.networkHost',
  write_outside_root: 'approval.rule.writeOutside',
  shell_external_mutation: 'approval.rule.shellOutside',
  git_remote_mutation: 'approval.rule.gitPush',
  git_force_push: 'approval.rule.forcePush',
  delete_outside_root: 'approval.rule.deleteOutside',
  // Un borrado recursivo dentro del proyecto no tiene vuelta atrás (0.4.3, H-01).
  delete_recursive: 'approval.rule.deleteRecursive',
  system_secret: 'approval.rule.secret',
  external_content_send: 'approval.rule.externalSend',
  mcp_call: 'approval.rule.mcp',
  browser_interact: 'approval.rule.browser',
  browser_upload: 'approval.rule.upload',
  preexisting_user_work: 'approval.rule.userWork',
  'peer-message': 'approval.rule.peer',
  unknown_capability: 'approval.rule.unknown',
  read_only_command: 'approval.rule.readOnlyCommand',
  shell_cwd_outside: 'approval.rule.shellCwdOutside',
  shell_send: 'approval.rule.shellSend',
  // Lo que corre por ssh o se copia con scp/rsync a otro equipo (plan 0.4.0 v2, V2-7).
  shell_remote: 'approval.rule.shellRemote',
  remote_destructive: 'approval.rule.remoteDelete',
  private_change_snapshot: 'approval.rule.privateSnapshot',
  // Crear o editar una imagen con un servicio (plan 0.4.0 #28): el destino trae servicio, modelo y costo.
  media_generate: 'approval.rule.media',
  desktop_close: 'approval.rule.desktopClose',
  mcp_tool_ask: 'approval.rule.mcpAsk',
  mcp_destructive: 'approval.rule.mcpDestructive',
}

/** En un chat sin proyecto, «fuera del proyecto» es fuera de la carpeta del chat (#56). */
const CHAT_TITLE: Record<string, I18nKey> = {
  write_outside_root: 'approval.rule.writeOutsideChat',
  shell_external_mutation: 'approval.rule.shellOutsideChat',
  delete_outside_root: 'approval.rule.deleteOutsideChat',
  shell_cwd_outside: 'approval.rule.shellCwdOutsideChat',
}

const RISK: Record<string, I18nKey> = {
  low: 'approval.risk.low',
  medium: 'approval.risk.medium',
  high: 'approval.risk.high',
  critical: 'approval.risk.critical',
}

/**
 * Lo que no tiene vuelta atrás en las apps del dueño (RC-2): el Engine manda
 * `efecto|qué hace` («send|click «Enviar» (button) — OUTLOOK»).
 */
const DESKTOP_EFFECT: Record<string, I18nKey> = {
  send: 'approval.desktop.send',
  buy: 'approval.desktop.buy',
  publish: 'approval.desktop.publish',
  delete: 'approval.desktop.delete',
}

/** Lo que cubre dejar permitido cada efecto, con la app donde pasa. */
const DESKTOP_COVERS: Record<string, I18nKey> = {
  send: 'approval.covers.send',
  buy: 'approval.covers.buy',
  publish: 'approval.covers.publish',
  delete: 'approval.covers.delete',
}

/**
 * Los controles como los nombra el Engine (`Control.label`: su `_ROLE_WORDS`,
 * o el tipo de UI Automation tal cual), en palabras. Uno que no está aquí (un
 * Engine más nuevo) se dice «control».
 */
const DESKTOP_ROLE: Record<string, I18nKey> = {
  button: 'approval.control.button',
  field: 'approval.control.field',
  document: 'approval.control.document',
  dropdown: 'approval.control.dropdown',
  'list item': 'approval.control.listItem',
  'menu item': 'approval.control.menuItem',
  tab: 'approval.control.tab',
  'tree item': 'approval.control.treeItem',
  link: 'approval.control.link',
  checkbox: 'approval.control.checkbox',
  option: 'approval.control.option',
  row: 'approval.control.row',
  image: 'approval.control.image',
  text: 'approval.control.text',
  calendar: 'approval.control.calendar',
  list: 'approval.control.list',
  menu: 'approval.control.menu',
  menubar: 'approval.control.menuBar',
  progressbar: 'approval.control.progressBar',
  slider: 'approval.control.slider',
  spinner: 'approval.control.spinner',
  statusbar: 'approval.control.statusBar',
  toolbar: 'approval.control.toolbar',
  tree: 'approval.control.tree',
  group: 'approval.control.group',
  datagrid: 'approval.control.dataGrid',
  window: 'approval.control.window',
  pane: 'approval.control.pane',
  header: 'approval.control.header',
  headeritem: 'approval.control.headerItem',
  table: 'approval.control.table',
  titlebar: 'approval.control.titleBar',
  appbar: 'approval.control.appBar',
  scrollbar: 'approval.control.scrollBar',
  tooltip: 'approval.control.tooltip',
  separator: 'approval.control.separator',
}

/** «Enviar» (button), «point 10,20» o «cell C4», en palabras; `null` si no tiene esa forma. */
function desktopObject(what: string, t: Translate): string | null {
  const control = /^«(.*)» \(([^()]*)\)$/s.exec(what)
  if (control) {
    const name = control[1] === '(no name)' ? t('approval.control.noName') : control[1]
    return `«${name}» (${t(DESKTOP_ROLE[control[2]] ?? 'approval.control.other')})`
  }
  const place = /^(point|cell) (.+)$/s.exec(what)
  if (place) return t(place[1] === 'point' ? 'approval.act.point' : 'approval.act.cell', { at: place[2] })
  return null
}

/** Lo que hace, sin la app, en palabras; `null` si no tiene una forma conocida. */
function actionText(action: string, t: Translate): string | null {
  const pointer = /^(click|drag)(?: (.+))?$/s.exec(action)
  if (pointer) {
    const verb = pointer[1] === 'click' ? 'click' : 'drag'
    if (!pointer[2]) return t(`approval.act.${verb}Plain`)
    const object = desktopObject(pointer[2], t)
    return object === null ? null : t(`approval.act.${verb}`, { what: object })
  }
  // Escribir en un control (« into …»; sin él, el control ya no estaba en la
  // última mirada), en una celda o en un punto.
  const typed = /^type "(.*)"( and press Enter)?(?: into(?: (.+))?| ((?:point|cell) .+))?$/s.exec(action)
  if (typed) {
    const target = typed[3] ?? typed[4]
    const object = target ? desktopObject(target, t) : null
    if (target && object === null) return null
    const written = object ? t('approval.act.typeInto', { text: typed[1], what: object }) : t('approval.act.type', { text: typed[1] })
    return typed[2] ? t('approval.act.thenEnter', { did: written }) : written
  }
  const pressed = /^press ((?:(?! — ).)+)$/s.exec(action)
  if (pressed) return t('approval.act.press', { keys: pressed[1] })
  return null
}

/**
 * La acción y la app de lo que escribe el Engine («click «Enviar» (button) —
 * Outlook»). Lo escrito, el nombre de un control y el título de una ventana
 * pueden llevar « — »: la app empieza en el último que deja delante una
 * acción que se entiende. `null` si ninguna forma se entiende.
 */
export function desktopParts(what: string): { action: string; app: string } | null {
  const plain: Translate = (key) => key
  for (let at = what.lastIndexOf(' — '); at >= 0; at = at > 0 ? what.lastIndexOf(' — ', at - 1) : -1) {
    const action = what.slice(0, at)
    if (actionText(action, plain) !== null) return { action, app: what.slice(at + 3) }
  }
  return actionText(what, plain) !== null ? { action: what, app: '' } : null
}

/**
 * Lo que va a hacer en la app, en palabras: el Engine lo escribe para el
 * modelo («click «Enviar» (button) — Outlook»). Una forma que no conocemos
 * (un Engine más nuevo) queda como vino.
 */
export function desktopActionText(what: string, t: Translate): string {
  const parts = desktopParts(what)
  const words = parts ? actionText(parts.action, t) : null
  if (!parts || words === null) return what
  return parts.app ? `${words} — ${parts.app}` : words
}

/** Las reglas que quedan atadas a una carpeta (o a varias, una por línea). */
const FOLDER_COVERS: Record<string, I18nKey> = {
  write_outside_root: 'approval.covers.folder',
  shell_external_mutation: 'approval.covers.commandsWriting',
  shell_cwd_outside: 'approval.covers.commandsIn',
}

/** Las que, atadas a lo que muestra la tarjeta, valen para un comando exacto. */
const BY_COMMAND = new Set(['shell_external_mutation', 'shell_cwd_outside', 'delete_recursive', 'read_only_command'])

/**
 * Lo que cubre dejarlo permitido («En este chat», «Permitir para esta tarea»)
 * cuando es menos que la regla entera (`grant_binding_v1`); `null`: la regla.
 */
export function approvalCovers(item: ApprovalTimelineItem, t: Translate): string | null {
  // Without that answer there is nothing to leave allowed.
  if (item.choices && !item.choices.includes('allow_session')) return null
  const bound = item.grantTarget
  if (!bound) return item.exact && BY_COMMAND.has(item.ruleId ?? '') ? t('approval.covers', { what: t('approval.covers.command') }) : null
  if (item.ruleId === 'desktop_commit') {
    if (bound === item.target) return t('approval.covers', { what: t('approval.covers.same') })
    const bar = bound.indexOf('|')
    const key = DESKTOP_COVERS[bound.slice(0, Math.max(bar, 0))]
    const app = bound.slice(bar + 1)
    if (!key || !app) return null
    // Con el nombre que muestra la tarjeta («Outlook»), no el de comparar («outlook»).
    const target = item.target ?? ''
    const shown = desktopParts(target.slice(target.indexOf('|') + 1))?.app ?? ''
    return t('approval.covers', { what: t(key, { app: shown && shown.toLowerCase() === app.toLowerCase() ? shown : app }) })
  }
  const key = FOLDER_COVERS[item.ruleId ?? '']
  return key ? t('approval.covers', { what: t(key, { folder: bound.split('\n').filter(Boolean).join(', ') }) }) : null
}

export interface ApprovalCopy {
  title: string
  /** El destino como se muestra (sin la marca de efecto de las manos). */
  target: string | null
  /** Herramienta que lo pidió (`http.request`), cuando el Engine la nombra. */
  tool: string | null
  /** Aviso extra para las reglas que lo merecen (contenido externo). */
  note: string | null
  risk: string
}

/**
 * Título legible de una aprobación. Las reglas conocidas se traducen; una que
 * no conocemos (un Engine más nuevo) conserva el texto del Engine.
 */
export function approvalCopy(item: ApprovalTimelineItem, t: Translate): ApprovalCopy {
  if (item.ruleId === 'desktop_commit') {
    const raw = item.target ?? ''
    const bar = raw.indexOf('|')
    const effect = bar > 0 ? raw.slice(0, bar) : ''
    const what = bar > 0 ? raw.slice(bar + 1) : raw
    return {
      title: t(DESKTOP_EFFECT[effect] ?? 'approval.desktop.other'),
      target: what ? desktopActionText(what, t) : null,
      tool: null,
      note: t('approval.note.desktop'),
      risk: RISK[item.risk] ? t(RISK[item.risk]) : item.risk,
    }
  }
  const description = item.description || item.capability
  const separator = description.indexOf(': ')
  const tool = separator > 0 && !description.slice(0, separator).includes(' ') ? description.slice(0, separator) : null
  // En solo lectura, las pruebas se aprueban por ejecutor: `read_only_tests:pytest` (0.4.3, H-12).
  const runner = item.ruleId?.startsWith('read_only_tests:') ? item.ruleId.slice('read_only_tests:'.length) : null
  const key = runner !== null ? 'approval.rule.readOnlyTests' as I18nKey : item.ruleId ? (item.grantScope === 'chats' && CHAT_TITLE[item.ruleId]) || RULE_TITLE[item.ruleId] : undefined
  return {
    title: key ? t(key, { target: item.target ?? '', capability: item.capability, runner: runner ?? '' }) : description,
    target: item.target ?? null,
    tool: key ? tool : null,
    note: item.ruleId === 'external_content_send' ? t('approval.note.externalSend') : null,
    risk: RISK[item.risk] ? t(RISK[item.risk]) : item.risk,
  }
}

/** El nombre del paso que pedía permiso, como lo dice su tarjeta; el destino, una sola vez. */
export function approvalStep(copy: ReturnType<typeof approvalCopy>): string {
  const target = copy.target && !copy.title.includes(copy.target) ? `: ${copy.target}` : ''
  return `${copy.title}${copy.tool ? ` (${copy.tool})` : ''}${target}`
}
