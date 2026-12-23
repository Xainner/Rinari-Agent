import { expect, it } from 'vitest'
import { agentInstruction, formatTool, toolCategory } from './formatActivity'
import type { ToolTimelineItem } from './types'
import { formatWhen } from '../schedules/scheduleModel'
import { en } from '../../i18n/en'
import { es } from '../../i18n/es'
import source from './formatActivity.ts?raw'

const tool = (name: string, args: Record<string, unknown> = {}, status: ToolTimelineItem['status'] = 'completed') =>
  ({ id: name, type: 'tool', tool: name, arguments: JSON.stringify(args), status, occurredAt: 0 }) as unknown as ToolTimelineItem

it('registrar evidencia de verificación no se presenta como «ejecutó pruebas»', () => {
  // Así se veía en la grabación: `verify.record` contenía «verify» y caía en
  // la categoría de pruebas, con 0.0 s porque sólo guarda evidencia.
  expect(toolCategory('verify.record')).toBe('verify')
  expect(formatTool(tool('verify.record'), 'en')).toBe('Recorded verification evidence')
  expect(formatTool(tool('verify.plan'), 'es')).toBe('Planificó la verificación')
})

it('una herramienta desconocida muestra su nombre, no «ejecutó un comando»', () => {
  expect(toolCategory('telemetry.ping')).toBe('other')
  expect(formatTool(tool('telemetry.ping'), 'en')).toBe('Used telemetry.ping')
  expect(formatTool(tool('shell.exec', { command: 'npm test' }), 'en')).toBe('Ran a command')
})

it('una tarea programada dice lo que quedó según el resultado, no lo que diga el modelo', () => {
  const args = { name: 'Revisar el precio' }
  const created = { ...tool('schedule.propose', args), presentation: { kind: 'tool', data: { status: 'created', next_run_local: '2026-10-21 15:03' } } } as ToolTimelineItem
  expect(formatTool(created, 'es')).toBe('Programó «Revisar el precio» · próxima 2026-10-21 15:03')
  const proposed = { ...tool('schedule.propose', args), presentation: { kind: 'tool', data: { status: 'proposed' } } } as ToolTimelineItem
  expect(formatTool(proposed, 'en')).toBe('Proposed to schedule “Revisar el precio”')
  expect(formatTool(tool('schedule.propose', args, 'failed'), 'es')).toBe('No pudo programar «Revisar el precio»')
  expect(formatTool(tool('schedule.propose', {}, 'running'), 'es')).toBe('Programando…')
})

it('la próxima vez de una tarea programada sale del instante, en el idioma de la app', () => {
  const args = { name: 'Revisar el precio' }
  const at = Date.UTC(2026, 9, 21, 18, 3) / 1000
  const created = { ...tool('schedule.propose', args), presentation: { kind: 'tool', data: { status: 'created', next_run_at: at, next_run_local: '2026-10-21 15:03' } } } as ToolTimelineItem
  expect(formatTool(created, 'en')).toBe(`Scheduled “Revisar el precio” · next ${formatWhen(at, 'en')}`)
  expect(formatTool(created, 'es')).toBe(`Programó «Revisar el precio» · próxima ${formatWhen(at, 'es')}`)
})

it('sin «status» (datos recortados) no se presenta como programada ni propuesta', () => {
  const args = { name: 'Revisar el precio' }
  const trimmed = { ...tool('schedule.propose', args), presentation: { kind: 'tool', data: { next_run_local: '2026-10-21 15:03' } } } as ToolTimelineItem
  expect(formatTool(trimmed, 'es')).toBe('Pidió programar «Revisar el precio»')
  expect(formatTool(trimmed, 'en')).toBe('Asked to schedule “Revisar el precio”')
  expect(formatTool(tool('schedule.propose', args), 'es')).toBe('Pidió programar «Revisar el precio»')
})

it('una memoria rechazada o pendiente no se presenta como guardada', () => {
  expect(formatTool(tool('memory.remember', {}, 'failed'), 'es')).toBe('No pudo guardar en su memoria')
  const pending = { ...tool('memory.remember'), presentation: { kind: 'tool', data: { pending: true } } } as ToolTimelineItem
  expect(formatTool(pending, 'en')).toBe('Proposed a memory for your approval')
  expect(formatTool(tool('memory.remember'), 'es')).toBe('Actualizó su memoria')
})

