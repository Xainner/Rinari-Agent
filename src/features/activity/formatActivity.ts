import type { Language } from '../../types'
import { formatWhen } from '../schedules/scheduleModel'
import type { ToolTimelineItem } from './types'

/**
 * Cómo se presenta cada herramienta en la actividad.
 *
 * Por **nombre exacto o familia declarada** (`fs.`, `git.`, `browser.`…), no
 * buscando palabras dentro del nombre: así `verify.record` se presentaba como
 * «Ejecutó pruebas» (contenía «verify») y cualquier herramienta desconocida
 * como «Ejecutó un comando». Lo que no está aquí se muestra con su nombre.
 */
export type ToolCategory =
  | 'image'
  | 'create'
  | 'read'
  | 'search'
  | 'list'
  | 'edit'
  | 'git'
  | 'command'
  | 'verify'
  | 'browser'
  | 'desktop'
  | 'web'
  | 'skill'
  | 'memory'
  | 'code'
  | 'ask'
  | 'other'

const EXACT: Record<string, ToolCategory> = {
  'fs.read_image': 'image',
  'fs.read': 'read',
  'fs.read_lines': 'read',
  'fs.stat': 'read',
  'artifact.read': 'read',
  'artifact.metadata': 'read',
  'context.retrieve': 'read',
  'fs.list': 'list',
  'fs.glob': 'list',
  'search.files': 'list',
  'fs.search_text': 'search',
  'fs.write': 'edit',
  'fs.patch': 'edit',
  'fs.diff': 'git',
  'shell.exec': 'command',
  'user.ask': 'ask',
  // Crear y editar imágenes con un servicio (plan 0.4.0 #28).
  'image.generate': 'create',
  'image.edit': 'create',
  'image.variations': 'create',
  'image.upscale': 'create',
  'image.remove_background': 'create',
}

/** Qué hizo cada herramienta de imágenes: terminado, en curso, fallido. */
const CREATE: Record<string, [[string, string], [string, string], [string, string]]> = {
  'image.generate': [['Creó una imagen', 'Created an image'], ['Creando una imagen…', 'Creating an image…'], ['No pudo crear la imagen', 'Could not create the image']],
  'image.edit': [['Editó una imagen', 'Edited an image'], ['Editando una imagen…', 'Editing an image…'], ['No pudo editar la imagen', 'Could not edit the image']],
  'image.variations': [['Creó variaciones de una imagen', 'Made variations of an image'], ['Creando variaciones…', 'Making variations…'], ['No pudo crear las variaciones', 'Could not make the variations']],
  'image.upscale': [['Amplió una imagen', 'Upscaled an image'], ['Ampliando una imagen…', 'Upscaling an image…'], ['No pudo ampliar la imagen', 'Could not upscale the image']],
  'image.remove_background': [['Quitó el fondo de una imagen', 'Removed an image background'], ['Quitando el fondo…', 'Removing the background…'], ['No pudo quitar el fondo', 'Could not remove the background']],
}

const FAMILY: Record<string, ToolCategory> = {
  search: 'search',
  git: 'git',
  process: 'command',
  pty: 'command',
  verify: 'verify',
  browser: 'browser',
  // Las manos de Rinari en la PC del dueño (plan 0.4.6 §8, nivel 1).
  desktop: 'desktop',
  web: 'web',
  http: 'web',
  skills: 'skill',
  capability: 'skill',
  memory: 'memory',
  lsp: 'code',
}

export function toolCategory(tool: string): ToolCategory {
  const exact = EXACT[tool]
  if (exact) return exact
  const family = tool.includes('.') ? tool.slice(0, tool.indexOf('.')) : ''
  return FAMILY[family] ?? 'other'
}

