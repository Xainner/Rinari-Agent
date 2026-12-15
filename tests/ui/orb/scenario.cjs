// El orbe de Presencia en el escritorio (idea-orbe.md §3, plan 0.4.6 §8): con
// Presencia encendida aparece abajo a la derecha sin robar el foco, un clic
// abre la burbuja hacia el centro, desde ella se le habla, la respuesta se ve
// ahí mismo, Esc la recoge y el ajuste de Presencia lo esconde y lo trae.
const assert = require('node:assert/strict')
const { BrowserWindow, screen } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { click, clickText, delay, evaluate, menuShortcut, scenario, screenshot, ui, until, useLocalModel, wait } = require('../harness.cjs')

const PRESENCE = '[data-testid="presence-settings"] button[role="switch"]'
const ORB_SWITCH = '[data-testid="orb-switch"]'
const has = (selector) => `Boolean(document.querySelector(${JSON.stringify(selector)}))`
const calm = process.env.RINARI_UI_REDUCED_MOTION === '1'

/** La ventana del orbe, si existe. */
const orbWindow = () => BrowserWindow.getAllWindows().find((win) => !win.isDestroyed() && win.webContents.getURL().endsWith('/orb.html')) ?? null
const inOrb = (code) => orbWindow().webContents.executeJavaScript(code)
const waitOrb = (code, label) => until(async () => Boolean(orbWindow()) && Boolean(await inOrb(code).catch(() => false)), label ?? code)

async function orbShot(name) {
  await delay(300)
  writeFileSync(join(ui.output, `${name}.png`), (await orbWindow().webContents.capturePage()).toPNG())
}

/** Un clic de verdad dentro de la ventana del orbe. */
async function clickInOrb(selector) {
  const win = orbWindow()
  const { x, y } = await inOrb(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`)
  win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
  win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y })
  win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x, y })
}

scenario(async () => {
  await useLocalModel()
  assert.equal(orbWindow(), null, 'no orb while Presencia is off')

  // Ajustes → Presencia: encenderla trae el orbe; su ajuste está encendido.
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Presencia', 'nav button')
  await wait(has(PRESENCE))
  await click(PRESENCE)
  await wait(`document.querySelector(${JSON.stringify(PRESENCE)}).getAttribute('aria-checked') === 'true'`)
  await wait(`document.querySelector(${JSON.stringify(ORB_SWITCH)})?.getAttribute('aria-checked') === 'true'`)
  await screenshot('settings')

  await until(() => orbWindow()?.isVisible() === true, 'the orb shows up')
  const win = orbWindow()
  assert.equal(win.isAlwaysOnTop(), true, 'always on top')
  assert.equal(win.isFocused(), false, 'it does not steal the focus')
  assert.equal(ui.win.isFocused() || !win.isFocused(), true)
  const work = screen.getPrimaryDisplay().workArea
  const folded = win.getBounds()
  assert.deepEqual([folded.width, folded.height], [80, 80], 'only the orb while nothing happens')
  assert(folded.x + folded.width <= work.x + work.width && folded.x + folded.width > work.x + work.width - 40, 'at the right edge')
  assert(folded.y + folded.height <= work.y + work.height && folded.y + folded.height > work.y + work.height - 140, 'above the taskbar')
  await waitOrb(`document.querySelector('[data-testid="orb-button"]')?.dataset.state === 'idle'`)
  assert.equal(await inOrb(`document.querySelector('[data-testid="orb-stage"]').hasAttribute('data-calm')`), calm, 'calm motion follows the system')
  await orbShot('orb-idle')

  // Un clic abre la burbuja hacia el centro sin mover el orbe.
  await clickInOrb('[data-testid="orb-button"]')
  await waitOrb(has('[data-testid="orb-bubble"]'), 'the bubble opens')
  const open = orbWindow().getBounds()
  assert.deepEqual([open.width, open.height], [360, 520])
  assert.equal(open.x + open.width, folded.x + folded.width, 'the orb keeps its corner (right)')
  assert.equal(open.y + open.height, folded.y + folded.height, 'the orb keeps its corner (bottom)')
  await waitOrb(`document.activeElement?.dataset.testid === 'orb-input'`, 'the box has the focus')
  await orbShot('bubble-empty')

  // Se le habla desde la burbuja: es la misma conversación de Presencia.
  await inOrb(`(() => {
    const box = document.querySelector('[data-testid="orb-input"]')
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    set.call(box, '¿Cómo va todo?')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await clickInOrb('[data-testid="orb-send"]')
  await waitOrb(`document.querySelector('[data-testid="orb-ask"]')?.textContent === '¿Cómo va todo?'`, 'the question shows in the bubble')
  await waitOrb(`document.querySelector('[data-testid="orb-reply"]')?.textContent.includes('AQUÍ ESTOY')`, 'the reply shows in the bubble')
  // Con la burbuja abierta la respuesta ya se está viendo: no queda «sin leer».
  await waitOrb(`document.querySelector('[data-testid="orb-button"]').dataset.state === 'idle'`, 'read while open')
  await orbShot('bubble-reply')

  // Esc la recoge: el orbe vuelve a su tamaño, en el mismo sitio.
  orbWindow().webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  orbWindow().webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await until(() => orbWindow().getBounds().width === 80, 'Escape folds it')
  assert.deepEqual(orbWindow().getBounds(), folded)

  // El ajuste lo esconde y lo trae, con Presencia encendida.
  await click(ORB_SWITCH)
  await until(() => orbWindow()?.isVisible() !== true, 'the switch hides it')
  await click(ORB_SWITCH)
  await until(() => orbWindow()?.isVisible() === true, 'the switch brings it back')

  // Apagar Presencia lo quita.
  await click(PRESENCE)
  await until(() => orbWindow()?.isVisible() !== true, 'no orb without Presencia')
})