it('clasifica por nombre exacto o familia, no por palabras sueltas', () => {
  // «list» dentro de `skills.list` no lo convierte en un listado de archivos.
  expect(toolCategory('skills.list')).toBe('skill')
  expect(toolCategory('git.diff')).toBe('git')
  expect(toolCategory('fs.patch')).toBe('edit')
  expect(toolCategory('search.regex')).toBe('search')
  expect(formatTool(tool('browser.open', { url: 'https://rinari.ai/docs' }), 'en')).toBe('Opened rinari.ai')
  expect(formatTool(tool('web.search', { query: 'vite csp' }), 'es')).toBe('Buscó en la web “vite csp”')
})

it('las instrucciones a un subagente dicen a cuál y qué se le pidió', () => {
  const sent = tool('agent.message', { agent_id: 'agt_012', text: '  Revisa también los tests de integración.  ' })
  expect(formatTool(sent, 'es')).toBe('Envió instrucciones al subagente agt_012')
  expect(agentInstruction(sent)).toEqual({ agentId: 'agt_012', text: 'Revisa también los tests de integración.' })
  expect(agentInstruction(tool('agent.message', { agent_id: 'agt_012' }))).toBeNull()
  expect(agentInstruction(tool('agent.status', { agent_id: 'agt_012', text: 'x' }))).toBeNull()
})

it('las esperas dicen qué esperaron y una relectura sin cambios se distingue', () => {
  expect(formatTool(tool('wait.for', { port: 5173 }), 'es')).toBe('Esperó el puerto 5173')
  expect(formatTool(tool('wait.for', { url: 'http://localhost:3000/health' }, 'running'), 'es')).toBe('Esperando localhost:3000…')
  expect(formatTool(tool('wait.for', { output: 'ready', handle: 'proc_001' }), 'en')).toBe('Waited for text in a process output')
  const unchanged = { ...tool('fs.read', { path: 'src/app.ts' }), presentation: { kind: 'tool', data: { unchanged: true } } } as ToolTimelineItem
  expect(formatTool(unchanged, 'es')).toBe('Leyó app.ts (sin cambios)')
})

it('las herramientas de imágenes dicen qué hicieron, no su nombre técnico (plan 0.4.0 #28)', () => {
  expect(toolCategory('image.generate')).toBe('create')
  expect(formatTool(tool('image.generate'), 'es')).toBe('Creó una imagen')
  expect(formatTool(tool('image.generate', {}, 'running'), 'es')).toBe('Creando una imagen…')
  expect(formatTool(tool('image.remove_background'), 'en')).toBe('Removed an image background')
  expect(formatTool(tool('image.upscale', {}, 'failed'), 'es')).toBe('No pudo ampliar la imagen')
  // Leer una imagen sigue siendo leer.
  expect(toolCategory('fs.read_image')).toBe('image')
})

it('cada categoría de herramienta tiene el nombre de su grupo en los dos idiomas', () => {
  // El grupo plegado de image.generate se veía como «activity.group.create».
  const union = source.slice(source.indexOf('export type ToolCategory ='), source.indexOf('const EXACT'))
  const categories = [...union.matchAll(/'([a-z]+)'/g)].map((match) => match[1])
  expect(categories).toContain('create')
  for (const category of categories) {
    expect(es).toHaveProperty([`activity.group.${category}`])
    expect(en).toHaveProperty([`activity.group.${category}`])
  }
})

it('las manos en la PC dicen qué abrió, qué hizo con lo que suena y con qué ventana', () => {
  // Antes salía «Usó desktop.open», también en la píldora del orbe.
  expect(toolCategory('desktop.open')).toBe('desktop')
  const url = 'https://www.youtube.com/watch?v=Mmw-PpWhKFg'
  expect(formatTool(tool('desktop.open', { target: url }, 'running'), 'es')).toBe('Abriendo www.youtube.com…')
  expect(formatTool(tool('desktop.open', { target: url, app: 'Chrome' }), 'es')).toBe('Abrió www.youtube.com en Chrome')
  expect(formatTool(tool('desktop.open', { target: 'Spotify' }), 'en')).toBe('Opened Spotify')
  expect(formatTool(tool('desktop.open', { target: 'C:\\docs\\plan.pdf' }, 'failed'), 'es')).toBe('No pudo abrir plan.pdf')
  expect(formatTool(tool('desktop.media', { action: 'status' }), 'es')).toBe('Miró qué está sonando')
  expect(formatTool(tool('desktop.media', { action: 'pause' }), 'en')).toBe('Paused')
  expect(formatTool(tool('desktop.media', { action: 'volume_up', steps: 5 }), 'es')).toBe('Subió el volumen')
  expect(formatTool(tool('desktop.windows', { action: 'list' }), 'es')).toBe('Miró tus ventanas')
  expect(formatTool(tool('desktop.windows', { action: 'close', window: 'Outlook' }), 'es')).toBe('Cerró «Outlook»')
  // Un id de la lista no le dice nada al dueño.
  expect(formatTool(tool('desktop.windows', { action: 'focus', window: '102' }), 'es')).toBe('Trajo una ventana al frente')
})