/** What a tool was called with; empty when it is not known. */
export function toolArguments(item: ToolTimelineItem): Record<string, unknown> {
  try {
    return item.arguments ? JSON.parse(item.arguments) as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

/** Lo que el agente principal le escribió a un subagente con `agent.message`. */
export function agentInstruction(item: ToolTimelineItem): { agentId: string; text: string } | null {
  if (item.tool !== 'agent.message') return null
  const args = toolArguments(item)
  const text = typeof args.text === 'string' ? args.text.trim() : ''
  return text ? { agentId: typeof args.agent_id === 'string' ? args.agent_id : '', text } : null
}

/**
 * `schedule.propose`: lo que de verdad quedó, del resultado y no de lo que el
 * modelo diga (programada con su próxima hora, o solo propuesta). El Engine
 * recorta los datos largos quitando claves, así que sin `status` no se sabe
 * qué quedó: se dice solo que lo pidió, nunca que quedó programada.
 */
function scheduleLabel(item: ToolTimelineItem, args: Record<string, unknown>, es: boolean): string {
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : ''
  const quoted = name ? (es ? ` «${name}»` : ` “${name}”`) : ''
  if (item.status === 'failed' || item.status === 'cancelled') return es ? `No pudo programar${quoted}` : `Could not schedule${quoted}`
  if (item.status !== 'completed') return es ? `Programando${quoted}…` : `Scheduling${quoted}…`
  const data = (item.presentation?.data ?? {}) as { status?: unknown; next_run_at?: unknown; next_run_local?: unknown }
  if (data.status === 'proposed') return es ? `Propuso programar${quoted}` : `Proposed to schedule${quoted}`
  if (data.status !== 'created') return es ? `Pidió programar${quoted}` : `Asked to schedule${quoted}`
  // La próxima vez en el idioma de la app; la hora local del Engine si no llegó el instante.
  const next = typeof data.next_run_at === 'number' && data.next_run_at > 0
    ? formatWhen(data.next_run_at, es ? 'es' : 'en')
    : typeof data.next_run_local === 'string' ? data.next_run_local : ''
  const when = next ? (es ? ` · próxima ${next}` : ` · next ${next}`) : ''
  return (es ? `Programó${quoted}` : `Scheduled${quoted}`) + when
}

/** `wait.for`: qué esperó (un puerto, una URL, un texto en un proceso o un archivo). */
function waitLabel(args: Record<string, unknown>, status: ToolTimelineItem['status'], es: boolean): string {
  const what = args.port !== undefined
    ? (es ? `el puerto ${String(args.port)}` : `port ${String(args.port)}`)
    : typeof args.url === 'string' ? (host(args.url) || args.url)
      : args.output !== undefined ? (es ? 'un texto en la salida de un proceso' : 'text in a process output')
        : typeof args.file === 'string' ? basename(args.file)
          : (es ? 'una condición' : 'a condition')
  if (status === 'requested' || status === 'running') return es ? `Esperando ${what}…` : `Waiting for ${what}…`
  return es ? `Esperó ${what}` : `Waited for ${what}`
}

type Pair = [es: string, en: string]

/** `desktop.media`: lo que pidió, con el verbo de cada acción. */
const MEDIA: Record<string, Pair> = {
  status: ['Miró qué está sonando', 'Checked what is playing'],
  play: ['Le dio play', 'Pressed play'],
  pause: ['Pausó', 'Paused'],
  play_pause: ['Apretó play/pausa', 'Pressed play/pause'],
  next: ['Pasó a la siguiente', 'Skipped to the next one'],
  previous: ['Volvió a la anterior', 'Went back to the previous one'],
  volume_up: ['Subió el volumen', 'Turned the volume up'],
  volume_down: ['Bajó el volumen', 'Turned the volume down'],
  mute: ['Silenció o devolvió el sonido', 'Muted or unmuted'],
}

/** `desktop.windows`: [con ventana, sin ella]. */
const WINDOW_ACTION: Record<string, [Pair, Pair]> = {
  focus: [['Trajo al frente', 'Brought to the front'], ['Trajo una ventana al frente', 'Brought a window to the front']],
  minimize: [['Minimizó', 'Minimized'], ['Minimizó una ventana', 'Minimized a window']],
  maximize: [['Maximizó', 'Maximized'], ['Maximizó una ventana', 'Maximized a window']],
  restore: [['Restauró', 'Restored'], ['Restauró una ventana', 'Restored a window']],
  close: [['Cerró', 'Closed'], ['Cerró una ventana', 'Closed a window']],
}

/** `desktop.click`: lo que de verdad hizo, según el Engine (`did`). */
const CLICK_DID: Record<string, Pair> = {
  invoke: ['Hizo clic en', 'Clicked'],
  'left click': ['Hizo clic en', 'Clicked'],
  'right click': ['Hizo clic derecho en', 'Right-clicked'],
  'middle click': ['Hizo clic con la rueda en', 'Middle-clicked'],
  'double click': ['Hizo doble clic en', 'Double-clicked'],
  toggle: ['Marcó o desmarcó', 'Toggled'],
  select: ['Eligió', 'Selected'],
  expand: ['Desplegó', 'Expanded'],
  collapse: ['Plegó', 'Collapsed'],
}

const SCROLL_WAY: Record<string, Pair> = {
  up: ['hacia arriba', 'up'],
  down: ['hacia abajo', 'down'],
  left: ['a la izquierda', 'left'],
  right: ['a la derecha', 'right'],
}

/** «Enviar», del `«Enviar» (button)` que manda el Engine; sin nombre, nada. */
function controlName(value: unknown): string {
  const text = typeof value === 'string' ? value : ''
  const match = /«(.+?)»/.exec(text)
  return match ? match[1].trim() : ''
}

/**
 * Las manos en las apps (nivel 3, idea-orbe.md §4.3): qué miró, dónde hizo
 * clic, qué escribió y en qué campo, qué teclas pulsó. Lo que dice sale del
 * resultado del Engine (`presentation.data`), no de lo que pidió el modelo.
 */
function handsLabel(item: ToolTimelineItem, args: Record<string, unknown>, es: boolean): string | null {
  const pick = ([spanish, english]: Pair) => (es ? spanish : english)
  const data = (item.presentation?.data ?? {}) as Record<string, unknown>
  const failed = item.status === 'failed' || item.status === 'cancelled'
  const running = item.status === 'requested' || item.status === 'running'
  const name = controlName(data.control)
  const quoted = name ? `«${name}»` : ''
  const window = typeof data.window === 'string' && data.window.trim() ? data.window.trim() : ''
  if (failed && data.reason === 'paused') return pick(['Se detuvo: tocaste el mouse o el teclado', 'Stopped: you touched the mouse or keyboard'])
  // Moviste el mouse: esperó a que lo soltaras y vuelve a mirar antes de seguir (CU-2).
  if (running && item.presentation?.live) return pick(['Esperando a que sueltes el mouse…', 'Waiting for you to let go of the mouse…'])
  if (failed && data.reason === 'moved') return pick(['Esperó a que soltaras el mouse; vuelve a mirar', 'Waited for you to let go of the mouse; looking again'])
  if (failed && data.reason === 'password') return pick(['Una contraseña la escribes tú', 'You type passwords yourself'])
  switch (item.tool) {
    case 'desktop.snapshot':
      if (failed) return pick(['No pudo mirar la ventana', 'Could not look at the window'])
      if (running) return pick(['Mirando la pantalla…', 'Looking at the screen…'])
      return window ? (es ? `Miró ${window}` : `Looked at ${window}`) : pick(['Miró la pantalla', 'Looked at the screen'])
    case 'desktop.click': {
      if (failed) return pick(['No pudo hacer clic', 'Could not click'])
      if (running) return pick(['Haciendo clic…', 'Clicking…'])
      const verb = CLICK_DID[typeof data.did === 'string' ? data.did : ''] ?? CLICK_DID.invoke
      if (quoted) return `${pick(verb)} ${quoted}`
      return window ? `${pick(verb)} ${window}` : (es ? `${pick(verb)} la pantalla` : `${pick(verb)} the screen`)
    }
    case 'desktop.type': {
      if (failed) return pick(['No pudo escribir', 'Could not type'])
      if (running) return pick(['Escribiendo…', 'Typing…'])
      const raw = typeof args.text === 'string' ? args.text.replace(/\s+/g, ' ').trim() : ''
      const text = raw.length > 40 ? `${raw.slice(0, 39)}…` : raw
      const said = text ? (es ? `Escribió “${text}”` : `Typed “${text}”`) : pick(['Escribió', 'Typed'])
      const where = quoted ? (es ? ` en ${quoted}` : ` into ${quoted}`) : ''
      const sent = data.submitted === true ? pick([' y pulsó Intro', ' and pressed Enter']) : ''
      return `${said}${where}${sent}`
    }
    case 'desktop.key': {
      const keys = typeof data.keys === 'string' && data.keys ? data.keys : typeof args.keys === 'string' ? args.keys : ''
      if (failed) return keys ? (es ? `No pudo pulsar ${keys}` : `Could not press ${keys}`) : pick(['No pudo pulsar las teclas', 'Could not press the keys'])
      if (running) return keys ? (es ? `Pulsando ${keys}…` : `Pressing ${keys}…`) : pick(['Pulsando teclas…', 'Pressing keys…'])
      return keys ? (es ? `Pulsó ${keys}` : `Pressed ${keys}`) : pick(['Pulsó unas teclas', 'Pressed some keys'])
    }
    case 'desktop.scroll': {
      if (failed) return pick(['No pudo desplazarse', 'Could not scroll'])
      const way = SCROLL_WAY[typeof args.direction === 'string' ? args.direction : '']
      const said = way ? (es ? `Se desplazó ${pick(way)}` : `Scrolled ${pick(way)}`) : pick(['Se desplazó', 'Scrolled'])
      return quoted ? `${said} ${es ? 'en' : 'in'} ${quoted}` : said
    }
    case 'desktop.drag':
      if (failed) return pick(['No pudo arrastrar', 'Could not drag'])
      return running ? pick(['Arrastrando…', 'Dragging…']) : pick(['Arrastró con el mouse', 'Dragged with the mouse'])
    case 'desktop.clipboard': {
      const write = args.action === 'write'
      if (failed) return pick(['No pudo usar el portapapeles', 'Could not use the clipboard'])
      return write ? pick(['Copió al portapapeles', 'Copied to the clipboard']) : pick(['Leyó el portapapeles', 'Read the clipboard'])
    }
    default:
      return null
  }
}

/**
 * Lo que Rinari hizo en la PC: qué abrió (la app, la página o el archivo, y
 * con qué app), qué hizo con lo que suena y con qué ventana. Antes salía
 * «Usó desktop.open», también en la píldora del orbe.
 */
function desktopLabel(item: ToolTimelineItem, args: Record<string, unknown>, es: boolean): string {
  const pick = ([spanish, english]: Pair) => (es ? spanish : english)
  const failed = item.status === 'failed' || item.status === 'cancelled'
  const hands = handsLabel(item, args, es)
  if (hands !== null) return hands
  if (item.tool === 'desktop.open') {
    const raw = typeof args.target === 'string' ? args.target.trim() : ''
    const what = host(raw) || basename(raw) || raw
    const app = typeof args.app === 'string' && args.app.trim() ? args.app.trim() : ''
    if (failed) return what ? (es ? `No pudo abrir ${what}` : `Could not open ${what}`) : pick(['No pudo abrir lo que pidió', 'Could not open it'])
    const running = item.status !== 'completed'
    if (!what) return running ? pick(['Abriendo en tu PC…', 'Opening on your PC…']) : pick(['Abrió algo en tu PC', 'Opened something on your PC'])
    if (app) return running ? (es ? `Abriendo ${what} en ${app}…` : `Opening ${what} in ${app}…`) : (es ? `Abrió ${what} en ${app}` : `Opened ${what} in ${app}`)
    return running ? (es ? `Abriendo ${what}…` : `Opening ${what}…`) : (es ? `Abrió ${what}` : `Opened ${what}`)
  }
  if (item.tool === 'desktop.media') {
    const label = MEDIA[typeof args.action === 'string' ? args.action : '']
    if (failed) return pick(['No pudo manejar lo que suena', 'Could not control the media'])
    return label ? pick(label) : pick(['Manejó lo que suena', 'Controlled the media'])
  }
  if (item.tool === 'desktop.windows') {
    const action = typeof args.action === 'string' ? args.action : 'list'
    if (action === 'list') return pick(['Miró tus ventanas', 'Looked at your windows'])
    const pair = WINDOW_ACTION[action]
    const window = typeof args.window === 'string' && !/^\d+$/.test(args.window.trim()) ? args.window.trim() : ''
    if (failed) return pick(['No pudo manejar la ventana', 'Could not handle the window'])
    if (!pair) return pick(['Manejó una ventana', 'Handled a window'])
    return window ? `${pick(pair[0])} «${window}»` : pick(pair[1])
  }
  return pick(['Usó tu PC', 'Used your PC'])
}

function basename(value: unknown): string {
  const text = typeof value === 'string' ? value : ''
  return text.split(/[\\/]/).filter(Boolean).at(-1) ?? text
}

function host(value: unknown): string {
  if (typeof value !== 'string') return ''
  try {
    return new URL(value).host
  } catch {
    return ''
  }
}


/**
 * `file.present`: what was shown, by name when it is one thing. What could not
 * be shown is named under the row, so it is not counted here.
 */
function presentLabel(item: ToolTimelineItem, args: Record<string, unknown>, es: boolean): string {
  const items = Array.isArray(args.items) ? args.items as Array<{ path?: unknown; url?: unknown } | null> : []
  const data = item.presentation?.data as { presented?: unknown; failed?: Array<{ item?: unknown }> } | undefined
  const nameAt = (index: number) => basename(items[index]?.path) || host(items[index]?.url)
  if (item.status === 'failed' || item.status === 'cancelled') {
    if (items.length > 1) return es ? 'No pudo mostrar los archivos' : 'Could not show the files'
    return es ? `No pudo mostrar ${nameAt(0) || 'el archivo'}` : `Could not show ${nameAt(0) || 'the file'}`
  }
  if (item.status !== 'completed') {
    if (items.length > 1) return es ? `Mostrando ${items.length} archivos…` : `Showing ${items.length} files…`
    return es ? `Mostrando ${nameAt(0) || 'un archivo'}…` : `Showing ${nameAt(0) || 'a file'}…`
  }
  const failed = new Set((Array.isArray(data?.failed) ? data.failed : []).map((entry) => entry?.item))
  const count = typeof data?.presented === 'number' ? data.presented : items.length - failed.size
  if (count > 1) return es ? `Te mostró ${count} archivos` : `Showed you ${count} files`
  if (count === 0) return es ? 'No mostró ningún archivo' : 'Showed no files'
  const name = nameAt(items.findIndex((_, index) => !failed.has(index)))
  return es ? `Te mostró ${name || 'un archivo'}` : `Showed you ${name || 'a file'}`
}

const AGENT: Record<string, Pair> = {
  spawn: ['Lanzó un subagente', 'Started a subagent'],
  wait: ['Esperó al subagente', 'Waited for subagent'],
  result: ['Consultó el resultado del subagente', 'Read subagent result'],
  status: ['Consultó el estado del subagente', 'Checked subagent status'],
  message: ['Envió instrucciones al subagente', 'Sent instructions to subagent'],
  cancel: ['Solicitó detener al subagente', 'Requested subagent cancellation'],
  synthesize: ['Revisó resultados de subagentes', 'Reviewed subagent results'],
}

const GIT: Record<string, Pair> = {
  'git.status': ['Revisó el estado Git', 'Checked Git status'],
  'git.diff': ['Revisó los cambios', 'Reviewed the changes'],
  'fs.diff': ['Comparó archivos', 'Compared files'],
  'git.log': ['Leyó el historial Git', 'Read Git history'],
  'git.show': ['Inspeccionó un commit', 'Inspected a commit'],
  'git.branch': ['Revisó las ramas', 'Checked branches'],
}

const VERIFY: Record<string, Pair> = {
  'verify.plan': ['Planificó la verificación', 'Planned verification'],
  'verify.record': ['Registró evidencia de verificación', 'Recorded verification evidence'],
  'verify.evaluate': ['Evaluó la verificación', 'Evaluated verification'],
}

const BROWSER_LOOK = new Set(['browser.snapshot', 'browser.screenshot', 'browser.a11y', 'browser.console', 'browser.network'])
const BROWSER_ACT = new Set([
  'browser.click', 'browser.type', 'browser.fill', 'browser.select', 'browser.drag',
  'browser.scroll', 'browser.upload', 'browser.check', 'browser.evaluate',
])

export function formatTool(item: ToolTimelineItem, lang: Language): string {
  const es = lang === 'es'
  const pick = ([spanish, english]: Pair) => (es ? spanish : english)
  const args = toolArguments(item)
  if (item.tool.startsWith('agent.')) {
    const label = AGENT[item.tool.slice('agent.'.length)]
    const agentId = typeof args.agent_id === 'string' ? args.agent_id : ''
    if (label && item.tool === 'agent.message' && agentId) return `${pick(label)} ${agentId}`
    return label ? pick(label) : item.tool
  }
  if (item.tool === 'wait.for') return waitLabel(args, item.status, es)
  // Child sessions (plan-sesiones-hijas 5): the title of the task names it.
  if (item.tool === 'session.start' || item.tool === 'session.offer') {
    const title = typeof args.title === 'string' ? args.title : ''
    const opened = item.tool === 'session.start'
    if (!title) return pick(opened ? ['Abrió una sesión hija', 'Opened a child session'] : ['Propuso una sesión nueva', 'Offered a new session'])
    return opened ? (es ? `Abrió la sesión «${title}»` : `Opened the session “${title}”`) : (es ? `Propuso «${title}» en una sesión nueva` : `Offered “${title}” as a new session`)
  }
  if (item.tool === 'session.message') return pick(['Escribió a una sesión hija', 'Wrote to a child session'])
  if (item.tool === 'session.children') return pick(['Revisó sus sesiones hijas', 'Checked its child sessions'])
  if (item.tool === 'schedule.propose') return scheduleLabel(item, args, es)
  if (item.tool === 'file.present') return presentLabel(item, args, es)
  const target = basename(args.path ?? args.file ?? args.cwd)
  const query = String(args.query ?? args.pattern ?? '').trim()
  const site = host(args.url)
  const category = toolCategory(item.tool)
  switch (category) {
    case 'create': {
      const [done, running, failed] = CREATE[item.tool]
      if (item.status === 'failed' || item.status === 'cancelled') return pick(failed)
      return item.status === 'completed' ? pick(done) : pick(running)
    }
    case 'image':
      if (item.status === 'failed' || item.status === 'cancelled') return pick(['No pudo ver la imagen', 'Could not view image'])
      return item.status === 'completed' ? pick(['Cargó una imagen', 'Loaded an image']) : pick(['Cargando una imagen…', 'Loading an image…'])
    case 'read': {
      // Releído sin cambios: el Engine no lo reenvió al modelo.
      const unchanged = (item.presentation?.data as { unchanged?: unknown } | undefined)?.unchanged === true
      const label = es ? `Leyó ${target || 'un archivo'}` : `Read ${target || 'a file'}`
      return unchanged ? `${label} ${es ? '(sin cambios)' : '(unchanged)'}` : label
    }
    case 'search':
      if (query) return es ? `Buscó “${query}”` : `Searched for “${query}”`
      return pick(['Buscó en el proyecto', 'Searched the project'])
    case 'list':
      return pick(['Listó archivos del proyecto', 'Listed project files'])
    case 'edit':
      return es ? `Editó ${target || 'un archivo'}` : `Edited ${target || 'a file'}`
    case 'git':
      return pick(GIT[item.tool] ?? ['Consultó Git', 'Checked Git'])
    case 'command':
      if (item.tool === 'process.start') return pick(['Inició un proceso', 'Started a process'])
      if (item.tool.startsWith('process.') || item.tool.startsWith('pty.')) return pick(['Consultó un proceso', 'Checked a process'])
      return pick(['Ejecutó un comando', 'Ran a command'])
    case 'verify':
      return pick(VERIFY[item.tool] ?? ['Verificó el trabajo', 'Checked the work'])
    case 'browser':
      if (item.tool === 'browser.open' || item.tool === 'browser.navigate') {
        return site ? (es ? `Abrió ${site}` : `Opened ${site}`) : pick(['Abrió una página', 'Opened a page'])
      }
      if (BROWSER_LOOK.has(item.tool)) return pick(['Miró la página', 'Looked at the page'])
      if (BROWSER_ACT.has(item.tool)) return pick(['Interactuó con la página', 'Interacted with the page'])
      return pick(['Usó el navegador', 'Used the browser'])
    case 'desktop':
      return desktopLabel(item, args, es)
    case 'web':
      if (item.tool === 'web.search') return query ? (es ? `Buscó en la web “${query}”` : `Searched the web for “${query}”`) : pick(['Buscó en la web', 'Searched the web'])
      return site ? (es ? `Leyó ${site}` : `Read ${site}`) : pick(['Consultó la web', 'Used the web'])
    case 'skill': {
      const name = typeof args.name === 'string' ? args.name : ''
      if (item.tool === 'skills.activate' || item.tool === 'capability.activate') {
        return name ? (es ? `Activó la skill ${name}` : `Activated skill ${name}`) : pick(['Activó una skill', 'Activated a skill'])
      }
      return pick(['Consultó sus skills', 'Checked its skills'])
    }
    case 'memory': {
      if (item.tool === 'memory.recall') return pick(['Recordó', 'Recalled from memory'])
      // Lo que no se guardó no se presenta como guardado: un rechazo decía
      // «Actualizó su memoria» con el icono de error al lado.
      if (item.status === 'failed' || item.status === 'cancelled') return pick(['No pudo guardar en su memoria', 'Could not save to memory'])
      const data = item.presentation?.data as { pending?: unknown } | undefined
      if (data?.pending === true) return pick(['Propuso un recuerdo para tu aprobación', 'Proposed a memory for your approval'])
      if (item.tool === 'memory.episodic') return pick(['Anotó un resumen de la tarea', 'Noted a task summary'])
      return pick(['Actualizó su memoria', 'Updated its memory'])
    }
    case 'code':
      return pick(['Analizó el código', 'Analyzed the code'])
    case 'ask':
      return pick(['Te hizo una pregunta', 'Asked you a question'])
    default:
      return es ? `Usó ${item.tool}` : `Used ${item.tool}`
  }
}
