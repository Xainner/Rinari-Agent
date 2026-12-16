// La autonomía de Presencia (idea-presencia §5): en Ajustes → Presencia →
// Autonomía se ponen horas de silencio y topes (el Engine los guarda); en su
// conversación le pides un encargo; cuando un chat tuyo termina, el encargo
// la despierta sola: abre un chat aparte, te avisa y queda en «Hice sola» con
// su costo. «Deshacer» archiva el chat que abrió y el freno la pausa.
const assert = require('node:assert/strict')
const { click, clickText, command, delay, evaluate, input, menuShortcut, report, scenario, screenshot, until, useLocalModel, wait } = require('../harness.cjs')

const SWITCH = '[data-testid="presence-settings"] button[role="switch"]'
const has = (selector) => `Boolean(document.querySelector(${JSON.stringify(selector)}))`
const text = (selector) => `document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`
const presence = async () => (await command('presence_get')).presence
const orders = async () => (await command('presence_orders_list')).orders
const actions = async () => (await command('presence_actions_list', {})).actions
const opened = async () => (await command('session_list', {})).sessions.find((row) => row.title === 'Revisar el chat') ?? null

async function send(message) {
  await wait(has('.composer-surface textarea'))
  await input('.composer-surface textarea', message)
  await click('.composer-surface button[aria-label="Enviar mensaje"]')
}

scenario(async () => {
  await useLocalModel()

  // Ajustes → Presencia: encenderla; aparece su autonomía.
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Presencia', 'nav button')
  await wait(has(SWITCH))
  await click(SWITCH)
  await until(async () => (await presence()).enabled === true, 'the Engine stores it on')
  await wait(has('[data-testid="presence-autonomy-settings"]'))
  assert.deepEqual((await presence()).autonomy.quiet_hours, null, 'no quiet hours by default')

  // Horas de silencio y un tope por día: el Engine los guarda.
  await click('[data-testid="presence-autonomy-quiet"]')
  await until(async () => (await presence()).autonomy.quiet_hours?.start === '22:00', 'the Engine stores the quiet hours')
  await wait(has('[data-testid="presence-autonomy-quiet-hours"]'))
  // Como quien hace clic en el campo, escribe y sale: sin foco, blur() no avisa a React.
  await evaluate(`document.querySelector('[data-testid="presence-autonomy-budget-day"]').focus()`)
  await input('[data-testid="presence-autonomy-budget-day"]', '5')
  await evaluate(`document.querySelector('[data-testid="presence-autonomy-budget-day"]').blur()`)
  await until(async () => (await presence()).autonomy.budget_day_usd === 5, 'the Engine stores the day cap')
  await screenshot('settings-autonomy')
  // Sin horas de silencio para el resto: el escenario corre a cualquier hora.
  await click('[data-testid="presence-autonomy-quiet"]')
  await until(async () => (await presence()).autonomy.quiet_hours === null, 'quiet hours off again')

  // En su conversación se le pide un encargo.
  await click('button[aria-label="Volver"]')
  await wait(has('[data-testid="presence-stage"]'))
  await send('Cuando termine uno de mis chats, revisa qué hizo.')
  await wait(`document.querySelector('.conversation-enter')?.innerText.includes('LO VIGILO')`, 60_000)
  const [order] = await orders()
  assert.ok(order, 'the order is stored in the Engine')
  assert.deepEqual(order.categories, ['chat_finished'])

  // Un chat tuyo termina: el encargo la despierta sola.
  const chat = (await command('session_create', { chat: true, title: 'Chat del dueño' })).session.id
  await command('turn_start', { session_id: chat, message: 'CHAT-DEL-DUENO: resume el README.' })
  await until(async () => (await actions()).some((item) => item.status === 'done'), 'her action is logged', 90_000)
  const [action] = await actions()
  assert.equal(action.trigger, 'order')
  assert.equal(action.order_id, order.id)
  assert.equal(action.attention, 'now')
  assert.equal(action.summary, 'El chat del dueño terminó bien; abrí uno para revisarlo.')
  assert.ok(action.input_tokens + action.output_tokens > 0, 'the turn\'s tokens are counted')
  assert.deepEqual(action.undo.map((step) => step.kind), ['archive_chat'])
  const theirs = await opened()
  assert.ok(theirs, 'the chat she opened is listed')

  // Te avisa: la campana lo guarda.
  await until(async () => (await evaluate(`localStorage.getItem('rinari.notifications.v1') ?? ''`)).includes('Rinari te avisa'), 'the bell keeps her notice')

  // «Su día»: lo que hizo sola, con su encargo.
  await click('[data-testid="presence-full-toggle"]')
  await wait(has('[data-testid="presence-did"]'))
  await wait(`document.querySelector('[data-testid="presence-did"]').innerText.includes('abrí uno para revisarlo')`)
  await wait(`document.querySelector('[data-testid="presence-orders"]').innerText.includes('Lo hizo 1 vez')`)
  assert.match(await evaluate(text('[data-testid="presence-did"]')), /Encargo: «Cuando termine uno de mis chats/)
  await delay(400)
  await screenshot('su-dia-hice-sola')

  // «Deshacer» archiva el chat que abrió.
  await click('[data-testid="presence-action-undo"]')
  await until(async () => (await command('session_get', { reference: theirs.id })).session.state === 'archived', 'the chat she opened is archived')
  await wait(`!document.querySelector('[data-testid="presence-action-undo"]')`)

  // El freno: se pausa y el Engine lo guarda; se reanuda igual.
  await click('[data-testid="presence-auto-pause"]')
  await until(async () => (await presence()).autonomy.paused === true, 'the Engine stores the brake')
  await wait(`document.querySelector('[data-testid="presence-auto-brake"]').innerText.includes('Autonomía en pausa')`)
  await screenshot('paused')
  await click('[data-testid="presence-auto-pause"]')
  await until(async () => (await presence()).autonomy.paused === false, 'resumed')

  report({ passed: [
    'Settings → Presence → Autonomy stores quiet hours and a day cap in the Engine',
    'asking her in her conversation makes a standing order in the Engine',
    'a chat of the owner that finishes wakes her through the order, on her own',
    'her action is logged with its trigger, attention, summary, tokens and what can be undone',
    'her «now» reaches the bell',
    '«Su día» shows «Hice sola» with the order and «Encargos» with how often it fired',
    '«Deshacer» archives the chat she opened',
    'the brake pauses and resumes her, stored in the Engine',
  ] })
}, { width: 1400, height: 900 })
