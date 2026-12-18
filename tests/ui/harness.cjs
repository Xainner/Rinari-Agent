// Arnés común de las pruebas nativas de interfaz (`npm run ui:e2e`).
//
// Corre dentro de Electron: carga la app de producción (`dist-electron`) con
// un perfil aislado y ofrece las acciones que repetían todas las pruebas. El
// lanzador (`scripts/ui-e2e.mjs`) prepara el entorno y le pasa:
//
//   RINARI_UI_NAME    nombre del escenario
//   RINARI_UI_DATA    carpeta temporal del escenario (perfil, home, fixtures)
//   RINARI_UI_OUTPUT  carpeta de evidencias (capturas e informe)
//   RINARI_UI_MODEL   URL `/v1` del modelo falso en loopback, si el escenario lo pide
//   RINARI_UI_PHASE   fase actual (`exercise`, `restart`…)
//   RINARI_UI_KEEP    `1` deja la ventana abierta al terminar la última fase
//
// Los clics van por `sendInputEvent` (eventos de confianza, como un ratón
// real) salvo donde una prueba pide expresamente un `click()` del DOM.
const { app, BrowserWindow, Menu, screen } = require('electron')
const { join } = require('node:path')
const { existsSync, mkdirSync, writeFileSync } = require('node:fs')

const name = process.env.RINARI_UI_NAME
const data = process.env.RINARI_UI_DATA
const output = process.env.RINARI_UI_OUTPUT
if (!name || !data || !output) throw new Error('Arranca las pruebas con `npm run ui:e2e -- <escenario>`.')
app.setPath('userData', join(data, 'profile'))
// El orbe de Presencia es una ventana siempre encima: en los escenarios que no
// lo prueban taparía clics y capturas, y su atajo global quedaría tomado.
const orbSettings = join(data, 'profile', 'orb.json')
if (!name.startsWith('orb') && !existsSync(orbSettings)) {
  mkdirSync(join(data, 'profile'), { recursive: true })
  writeFileSync(orbSettings, JSON.stringify({ shown: false, spots: {}, display: null }))
}
// `RINARI_UI_REDUCED_MOTION=1` reproduce un runner con las animaciones del
// sistema apagadas (prefers-reduced-motion), como el de la CI.
if (process.env.RINARI_UI_REDUCED_MOTION === '1') app.commandLine.appendSwitch('force-prefers-reduced-motion')
// La ventana de prueba sigue pintando aunque Windows la considere tapada u
// oculta. Si no pinta, no corren ResizeObserver ni requestAnimationFrame: la
// lista virtualizada del chat no monta las respuestas nuevas y el escenario lee
// un DOM viejo hasta que una captura fuerza el repintado. A quien usa la app no
// le afecta (si no ve la ventana, no hace falta pintarla); a las pruebas sí.
//
// `RINARI_UI_REAL_BACKGROUND=1` deja la ventana como la de quien usa la app:
// una prueba que oculta la ventana a propósito (el navegador desde fuera, R10
// del plan «Entornos») tiene que ver lo que pasa de verdad.
if (process.env.RINARI_UI_REAL_BACKGROUND !== '1') {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
}
require('../../dist-electron/main.cjs')

/** Proveedor local sin credenciales que nunca contesta: el turno falla. */
const DEAD_MODEL = 'http://127.0.0.1:9/v1'
// A turn whose provider cannot be reached fails only after the Engine's
// retries (2+4+8+16+30+30 s, give or take a fifth: about a minute and a
// half, audit 2026-11 A3). A scenario that waits for that failure waits this.
const FAILED_TURN_MS = 180_000
const BOARD_SCHEMA = 4

