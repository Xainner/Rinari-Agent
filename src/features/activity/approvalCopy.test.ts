import { expect, it } from 'vitest'
import { es } from '../../i18n/es'
import { approvalCopy, approvalCovers, desktopActionText } from './approvalCopy'
import type { ApprovalTimelineItem } from './types'

const t = (key: string, vars: Record<string, string | number> = {}) =>
  String((es as Record<string, string>)[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ''))

const item = (over: Partial<ApprovalTimelineItem>): ApprovalTimelineItem => ({
  id: 'a1', type: 'approval', approvalId: 'apr_1', status: 'pending', capability: 'shell.exec',
  risk: 'high', description: 'shell.exec: rm -rf build', ...over,
} as ApprovalTimelineItem)

it('a recursive delete inside the project says it is a whole folder that skips the bin', () => {
  expect(approvalCopy(item({ ruleId: 'delete_recursive' }), t).title).toBe('Borrar una carpeta entera dentro del proyecto (no va a la papelera)')
})

it('a read-only test run names its runner', () => {
  expect(approvalCopy(item({ ruleId: 'read_only_tests:pytest', risk: 'medium' }), t).title).toBe('Correr las pruebas con pytest en modo solo lectura')
})

it('an unknown rule keeps the Engine text', () => {
  expect(approvalCopy(item({ ruleId: 'something_new' }), t).title).toBe('shell.exec: rm -rf build')
})

it('what cannot be undone in the owner’s apps says the effect and what it does, without the effect mark', () => {
  const copy = approvalCopy(item({ ruleId: 'desktop_commit', capability: 'desktop.commit', target: 'send|click «Enviar» (button) — OUTLOOK' }), t)
  expect(copy.title).toBe('Enviar algo desde una app de tu PC')
  expect(copy.target).toBe('Clic en «Enviar» (botón) — OUTLOOK')
  expect(copy.note).toMatch(/Ajustes → Permisos/)
  expect(approvalCopy(item({ ruleId: 'desktop_commit', target: 'delete|press delete — Explorer' }), t).title).toBe('Borrar algo en una app de tu PC')
  expect(approvalCopy(item({ ruleId: 'desktop_commit', target: 'weird|x' }), t).title).toBe('Algo sin vuelta atrás en una app de tu PC')
})

it('says what the hands will do in the owner’s language, and leaves an unknown form as it came', () => {
  expect(desktopActionText('type "Nos vemos a las 7" and press Enter into «Mensaje» (field) — Slack', t)).toBe('Escribir «Nos vemos a las 7» en «Mensaje» (campo) y pulsar Enter — Slack')
  expect(desktopActionText('type "hola" — Slack', t)).toBe('Escribir «hola» — Slack')
  expect(desktopActionText('press ctrl+enter', t)).toBe('Pulsar ctrl+enter')
  expect(desktopActionText('click point 120,48 — Paint', t)).toBe('Clic en el punto 120,48 — Paint')
  expect(desktopActionText('drag cell C4 — Explorer', t)).toBe('Arrastrar la celda C4 — Explorer')
  expect(desktopActionText('click', t)).toBe('Clic')
  // A control named with a dash or parentheses.
  expect(desktopActionText('click «Borrador (2) — Ana» (list item) — Outlook', t)).toBe('Clic en «Borrador (2) — Ana» (elemento de la lista) — Outlook')
  expect(desktopActionText('click «Panel» (spinner) — App', t)).toBe('Clic en «Panel» (selector numérico) — App')
  expect(desktopActionText('swipe left — App', t)).toBe('swipe left — App')
})

it('every control the Engine can name reads in words; one it does not know yet is a «control»', () => {
  // rinari.desktop: Control.role_word() is _ROLE_WORDS, else the UI Automation type as it is (uia.CONTROL_TYPES).
  const roles = [
    'button', 'calendar', 'checkbox', 'dropdown', 'field', 'link', 'image', 'list item', 'list', 'menu', 'menubar', 'menu item',
    'progressbar', 'option', 'slider', 'spinner', 'statusbar', 'tab', 'text', 'toolbar', 'tree', 'tree item', 'custom', 'group',
    'datagrid', 'row', 'document', 'window', 'pane', 'header', 'headeritem', 'table', 'titlebar', 'appbar',
    'scrollbar', 'tooltip', 'thumb', 'separator', 'semanticzoom',
  ]
  for (const role of roles) {
    const shown = desktopActionText(`click «X» (${role}) — App`, t)
    expect(shown, role).toMatch(/^Clic en «X» \(.+\) — App$/)
    expect(shown, role).not.toContain(`(${role})`)
  }
  expect(desktopActionText('click «X» (hologram) — App', t)).toBe('Clic en «X» (control) — App')
  expect(desktopActionText('click «(no name)» (button) — Outlook', t)).toBe('Clic en «(sin nombre)» (botón) — Outlook')
})

