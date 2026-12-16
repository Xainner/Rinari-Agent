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
      target: what || null,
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