const ui = {
  name,
  data,
  output,
  phase: process.env.RINARI_UI_PHASE || 'exercise',
  model: process.env.RINARI_UI_MODEL || DEAD_MODEL,
  keep: process.env.RINARI_UI_KEEP === '1',
  /** @type {import('electron').BrowserWindow} */
  win: null,
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const evaluate = (code) => ui.win.webContents.executeJavaScript(code)

/**
 * Espera a que terminen las animaciones finitas, con tope: si la ventana no
 * pinta (runner de CI), una animación puede no avanzar nunca y `finished` no
 * se resolvería. Nada aquí lanza: una animación ya cancelada o sin efecto se
 * ignora.
 */
const settleAnimations = (capMs = 2000) => evaluate(`(() => {
  const finite = document.getAnimations().filter((a) => {
    try { return a.effect && a.effect.getTiming().iterations !== Infinity } catch { return false }
  })
  const done = Promise.all(finite.map((a) => a.finished.then(() => {}, () => {})))
  return Promise.race([done, new Promise((resolve) => setTimeout(resolve, ${capMs}))]).then(() => true)
})()`)
/** Expresión JS que devuelve el primer elemento del selector. */
const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`
/**
 * Selector de un `title`. Mientras el puntero o el foco están sobre un
 * elemento, la capa de títulos (src/lib/titleTooltips.ts) guarda su `title` en
 * `data-r-title` para que no salga el tooltip del sistema; tras un `click()`
 * el puntero se queda encima. Este selector encuentra los dos.
 */
const titled = (text) => `:is([title=${JSON.stringify(text)}],[data-r-title=${JSON.stringify(text)}])`
/** Expresión JS con el `title` del elemento `expr`, aunque la capa de títulos lo tenga guardado. */
const titleOf = (expr) => `((e)=>e.getAttribute('title')??e.getAttribute('data-r-title')??'')(${expr})`

async function until(check, label, timeout = 30_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await check()) return
    await delay(100)
  }
  throw new Error('Timed out: ' + label)
}
/** Espera a que una expresión del renderer sea verdadera. */
const wait = (code, timeout) => until(() => evaluate(code), code, timeout)

async function center(selector) {
  return evaluate(`(() => {const r=${q(selector)}.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`)
}
async function clickAt(x, y, button = 'left') {
  ui.win.focus()
  ui.win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
  ui.win.webContents.sendInputEvent({ type: 'mouseDown', button, clickCount: 1, x, y })
  ui.win.webContents.sendInputEvent({ type: 'mouseUp', button, clickCount: 1, x, y })
  await delay(250)
}
/** Clic de ratón real en el centro del elemento, tras traerlo a la vista. */
async function click(selector, button = 'left') {
  await wait(`Boolean(${q(selector)}) && !${q(selector)}.disabled`)
  await evaluate(`${q(selector)}.scrollIntoView({behavior:'instant',block:'nearest',inline:'nearest'})`)
  await delay(150)
  // Virtua quita `pointer-events` a la lista mientras se desplaza y los
  // devuelve 150 ms después del último scroll: un clic en ese rato cae en el
  // contenedor. Se espera a que el elemento reciba el clic en su centro (sin
  // fallar si algo lo tapa a propósito: el escenario lo comprobará).
  const hit = `(() => {const el=${q(selector)};if(!el)return false;const r=el.getBoundingClientRect();const at=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return Boolean(at&&(at===el||el.contains(at)))})()`
  await until(() => evaluate(hit), selector + ' receives the click', 2_000).catch(() => {})
  const point = await center(selector)
  await clickAt(point.x, point.y, button)
}
/**
 * Abre o cierra una vista del panel lateral como lo haría una persona: con su
 * botón de la barra de título o, si va en el menú «⋮» (Agentes, Flujos
 * o lo que no cabe en una ventana estrecha), desde ese menú.
 */
async function toggleDockView(view) {
  const button = `.dock-view-bar button[data-view="${view}"]`
  if (await evaluate(`Boolean(${q(button)})`)) return click(button)
  await click('.dock-view-bar button[data-view="more"]')
  const item = `[role="menuitemcheckbox"][data-view="${view}"]`
  await wait(`Boolean(${q(item)})`)
  await click(item)
  await wait(`!${q(item)}`)
  await delay(150)
}
/** `click()` del DOM: para menús y filas cuya posición no se prueba. */
async function domClick(selector) {
  await wait(`Boolean(${q(selector)})`)
  await evaluate(`${q(selector)}.click()`)
  await delay(200)
}
/** `click()` del DOM sobre el elemento de `scope` cuyo texto es exactamente `text`. */
async function clickText(text, scope = 'button', { includes = false } = {}) {
  const match = includes ? `b.textContent.includes(${JSON.stringify(text)})` : `b.textContent.trim()===${JSON.stringify(text)}`
  await wait(`[...document.querySelectorAll(${JSON.stringify(scope)})].some(b=>${match})`)
  await evaluate(`[...document.querySelectorAll(${JSON.stringify(scope)})].find(b=>${match}).click()`)
  await delay(200)
}
async function key(keyCode, modifiers = []) {
  ui.win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
  ui.win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  await delay(150)
}
/**
 * Atajo del menú nativo (p. ej. Ctrl+W). Windows solo entrega los
 * aceleradores a la ventana con el foco del sistema, que una prueba en segundo
 * plano no tiene garantizado: se comprueba la tecla del ítem y se activa ese
 * mismo ítem, que recorre el camino real menú → renderer.
 */
async function menuShortcut(id, accelerator) {
  const item = Menu.getApplicationMenu()?.getMenuItemById(id)
  if (!item) throw new Error(`No menu item ${id}`)
  if (item.accelerator !== accelerator) throw new Error(`Menu item ${id} is bound to ${item.accelerator}, expected ${accelerator}`)
  item.click(undefined, ui.win, ui.win.webContents)
  await delay(250)
}
async function wheel(x, y, deltaY) {
  ui.win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
  ui.win.webContents.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: 0, deltaY, canScroll: true })
  await delay(100)
}
/** Escribe en un textarea o input como lo haría React al teclear. */
async function input(selector, value) {
  await wait(`Boolean(${q(selector)})`)
  await evaluate(`(() => {const el=${q(selector)};const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  await delay(250)
}

/** Comando del Engine por el mismo IPC validado que usa la app. */
/** Un comando al Engine; `engine` lo manda a un entorno concreto (plan «Entornos»). */
function command(commandName, args = {}, engine) {
  const payload = commandName === 'session_create' ? { mode: 'build', permission_profile: 'workspace', ...args } : args
  const target = engine ? `,${JSON.stringify(engine)}` : ''
  return evaluate(`window.rinariDesktop.command(${JSON.stringify(commandName)},${JSON.stringify(payload)}${target})`)
}
const stored = (storageKey) => evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)}) || '{}')`)

/** Captura de la ventana; reintenta si el compositor aún no tiene un fotograma. */
async function screenshot(shot) {
  for (let attempt = 1; ; attempt++) {
    await delay(attempt === 1 ? 150 : 500)
    try {
      writeFileSync(join(output, shot + '.png'), (await ui.win.webContents.capturePage()).toPNG())
      return
    } catch (error) {
      if (attempt === 5) throw error
    }
  }
}

/** Engine listo, interfaz montada y onboarding descartado. */
async function ready() {
  await wait('Boolean(window.rinariDesktop)')
  await wait('(async () => (await window.rinariDesktop.engine.status()).state === "ready")()', 60_000)
  await wait('Boolean(document.querySelector(".view-switcher"))')
  await delay(400)
  // Primer uso (#71): la bienvenida va antes del asistente de proveedores.
  if (await evaluate(`Boolean(document.querySelector('[data-testid="welcome-skip"]'))`)) {
    await evaluate(`document.querySelector('[data-testid="welcome-skip"]').click()`)
    await delay(400)
  }
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Configurar después')?.click()`)
  await evaluate('document.fonts.ready')
}
async function reload() {
  ui.win.webContents.reload()
  await ready()
}
async function size(width, height) {
  // Una ventana no crece más que la pantalla: falla aquí, con la causa, y no
  // después con un desbordamiento que no lo parece.
  const area = screen.getDisplayMatching(ui.win.getBounds()).workAreaSize
  const frame = ui.win.getSize()[0] - ui.win.getContentSize()[0]
  if (width + frame > area.width || height > area.height) {
    throw new Error(`The screen work area is ${area.width}x${area.height}; this scenario needs a ${width}x${height} window.`)
  }
  if (ui.win.isMaximized()) { ui.win.unmaximize(); await delay(400) }
  ui.win.setMinimumSize(480, 500)
  ui.win.setContentSize(width, height)
  await wait(`Math.abs(innerWidth - ${width}) <= 2`)
  await delay(300)
}
/** Idioma de la interfaz; recarga para aplicarlo. */
async function language(lang) {
  await evaluate(`localStorage.setItem('rinari.lang',${JSON.stringify(lang)})`)
  await reload()
}

