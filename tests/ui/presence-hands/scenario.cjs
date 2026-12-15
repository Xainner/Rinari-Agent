// Presencia con manos (plan 0.4.6 §9.2): en su conversación le pides algo,
// ella abre un chat normal con su mensaje (en el chat se lee «Mensaje recibido
// de Rinari», no como tuyo), el chat trabaja con acceso total y su informe la
// despierta («Informe recibido de …»). En Ajustes → Presencia se eligen los
// permisos de los chats que abre.
const assert = require('node:assert/strict')
const { click, clickText, command, delay, evaluate, input, menuShortcut, report, scenario, screenshot, until, useLocalModel, wait } = require('../harness.cjs')

const SWITCH = '[data-testid="presence-settings"] button[role="switch"]'
const PICKER = '[data-testid="presence-chat-permissions"]'
const has = (selector) => `Boolean(document.querySelector(${JSON.stringify(selector)}))`
const text = (selector) => `document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`
const presence = async () => (await command('presence_get')).presence
const opened = async () => (await command('session_list', {})).sessions.find((row) => row.title === 'Revisar README') ?? null

async function send(message) {
  await wait(has('.composer-surface textarea'))
  await input('.composer-surface textarea', message)
  await click('.composer-surface button[aria-label="Enviar mensaje"]')
}

scenario(async () => {
  await useLocalModel()

  // Ajustes → Presencia: encenderla; sus chats trabajan con acceso total por defecto.
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Presencia', 'nav button')
  await wait(has(SWITCH))
  await click(SWITCH)
  await until(async () => (await presence()).enabled === true, 'the Engine stores it on')
  await wait(has(PICKER))
  assert.match(await evaluate(text(PICKER)), /Acceso total/)
  assert.equal((await presence()).chat_permissions, 'full-access')
  await screenshot('settings-chats')
  const me = (await presence()).session.id

  // Se le pide en su conversación: abre un chat aparte y termina su turno.
  await click('button[aria-label="Volver"]')
  await wait(has('[data-testid="presence-stage"]'))
  await send('Abre un chat que revise el README y avísame cuando acabe.')
  await wait(`document.querySelector('.conversation-enter')?.innerText.includes('ABIERTO')`)

  // El informe del chat la despierta: una línea plegada y su respuesta corta.
  await wait(has('[data-testid="chat-report"]'), 60_000)
  await wait(`document.querySelector('.conversation-enter')?.innerText.includes('YA ACABÓ')`, 60_000)
  const line = await evaluate(text('[data-testid="chat-report"]'))
  assert.match(line, /Informe recibido de/)
  assert.match(line, /Revisar README/)
  assert.equal(await evaluate(`document.querySelector('.conversation-enter').innerText.includes('chats you were watching')`), false, 'the harness note is not shown')
  await click('[data-testid="chat-report"] .child-report-toggle')
  await wait(`document.querySelector('[data-testid="chat-report"]').innerText.includes('README REVISADO')`)
  await delay(300)
  await screenshot('presence-report')

  // El chat es uno normal, con acceso total, y su primer mensaje es de Rinari.
  const chat = await opened()
  assert(chat, 'the chat she opened is listed among the chats')
  assert.equal(chat.permission_profile, 'full-access')
  assert.notEqual(chat.lineage_kind, 'presence')
  await click('[data-testid="chat-report"] button.child-report-title')
  await wait(`!document.querySelector('[data-testid="presence-stage"]')`)
  await wait(has('[data-testid="presence-message"]'))
  await wait(`document.querySelector('.conversation-enter')?.innerText.includes('README REVISADO')`)
  const said = await evaluate(text('[data-testid="presence-message"]'))
  assert.match(said, /Mensaje recibido de/)
  assert.match(said, /Rinari/)
  assert.equal(await evaluate(has('[data-testid="user-message-bubble"]')), false, 'not shown as the owner\'s message')
  await screenshot('chat-from-rinari')

  // Su nombre lleva de vuelta a Presencia.
  await click('[data-testid="presence-message"] button.child-report-title')
  await wait(has('[data-testid="presence-stage"]'))
  assert.equal((await presence()).session.id, me)

  // Los del proyecto: el Engine lo guarda.
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Presencia', 'nav button')
  await wait(has(PICKER))
  await click(PICKER)
  await clickText('Los del proyecto', '[role="menuitem"]', { includes: true })
  await until(async () => (await presence()).chat_permissions === 'project', 'the Engine stores the project\'s permissions')
  await wait(`document.querySelector(${JSON.stringify(PICKER)}).innerText.includes('Los del proyecto')`)
  await screenshot('settings-project')

  report({ passed: [
    'the chats\' permissions show in Settings, full access by default',
    'Presencia opens a normal chat with her message and ends her turn',
    'the chat\'s report wakes her as a folded line, without the harness note',
    'the chat shows her message as Rinari\'s, not the owner\'s, and runs with full access',
    'her name in the chat leads back to her conversation',
    'choosing the project\'s permissions is stored in the Engine',
  ] })
}, { width: 1400, height: 900 })
