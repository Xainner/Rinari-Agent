// Rinari al lado de un chat (plan 0.4.6 §11.1, idea-presencia §3.3): con
// Presencia encendida, el botón «Rinari» de la barra de título abre su
// conversación en el panel lateral; lo que se le escribe ahí lleva el chat
// abierto de contexto («esto» es ese chat). `@Rinari …` desde la caja del chat
// le llega a ella, no al chat, y su respuesta se ve en el panel, que se abre
// solo. Su aviso («avísame cuando acabe») llega a la campana con sus palabras.
// Ctrl+Mayús+Espacio abre y cierra el panel.
const assert = require('node:assert/strict')
const { click, clickText, command, delay, evaluate, input, key, menuShortcut, report, scenario, screenshot, toggleDockView, until, useLocalModel, wait } = require('../harness.cjs')

const SWITCH = '[data-testid="presence-settings"] button[role="switch"]'
const SIDE = '[data-testid="presence-side"]'
const SIDE_BOX = `${SIDE} .composer-surface textarea`
const SIDE_SEND = `${SIDE} .composer-surface button[aria-label="Enviar mensaje"]`
// La caja del chat: la que no está dentro del panel lateral.
const MAIN_BOX = '.composer-surface textarea:not([data-testid="session-dock"] textarea)'
const MAIN_SEND = '.composer-surface button[aria-label="Enviar mensaje"]:not([data-testid="session-dock"] button)'
const has = (selector) => `Boolean(document.querySelector(${JSON.stringify(selector)}))`
const text = (selector) => `document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`
const presence = async () => (await command('presence_get')).presence
const mainChat = `[...document.querySelectorAll('.conversation-enter')].filter((el) => !el.closest('[data-testid="session-dock"]')).map((el) => el.innerText).join('\\n')`

scenario(async () => {
  await useLocalModel()

  // Ajustes → Presencia: encenderla.
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Presencia', 'nav button')
  await wait(has(SWITCH))
  await click(SWITCH)
  await until(async () => (await presence()).enabled === true, 'the Engine stores it on')
  await click('button[aria-label="Volver"]')
  await wait(has('[data-testid="presence-stage"]'))

  // Un chat normal que trabaja en lo suyo.
  await menuShortcut('new-chat', 'CmdOrCtrl+N')
  await wait(has(MAIN_BOX))
  await input(MAIN_BOX, 'CHAT-NORMAL: revisa el login.')
  await click(MAIN_SEND)
  await wait(`(${mainChat}).includes('LOGIN REVISADO')`, 60_000)

  // El botón «Rinari» de la barra de título abre su conversación al lado.
  await wait(has('.dock-view-bar button[data-view="presence"]'))
  await toggleDockView('presence')
  await wait(has(SIDE))
  await input(SIDE_BOX, 'resume esto')
  await click(SIDE_SEND)
  // Su modelo solo contesta así si recibió el chat abierto como contexto.
  await wait(`document.querySelector(${JSON.stringify(SIDE)}).innerText.includes('VEO «REVISAR LOGIN»')`, 60_000)
  const side = await evaluate(text(SIDE))
  assert.match(side, /resume esto/)
  assert.equal(side.includes('What the owner has in front of them'), false, 'the context is for the model, not shown')
  await delay(300)
  await screenshot('side-panel')

  // Lo cierra su botón; Ctrl+Mayús+Espacio lo abre y lo cierra.
  await toggleDockView('presence')
  await wait(`!${has(SIDE)}`)
  await menuShortcut('presence-panel', 'CmdOrCtrl+Shift+Space')
  await wait(has(SIDE))
  await menuShortcut('presence-panel', 'CmdOrCtrl+Shift+Space')
  await wait(`!${has(SIDE)}`)

  // @Rinari desde la caja del chat: «@» la ofrece, Tab la completa.
  await input(MAIN_BOX, '@ri')
  await wait(has('[data-testid="composer-rinari"]'))
  await evaluate(`document.querySelector(${JSON.stringify(MAIN_BOX)}).focus()`)
  await key('Tab')
  await wait(`document.querySelector(${JSON.stringify(MAIN_BOX)}).value === '@Rinari '`)
  await input(MAIN_BOX, '@Rinari avísame cuando acabe')
  await click(MAIN_SEND)
  // Le llega a ella: el panel se abre solo con su respuesta; el chat no lo recibe.
  await wait(has(SIDE))
  await wait(`document.querySelector(${JSON.stringify(SIDE)}).innerText.includes('TE AVISO CUANDO ACABE')`, 60_000)
  assert.equal((await evaluate(mainChat)).includes('avísame cuando acabe'), false, 'the chat does not get it')
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(MAIN_BOX)}).value`), '')

  // Su aviso desde ese turno llega a la campana con sus palabras.
  await until(async () => (await evaluate(`localStorage.getItem('rinari.notifications.v1') ?? ''`)).includes('Te aviso cuando acabe el login.'), 'the bell keeps her notice')
  await delay(300)
  await screenshot('mention')

  report({ passed: [
    'the «Rinari» button opens her conversation in the side panel of a chat',
    'what is written there reaches her model with the open chat as context, not shown in the chat',
    'Ctrl+Shift+Space opens and closes the side panel',
    '«@» offers Rinari, Tab completes it, and «@Rinari …» reaches her, not the chat',
    'her answer shows in the side panel, which opens by itself',
    'a notice she writes from that turn reaches the bell in her words',
  ] })
}, { width: 1500, height: 900 })