/** Registra el modelo local del escenario como modelo activo. */
async function useLocalModel({ capabilities, engine } = {}) {
  await command('provider_create', { alias: 'prueba-local', provider_type: 'custom', auth_method: 'none', endpoint: ui.model }, engine)
  await command('model_add', { provider: 'prueba-local', provider_model_id: 'fake-vertical', alias: 'prueba-local', ...(capabilities ? { capabilities } : {}) }, engine)
  await command('model_use', { reference: 'prueba-local' }, engine)
}

/**
 * Siembra un layout de Boards y abre la vista. Es un fixture: congela
 * `rinari.board.v1` para que el volcado al descargar la página no lo pise.
 */
async function seedBoard(layout, { open = true } = {}) {
  const value = { version: BOARD_SCHEMA, focusMode: false, focusModeSnapshot: null, ...layout }
  await evaluate(`(() => {
    const write=Storage.prototype.setItem;
    write.call(localStorage,'rinari.board.v1',${JSON.stringify(JSON.stringify(value))});
    Storage.prototype.setItem=function(key,value){if(key!=='rinari.board.v1')write.call(this,key,value)};
  })()`)
  await reload()
  if (!open) return
  await click('.view-switcher button[aria-label^="Boards"]')
  await wait(`document.querySelectorAll('[data-pane-id]').length===${value.panes.length}`)
}
/** Paneles expandidos para estas sesiones, enfocando el primero. */
function panesFor(ids, width = 550) {
  return ids.map((sessionId, i) => ({ paneId: 'pane_' + i, sessionId, width, collapsed: false }))
}

