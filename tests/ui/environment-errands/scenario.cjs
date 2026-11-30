// Encargos entre entornos (plan «Entornos», E6a) contra un Rinari Gateway real
// (tests/ui/gateway.mjs): esta app conectada a su servidor y ofrecida por él.
//   1. Una conversación del servidor le pide un paso a esta PC: el turno sigue
//      sin esperar, la PC lo hace en su conversación de encargos (marcada en
//      la lista con el nombre del servidor) y el informe despierta la
//      conversación del servidor, que lo muestra como una línea, no como un
//      mensaje del dueño.
//   2. Al revés: una conversación de esta PC le pide un paso al servidor. La
//      app pasa el pedido al servidor, que lo enruta; el informe vuelve aquí.
// Los chats (Telegram y demás) están en las pruebas del Gateway, con un canal
// simulado. Sin Gateway queda la parte de la app: nada que encargar.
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
const asideHas = (text) => `Boolean(document.querySelector('aside')?.innerText.includes(${JSON.stringify(text)}))`
const mainHas = (text) => `Boolean(document.querySelector('main')?.innerText.includes(${JSON.stringify(text)}))`

async function openServers() {
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Entornos', 'nav button')
  await wait(`Boolean(document.querySelector('#server-link'))`)
}

async function closeSettings() {
  // Back to the conversations, with both environments connected.
  await reload()
}

/** Lo que este Engine ve de otro: su id y si está en línea, por el listado del servidor. */
async function serverSees(environment) {
  const signIn = await fetch(`${gateway.panel}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-rinari-panel': '1' },
    body: JSON.stringify({ password: gateway.password }),
  })
  assert.equal(signIn.status, 204, 'panel sign-in')
  const cookie = signIn.headers.get('set-cookie').split(';')[0]
  const code = await fetch(`${gateway.panel}/api/devices/pair`, { method: 'POST', headers: { cookie, 'x-rinari-panel': '1' } })
  const paired = await fetch(`${gateway.remote}/remote/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: (await code.json()).code, name: 'Comprobación' }),
  })
  const { token } = await paired.json()
  const listed = await (await fetch(`${gateway.remote}/remote/v1/environments`, { headers: { authorization: `Bearer ${token}` } })).json()
  return listed.environments.find((row) => row.id === environment) ?? null
}

/**
 * Opens the row with this title. An errand conversation takes the title of the
 * one that asked, so `errand` says which of the two rows it is.
 */
async function openConversation(title, { errand = false } = {}) {
  const pick = `[...document.querySelectorAll('aside li.group')].find((row) => row.innerText.includes(${JSON.stringify(title)}) && Boolean(row.querySelector('[data-testid="session-errand-icon"]')) === ${errand})`
  await wait(`Boolean(${pick})`, 30_000)
  await evaluate(`${pick}.querySelector('button').click()`)
  await delay(600)
}

