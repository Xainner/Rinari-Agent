// «Rinari está usando tu PC» (idea-orbe.md §4.5, plan 0.4.6 §8): mientras un
// chat usa las manos, cada pantalla lleva un marco que deja pasar el mouse y
// arriba una píldora con «Detener»; nada de eso toma el foco ni sale en las
// capturas. «Detener» llega al renderer principal y el marco se va al
// terminar. Aquí se publica la vista como lo hace el renderer al ver una
// acción en las apps (sin mirar la pantalla de nadie).
const assert = require('node:assert/strict')
const { BrowserWindow, screen } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { delay, evaluate, scenario, ui, until } = require('../harness.cjs')

const calm = process.env.RINARI_UI_REDUCED_MOTION === '1'
const handsWindows = (part) => BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed() && win.webContents.getURL().includes(`/hands.html?part=${part}`))
const pill = () => handsWindows('pill')[0] ?? null
const inPill = (code) => pill().webContents.executeJavaScript(code)
const view = (patch) => ({ active: true, label: 'Hizo clic en «Enviar»', chats: 1, paused: false, lang: 'es', calm, ...patch })
const publish = (value) => evaluate(`window.rinariDesktop.hands.publish(${JSON.stringify(value)}).then(() => true)`)

async function pillShot(name) {
  await delay(500)
  writeFileSync(join(ui.output, `${name}.png`), (await pill().webContents.capturePage()).toPNG())
}

scenario(async () => {
  assert.equal(pill(), null, 'nothing until a chat uses the hands')
  // The unsubscribe function cannot cross back: the expression ends in `true`.
  await evaluate(`window.__handsStops = 0; window.rinariDesktop.hands.onStop(() => { window.__handsStops += 1 }); true`)

  await publish(view())
  const displays = screen.getAllDisplays()
  await until(() => handsWindows('frame').filter((win) => win.isVisible()).length === displays.length, 'one frame per screen')
  await until(() => pill()?.isVisible() === true, 'the pill shows up')
  for (const frame of handsWindows('frame')) {
    assert.equal(frame.isAlwaysOnTop(), true, 'frames stay on top')
    assert.equal(frame.isFocused(), false, 'frames never take the focus')
    assert.equal(frame.isFocusable(), false)
  }
  const bounds = handsWindows('frame').map((win) => win.getBounds())
  for (const display of displays) assert(bounds.some((b) => b.x === display.bounds.x && b.y === display.bounds.y && b.width === display.bounds.width), 'a frame covers each screen')
  const work = screen.getPrimaryDisplay().workArea
  const at = pill().getBounds()
  assert.equal(pill().isFocused(), false, 'the pill does not take the focus')
  assert(Math.abs(at.x + at.width / 2 - (work.x + work.width / 2)) <= 1 && at.y === work.y + 14, 'top center of the main screen')
  await until(async () => (await inPill(`document.querySelector('.hands-title')?.textContent`)) === 'Rinari está usando tu PC', 'the pill says it')
  assert.equal(await inPill(`document.querySelector('.hands-label').textContent`), 'Hizo clic en «Enviar»')
  await pillShot('pill')

  // Lo que pasa después: el renderer lo vuelve a publicar.
  await publish(view({ paused: true, label: 'Se detuvo: tocaste el mouse o el teclado' }))
  await until(async () => (await inPill(`document.querySelector('.hands-title').textContent`)).startsWith('Rinari se detuvo'), 'the pause shows')
  await pillShot('pill-paused')

  // «Detener», con un clic de verdad en la píldora.
  const { x, y } = await inPill(`(() => { const r = document.querySelector('[data-testid="hands-stop"]').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`)
  pill().webContents.sendInputEvent({ type: 'mouseMove', x, y })
  pill().webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y })
  pill().webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y })
  await until(async () => (await evaluate('window.__handsStops')) === 1, '«Detener» reaches the main renderer')

  // Terminó: el marco y la píldora se van.
  await publish(view({ active: false, label: null, chats: 0 }))
  await until(() => !pill()?.isVisible() && handsWindows('frame').every((win) => !win.isVisible()), 'everything goes away')
})
