// Seguir en otro entorno y mover la Presencia (plan «Entornos», E6b) contra un
// Rinari Gateway real (tests/ui/gateway.mjs): esta app y su servidor.
//   1. Una conversación de esta PC sigue en el servidor desde el menú de la
//      lista: el diálogo dice qué viaja, la nueva se abre allí con la anterior
//      como historial y «Viene de …», y la de aquí dice «Siguió en …».
//   2. La Presencia se mueve al servidor desde Ajustes → Entornos: allí queda
//      la suya y aquí un chat «Rinari (anterior)».
// Sin Gateway queda la parte de la app: nada a dónde seguir.
const assert = require('node:assert/strict')
const { existsSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const { click, clickText, command, delay, evaluate, input, menuShortcut, reload, report, scenario, screenshot, useLocalModel, wait, ui } = require('../harness.cjs')

const gatewayFile = join(ui.data, 'gateway.json')
const gateway = existsSync(gatewayFile) ? JSON.parse(readFileSync(gatewayFile, 'utf8')) : null

const engines = () => evaluate('window.rinariDesktop.engines.list()')
const remoteState = (id) => `(async () => {
  const view = await window.rinariDesktop.engines.list()
  return (view.statuses ?? []).find((item) => item.engine === ${JSON.stringify(id)}) ?? null
})()`
const mainHas = (text) => `Boolean(document.querySelector('main')?.innerText.includes(${JSON.stringify(text)}))`
const row = (title) => `[...document.querySelectorAll('aside li.group')].find((item) => item.innerText.includes(${JSON.stringify(title)}))`

async function openServers() {
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Entornos', 'nav button')
  await wait(`Boolean(document.querySelector('#server-link'))`)
}

async function exercise() {
  if (!gateway) {
    report({ skipped: ['real Gateway: set RINARI_E2E_GATEWAY and RINARI_E2E_GATEWAY_ENGINE'] })
    return
  }

  // -- emparejar y modelos ------------------------------------------------------------
  await openServers()
  await input('#server-link', gateway.uri)
  await clickText('Emparejar')
  await wait(`document.body.innerText.includes('Emparejado con 127.0.0.1:')`, 30_000)
  const paired = (await engines()).remotes[0]
  assert.ok(paired, 'the server is stored')
  await wait(`(async () => (await ${remoteState(paired.id)})?.state === 'ready')()`, 60_000)
  // Se emparejó solo con su dirección: se le llama por el nombre que dice de sí mismo.
  const serverName = (await evaluate(remoteState(paired.id))).environment?.name
  assert.ok(serverName, 'the server says its name in its hello')
  await useLocalModel({ engine: 'local' })
  await useLocalModel({ engine: paired.id })
  await reload()

  // -- 1. una conversación de esta PC sigue en el servidor -----------------------------
  const here = (await command('session_create', { chat: true, title: 'Informe trimestral' }, 'local')).session.id
  await command('turn_start', { session_id: here, message: 'Empieza el informe trimestral' }, 'local')
  await wait(`Boolean(${row('Informe trimestral')})`, 30_000)
  await evaluate(`${row('Informe trimestral')}.querySelector('button').click()`)
  await wait(mainHas('PRIMERA RESPUESTA EN LA PC'), 60_000)
  await wait(`(async () => !(await window.rinariDesktop.command('session_list', {}, 'local')).sessions.find((s) => s.id === ${JSON.stringify(here)})?.running)()`, 30_000)

  // The row's menu offers it.
  await evaluate(`${row('Informe trimestral')}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 80, clientY: 120 }))`)
  await wait(`Boolean(document.querySelector('[data-testid="session-continue-elsewhere"]'))`, 10_000)
  await click('[data-testid="session-continue-elsewhere"]')
  await wait(`Boolean(document.querySelector('[data-testid="continue-plan"]'))`, 30_000)
  const travels = await evaluate(`document.querySelector('[data-testid="continue-travels"]').innerText`)
  assert.match(travels, /mensajes/, `what travels: ${travels}`)
  await screenshot('continue-dialog')
  await click('[data-testid="continue-go"]')
  // The new one opens there, with the one before as its history.
  await wait(`Boolean(document.querySelector('[data-testid="chat-continued-from"]'))`, 60_000)
  await wait(mainHas('PRIMERA RESPUESTA EN LA PC'), 30_000)
  const fromChip = await evaluate(`document.querySelector('[data-testid="chat-continued-from"]').innerText`)
  assert.match(fromChip, /^Viene de /, `the chip: ${fromChip}`)
  const { sessions: there } = await command('session_list', {}, paired.id)
  const continued = there.find((s) => s.continued_from?.session_id === here)
  assert.ok(continued, `the server has it: ${JSON.stringify(there.map((s) => [s.title, s.continued_from]))}`)
  assert.equal(continued.title, 'Informe trimestral')
  // It goes on there.
  await command('turn_start', { session_id: continued.id, message: 'Sigue con el resumen' }, paired.id)
  await wait(mainHas('SIGUE EN EL SERVIDOR'), 60_000)
  await screenshot('continued-on-server')
  // The one here says where it went, and opens the one there.
  const { sessions: mine } = await command('session_list', {}, 'local')
  assert.equal(mine.find((s) => s.id === here)?.continued_to?.session_id, continued.id, 'the one here links the new one')
  await click('[data-testid="chat-continued-from"]')
  await wait(`Boolean(document.querySelector('[data-testid="chat-continued-to"]'))`, 30_000)
  await click('[data-testid="chat-continued-to"]')
  await wait(mainHas('SIGUE EN EL SERVIDOR'), 30_000)

  // -- 2. la Presencia se muda al servidor ---------------------------------------------
  const before = (await command('presence_set', { enabled: true }, 'local')).presence.session.id
  await reload()
  await openServers()
  await wait(`Boolean(document.querySelector('[data-testid="presence-home"]'))`, 30_000)
  await click('[data-testid="presence-home-select"]')
  await wait(`[...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')].some((item) => item.innerText.includes(${JSON.stringify(serverName)}))`, 10_000)
  await evaluate(`[...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')].find((item) => item.innerText.includes(${JSON.stringify(serverName)})).click()`)
  await clickText('Mover', 'button')
  await wait(`(async () => (await window.rinariDesktop.command('presence_get', {}, ${JSON.stringify(paired.id)})).presence.enabled === true)()`, 60_000)
  const theirs = (await command('presence_get', {}, paired.id)).presence.session
  const mineNow = (await command('presence_get', {}, 'local')).presence
  assert.equal(mineNow.enabled, false, 'here the mode is off')
  assert.notEqual(theirs.id, before, 'there it is its own conversation')
  const { sessions: after } = await command('session_list', {}, 'local')
  const released = after.find((s) => s.id === before)
  assert.equal(released?.title, 'Rinari (anterior)', 'the one here is a chat that says what it was')
  assert.equal(released?.continued_to?.session_id, theirs.id, 'and where she went on')
  await screenshot('presence-moved')

  report({
    passed: [
      'the row menu offers to continue in another environment and the dialog says what travels',
      'the conversation goes on in the server with its history and «Viene de …»',
      'the one here says «Siguió en …» and both open each other',
      'Presencia moves to the server from Settings → Environments; the one here becomes a chat',
    ],
  })
}

scenario(exercise, { timeout: 420_000 })