async function exercise() {
  if (!gateway) {
    report({ skipped: ['real Gateway: set RINARI_E2E_GATEWAY and RINARI_E2E_GATEWAY_ENGINE'] })
    return
  }

  // -- emparejar, modelos y ofrecer este equipo ---------------------------------------
  await openServers()
  await input('#server-link', gateway.uri)
  await clickText('Emparejar')
  await wait(`document.body.innerText.includes('Emparejado con 127.0.0.1:')`, 30_000)
  const paired = (await engines()).remotes[0]
  assert.ok(paired, 'the server is stored')
  await wait(`(async () => (await ${remoteState(paired.id)})?.state === 'ready')()`, 60_000)
  await useLocalModel({ engine: 'local' })
  await useLocalModel({ engine: paired.id })
  const toggle = '[data-testid="outside-toggle"]'
  await wait(`Boolean(document.querySelector(${JSON.stringify(toggle)}))`)
  await click(toggle)
  await wait(`document.querySelector('[data-testid="outside-status"]')?.dataset.state === 'online'`, 60_000)
  await closeSettings()
  const local = await evaluate('window.rinariDesktop.engine.status()')
  const environment = local.environment?.id
  assert.ok(environment, 'this computer says which environment it is')
  for (let tries = 0; tries < 50; tries++) {
    if ((await serverSees(environment))?.state === 'online') break
    await delay(200)
  }
  assert.equal((await serverSees(environment))?.state, 'online', 'the server lists this computer online')
  // The server's Engine is told again (host.declare) once the computer registers.
  await delay(1500)

  // -- 1. del servidor a esta PC ------------------------------------------------------
  const onServer = (await command('session_create', { chat: true, title: 'Informe en la PC' }, paired.id)).session.id
  await command('turn_start', { session_id: onServer, message: 'PIDE-A-LA-PC: busca el informe en mi PC' }, paired.id)
  // The server's turn does not wait for the errand: it answers at once…
  await wait(asideHas('Informe en la PC'), 30_000)
  await openConversation('Informe en la PC')
  await wait(mainHas('ENCARGO ENVIADO A LA PC'), 60_000)
  // …the computer does it in its errand conversation, marked with where it came from…
  await wait(`[...document.querySelectorAll('aside [data-testid="session-errand-icon"]')].length >= 1`, 60_000)
  const errandHere = await evaluate(`(() => {
    const icon = document.querySelector('aside [data-testid="session-errand-icon"]')
    const row = icon?.closest('li')
    return { label: icon?.getAttribute('aria-label') ?? '', from: row?.querySelector('[data-testid="session-errand-from"]')?.textContent ?? '', title: row?.innerText ?? '' }
  })()`)
  assert.match(errandHere.label, /^Encargos de /, `the errand conversation says where its errands come from: ${JSON.stringify(errandHere)}`)
  assert.ok(errandHere.from, `with the server's name next to it: ${JSON.stringify(errandHere)}`)
  // …and its report wakes the server's conversation: a line, not the owner writing.
  await wait(mainHas('LA PC TERMINÓ'), 90_000)
  await wait(`Boolean(document.querySelector('main [data-testid="errand-report"]'))`, 30_000)
  const reportLine = await evaluate(`document.querySelector('main [data-testid="errand-report"]').innerText`)
  assert.match(reportLine, /Informe del encargo en/, `the report line: ${reportLine}`)
  await click('main [data-testid="errand-report"] button[aria-label="Desplegar"]')
  await wait(mainHas('INFORME DE LA PC'), 10_000)
  await screenshot('server-reads-pc-report')

  // The errand as the computer received it.
  const { sessions: hereSessions } = await command('session_list', {}, 'local')
  const errandSession = hereSessions.find((item) => item.lineage_kind === 'errand')
  assert.ok(errandSession, `the errand conversation lives on this computer: ${JSON.stringify(hereSessions.map((s) => [s.title, s.lineage_kind]))}`)
  assert.equal(errandSession.brief?.title, 'Informe en la PC', 'it keeps the title of the conversation that asked')
  await openConversation('Informe en la PC', { errand: true })
  await wait(`Boolean(document.querySelector('main [data-testid="errand-received"]'))`, 30_000)
  const received = await evaluate(`document.querySelector('main [data-testid="errand-received"]').innerText`)
  assert.match(received, /Encargo de/, `the errand line: ${received}`)
  assert.equal(await evaluate(`Boolean(document.querySelector('main [data-testid="user-message-bubble"]'))`), false, 'no bubble as if the owner wrote it')
  await screenshot('pc-errand-conversation')

  // -- 2. de esta PC al servidor ------------------------------------------------------
  const onPc = (await command('session_create', { chat: true, title: 'Revisar el servidor' }, 'local')).session.id
  await command('turn_start', { session_id: onPc, message: 'PIDE-AL-SERVIDOR: revisa el registro del servidor' }, 'local')
  await wait(asideHas('Revisar el servidor'), 30_000)
  await openConversation('Revisar el servidor')
  await wait(mainHas('ENCARGO ENVIADO AL SERVIDOR'), 60_000)
  await wait(mainHas('EL SERVIDOR TERMINÓ'), 90_000)
  await wait(`Boolean(document.querySelector('main [data-testid="errand-report"]'))`, 30_000)
  await click('main [data-testid="errand-report"] button[aria-label="Desplegar"]')
  await wait(mainHas('INFORME DEL SERVIDOR'), 10_000)
  const { sessions: serverSessions } = await command('session_list', {}, paired.id)
  const serverErrand = serverSessions.find((item) => item.lineage_kind === 'errand')
  assert.ok(serverErrand, 'the server did it in its own errand conversation')
  assert.equal(serverErrand.brief?.environment_id, environment, 'asked from this computer')
  await screenshot('pc-reads-server-report')

  report({
    passed: [
      'a server conversation sends an errand to this computer and goes on',
      'the computer does it in an errand conversation marked in the list',
      'the report wakes the server conversation as a report line',
      'the errand shows as received, not as the owner writing',
      'a conversation here sends an errand to the server through the app',
      'the server report comes back to this computer',
    ],
  })
}

scenario(exercise, { timeout: 420_000 })