function report(content) {
  writeFileSync(join(output, `report${ui.phase === 'exercise' ? '' : '-' + ui.phase}.json`), JSON.stringify({ scenario: name, phase: ui.phase, ...content, data }, null, 2))
}

/**
 * Ejecuta el escenario: abre la ventana, corre `body(ui)` y cierra. Ante un
 * fallo guarda `failure.png` y el final del texto visible.
 */
function scenario(body, { width = 1500, height = 900, timeout = 300_000 } = {}) {
  const timer = setTimeout(() => {
    console.error(`${name}: timed out after ${timeout / 1000} s`)
    app.exit(1)
  }, timeout)
  const run = async () => {
    await app.whenReady()
    while (!(ui.win = BrowserWindow.getAllWindows()[0])) await delay(50)
    // Una ventana tapada por otras pausa requestAnimationFrame y las medidas
    // que dependen de él. Solo en la prueba: la app conserva su política.
    ui.win.webContents.setBackgroundThrottling(false)
    await ready()
    await size(width, height)
    await body(ui)
  }
  run().then(async () => {
    clearTimeout(timer)
    console.log(`RINARI_UI_OK ${name} ${ui.phase}`)
    if (ui.keep && process.env.RINARI_UI_LAST_PHASE === '1') {
      ui.win.setTitle(`Rinari Agent — prueba ${name}`)
      ui.win.show(); ui.win.focus()
      return
    }
    await evaluate('window.rinariDesktop.engine.shutdown()').catch(() => {})
    app.exit(0)
  }).catch(async (error) => {
    clearTimeout(timer)
    console.error(error)
    if (ui.win && !ui.win.isDestroyed()) {
      console.error((await evaluate('document.body.innerText').catch(() => '')).slice(-3000))
      await screenshot('failure').catch(() => {})
      await evaluate('window.rinariDesktop.engine.shutdown()').catch(() => {})
    }
    app.exit(1)
  })
}

module.exports = {
  ui, delay, evaluate, settleAnimations, q, titled, titleOf, until, wait, center, clickAt, click, toggleDockView, domClick, clickText, key, menuShortcut, wheel, input,
  command, stored, screenshot, ready, reload, size, language, useLocalModel, seedBoard, panesFor,
  report, scenario, DEAD_MODEL, FAILED_TURN_MS,
}
