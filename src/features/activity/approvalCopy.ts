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

/** Los controles como los nombra el Engine (`Control.label`), en palabras. */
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
}

/** «Enviar» (button), «point 10,20» o «cell C4», en palabras; lo que no conocemos, tal cual. */
function desktopObject(what: string, t: Translate): string {
  const control = /^«(.*)» \(([^()]*)\)$/s.exec(what)
  if (control) {
    const role = DESKTOP_ROLE[control[2]]
    return role ? `«${control[1]}» (${t(role)})` : what
  }
  const place = /^(point|cell) (\S+)$/.exec(what)
  if (place) return t(place[1] === 'point' ? 'approval.act.point' : 'approval.act.cell', { at: place[2] })
  return what
}

/**
 * Lo que va a hacer en la app, en palabras: el Engine lo escribe para el
 * modelo («click «Enviar» (button) — Outlook»). Una forma que no conocemos
 * (un Engine más nuevo) queda como vino.
 */
export function desktopActionText(what: string, t: Translate): string {
  const dash = what.lastIndexOf(' — ')
  const action = dash >= 0 ? what.slice(0, dash) : what
  const app = dash >= 0 ? what.slice(dash) : ''
  const pointer = /^(click|drag)(?: (.+))?$/s.exec(action)
  if (pointer) {
    const verb = pointer[1] === 'click' ? 'click' : 'drag'
    return (pointer[2] ? t(`approval.act.${verb}`, { what: desktopObject(pointer[2], t) }) : t(`approval.act.${verb}Plain`)) + app
  }
  const typed = /^type "(.*)"( and press Enter)?(?: into (.+))?$/s.exec(action)
  if (typed) {
    const written = typed[3]
      ? t('approval.act.typeInto', { text: typed[1], what: desktopObject(typed[3], t) })
      : t('approval.act.type', { text: typed[1] })
    return (typed[2] ? t('approval.act.thenEnter', { did: written }) : written) + app
  }
  const pressed = /^press (.+)$/s.exec(action)
  if (pressed) return t('approval.act.press', { keys: pressed[1] }) + app
  return what
}

/**
 * Lo que cubre dejarlo permitido («En este chat», «Permitir para esta tarea»)
 * cuando es menos que la regla entera (`grant_binding_v1`); `null`: la regla.
 */
export function approvalCovers(item: ApprovalTimelineItem, t: Translate): string | null {
  const bound = item.grantTarget
  if (!bound) return null
  if (item.ruleId === 'desktop_commit') {
    if (bound === item.target) return t('approval.covers', { what: t('approval.covers.same') })
    const bar = bound.indexOf('|')
    const key = DESKTOP_COVERS[bound.slice(0, Math.max(bar, 0))]
    const app = bound.slice(bar + 1)
    if (!key || !app) return null
    // Con el nombre que muestra la tarjeta («Outlook»), no el de comparar («outlook»).
    const shown = item.target?.split(' — ').pop() ?? ''
    return t('approval.covers', { what: t(key, { app: shown.toLowerCase() === app.toLowerCase() ? shown : app }) })
  }
  if (item.ruleId === 'write_outside_root') return t('approval.covers', { what: t('approval.covers.folder', { folder: bound }) })
  return null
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