it('las manos en las apps dicen lo que de verdad hicieron, del resultado del Engine (fase 3)', () => {
  const done = (name: string, args: Record<string, unknown>, data: Record<string, unknown>, status: ToolTimelineItem['status'] = 'completed') =>
    ({ ...tool(name, args, status), presentation: { kind: 'tool', data } }) as ToolTimelineItem
  expect(formatTool(done('desktop.snapshot', {}, { window: 'OUTLOOK', count: 28 }), 'es')).toBe('Miró OUTLOOK')
  expect(formatTool(tool('desktop.snapshot', {}, 'running'), 'es')).toBe('Mirando la pantalla…')
  expect(formatTool(done('desktop.click', { ref: 5 }, { did: 'invoke', control: '«Enviar» (button)' }), 'es')).toBe('Hizo clic en «Enviar»')
  expect(formatTool(done('desktop.click', { ref: 4 }, { did: 'toggle', control: '«Recordarme» (checkbox)' }), 'en')).toBe('Toggled «Recordarme»')
  expect(formatTool(done('desktop.click', { x: 1, y: 2 }, { did: 'right click', window: 'Paint' }), 'es')).toBe('Hizo clic derecho en Paint')
  expect(formatTool(done('desktop.type', { ref: 2, text: 'juan@correo.com', submit: true }, { did: 'typed', control: '«Para» (field)', submitted: true }), 'es'))
    .toBe('Escribió “juan@correo.com” en «Para» y pulsó Intro')
  expect(formatTool(done('desktop.key', { keys: 'ctrl+s' }, { did: 'pressed', keys: 'ctrl+s' }), 'es')).toBe('Pulsó ctrl+s')
  expect(formatTool(done('desktop.scroll', { direction: 'down', ref: 6 }, { via: 'control', control: '«Frutas» (list)' }), 'es')).toBe('Se desplazó hacia abajo en «Frutas»')
  expect(formatTool(done('desktop.clipboard', { action: 'write', text: 'x' }, {}), 'es')).toBe('Copió al portapapeles')
  expect(formatTool(done('desktop.click', { x: 1, y: 1 }, { reason: 'paused' }, 'failed'), 'es')).toBe('Se detuvo: tocaste el mouse o el teclado')
  expect(formatTool(done('desktop.type', { ref: 3, text: 'x' }, { reason: 'password' }, 'failed'), 'es')).toBe('Una contraseña la escribes tú')
  // Moviste el mouse: espera a que lo sueltes y vuelve a mirar, sin detenerse.
  const waiting = { ...tool('desktop.click', { x: 1, y: 1 }, 'running'), presentation: { kind: 'tool', live: 'Waiting for the owner to let go of the mouse…' } } as ToolTimelineItem
  expect(formatTool(waiting, 'es')).toBe('Esperando a que sueltes el mouse…')
  expect(formatTool(waiting, 'en')).toBe('Waiting for you to let go of the mouse…')
  expect(formatTool(done('desktop.click', { x: 1, y: 1 }, { reason: 'moved' }, 'failed'), 'es')).toBe('Esperó a que soltaras el mouse; vuelve a mirar')
})

it('the row of file.present says what was shown: one by name, several by number, or none', () => {
  const items = [{ path: 'out/report.pdf' }, { path: 'out/data.csv' }]
  const done = (args: Record<string, unknown>, data: unknown) => ({ ...tool('file.present', args), presentation: { kind: 'tool', data } } as ToolTimelineItem)
  expect(formatTool(done({ items: items.slice(0, 1) }, { presented: 1 }), 'es')).toBe('Te mostró report.pdf')
  expect(formatTool(done({ items }, { presented: 2 }), 'es')).toBe('Te mostró 2 archivos')
  expect(formatTool(done({ items }, { presented: 1, failed: [{ item: 0 }] }), 'en')).toBe('Showed you data.csv')
  expect(formatTool(tool('file.present', { items }, 'failed'), 'es')).toBe('No pudo mostrar los archivos')
  expect(formatTool(tool('file.present', { items: [{ url: 'https://example.com/a' }] }, 'running'), 'es')).toBe('Mostrando example.com…')
})