it('no English is left when the control is gone, the text or the window has a dash, or it types into a cell', () => {
  // The control was no longer in the last look: the Engine writes « into» with nothing after it.
  expect(desktopActionText('type "Hola Ana" and press Enter into — Outlook', t)).toBe('Escribir «Hola Ana» y pulsar Enter — Outlook')
  expect(desktopActionText('type "hola — mundo"', t)).toBe('Escribir «hola — mundo»')
  expect(desktopActionText('type "100" cell B2 — Excel', t)).toBe('Escribir «100» en la celda B2 — Excel')
  expect(desktopActionText('type "x" point 10,20 — Paint', t)).toBe('Escribir «x» en el punto 10,20 — Paint')
  expect(desktopActionText('click cell C 4 — Excel', t)).toBe('Clic en la celda C 4 — Excel')
  // A window named by its title, with dashes in it.
  expect(desktopActionText('click «Guardar» (button) — Documento1 — Word', t)).toBe('Clic en «Guardar» (botón) — Documento1 — Word')
  expect(desktopActionText('press ctrl+enter — Correo — Outlook', t)).toBe('Pulsar ctrl+enter — Correo — Outlook')
  expect(approvalCovers(item({ ruleId: 'desktop_commit', target: 'send|click «Guardar» (button) — Documento1 — Word', grantTarget: 'send|documento1 — word' }), t)).toBe('Si lo dejas permitido, vale solo para enviar desde Documento1 — Word.')
  expect(approvalCovers(item({ ruleId: 'desktop_commit', target: 'send|press ctrl+enter — Correo — Outlook', grantTarget: 'send|correo — outlook' }), t)).toBe('Si lo dejas permitido, vale solo para enviar desde Correo — Outlook.')
})

it('closing a window and the confirmed connector tools have their own words', () => {
  expect(approvalCopy(item({ ruleId: 'desktop_close', target: 'Notas' }), t).title).toBe('Cerrar una ventana (se puede perder lo que no esté guardado)')
  expect(approvalCopy(item({ ruleId: 'mcp_tool_ask' }), t).title).toBe('Usar una herramienta de un conector que pediste confirmar')
  expect(approvalCopy(item({ ruleId: 'mcp_destructive' }), t).title).toBe('Usar una herramienta de un conector que puede borrar o sobrescribir')
})

it('says how far keeping it allowed goes, when that is less than the whole rule (grant_binding_v1)', () => {
  const send = item({ ruleId: 'desktop_commit', target: 'send|click «Enviar» (button) — Outlook', grantTarget: 'send|outlook' })
  // The app as the card names it, not as it is compared.
  expect(approvalCovers(send, t)).toBe('Si lo dejas permitido, vale solo para enviar desde Outlook.')
  expect(approvalCovers(item({ ruleId: 'desktop_commit', target: 'delete|press delete', grantTarget: 'delete|explorer' }), t)).toBe('Si lo dejas permitido, vale solo para borrar en explorer.')
  // No app known: the grant is exactly what the card shows.
  expect(approvalCovers(item({ ruleId: 'desktop_commit', target: 'send|press enter', grantTarget: 'send|press enter' }), t)).toBe('Si lo dejas permitido, vale solo para esta misma acción.')
  expect(approvalCovers(item({ ruleId: 'write_outside_root', target: 'D:/fotos/a.txt', grantTarget: 'D:/fotos' }), t)).toBe('Si lo dejas permitido, vale solo para escribir en D:/fotos.')
  // A command that writes in several folders names them all; one that only runs there says so.
  expect(approvalCovers(item({ ruleId: 'shell_external_mutation', target: 'cp a D:/fotos E:/copia', grantTarget: 'D:/fotos\nE:/copia' }), t)).toBe('Si lo dejas permitido, vale solo para comandos que escriben en D:/fotos, E:/copia.')
  expect(approvalCovers(item({ ruleId: 'shell_cwd_outside', target: 'npm test', grantTarget: 'D:/otro' }), t)).toBe('Si lo dejas permitido, vale solo para comandos que corren en D:/otro.')
  // Bound to exactly what the card shows: a command, never the tool or the site it names.
  for (const ruleId of ['shell_external_mutation', 'shell_cwd_outside', 'delete_recursive', 'read_only_command']) {
    expect(approvalCovers(item({ ruleId, target: 'rm -rf build', exact: true }), t)).toBe('Si lo dejas permitido, vale solo para este mismo comando.')
    expect(approvalCovers(item({ ruleId, target: 'rm -rf build' }), t)).toBeNull()
  }
  expect(approvalCovers(item({ ruleId: 'mcp_tool_ask', target: 'gmail › send', exact: true }), t)).toBeNull()
  expect(approvalCovers(item({ ruleId: 'network_send', target: 'api.example.com', exact: true }), t)).toBeNull()
  // An Engine without it, or a rule that covers itself whole: nothing to add.
  expect(approvalCovers(item({ ruleId: 'desktop_commit', target: 'send|x' }), t)).toBeNull()
  expect(approvalCovers(item({ ruleId: 'network_send', grantTarget: 'api.example.com' }), t)).toBeNull()
})
