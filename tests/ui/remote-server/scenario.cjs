// Ajustes → Entornos contra un Rinari Gateway real (tests/ui/gateway.mjs):
// emparejar con el enlace del panel, conversar con el Rinari del servidor
// mientras el de este equipo sigue conectado (plan «Entornos», E2), reconectar
// solo al abrir la app, ver cuando el panel revoca este equipo y olvidar el
// servidor.
const assert = require('node:assert/strict')
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { clickText, click, command, delay, evaluate, input, menuShortcut, reload, report, scenario, screenshot, useLocalModel, wait, ui } = require('../harness.cjs')

const gatewayFile = join(ui.data, 'gateway.json')
// Sin Gateway (tests/ui/gateway.mjs) queda la parte de la app: un servidor inalcanzable.
const gateway = existsSync(gatewayFile) ? JSON.parse(readFileSync(gatewayFile, 'utf8')) : null
const SKIPPED = ['real Gateway: set RINARI_E2E_GATEWAY and RINARI_E2E_GATEWAY_ENGINE']
const localFile = join(ui.data, 'local-engine.json')
const status = () => evaluate('window.rinariDesktop.engine.status()')
const engines = () => evaluate('window.rinariDesktop.engines.list()')
/** El estado del servidor emparejado, de la lista de entornos de main. */
const remoteState = (id) => `(async () => {
  const view = await window.rinariDesktop.engines.list()
  return (view.statuses ?? []).find((item) => item.engine === ${JSON.stringify(id)}) ?? null
})()`
const asideHas = (text) => `Boolean(document.querySelector('aside')?.innerText.includes(${JSON.stringify(text)}))`

async function openServers() {
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Entornos', 'nav button')
  await wait(`Boolean(document.querySelector('#server-link'))`)
}

// La página de Entornos (0.4.5, punto 2): tarjetas separadas, la lista sin
// servidores lo dice y «Emparejar» vive en el pie, junto a la nota de la clave.
async function checkLayout() {
  const layout = await evaluate(`(() => {
    const cards = [...document.querySelectorAll('[data-testid="server-settings"] .settings-card')].map((card) => card.getBoundingClientRect())
    const footer = document.querySelector('.server-pair-footer')?.getBoundingClientRect()
    const button = [...document.querySelectorAll('.server-pair-footer button')].find((b) => b.textContent.trim() === 'Emparejar')?.getBoundingClientRect()
    const empty = document.querySelector('[data-testid="server-empty"]')?.getBoundingClientRect()
    return { cards: cards.map((r) => ({ top: r.top, bottom: r.bottom })), footer: footer && { top: footer.top, bottom: footer.bottom }, button: button && { top: button.top, bottom: button.bottom }, empty: empty && { height: empty.height } }
  })()`)
  // Entornos, «Usar este equipo desde fuera» (E3) y emparejar.
  assert.equal(layout.cards.length, 3, `three cards: ${JSON.stringify(layout)}`)
  assert.ok(layout.cards[1].top - layout.cards[0].bottom >= 16, `the cards are apart: ${JSON.stringify(layout.cards)}`)
  assert.ok(layout.empty && layout.empty.height > 0, 'the list says there is no server yet')
  assert.ok(layout.footer && layout.button && layout.button.top >= layout.footer.top && layout.button.bottom <= layout.footer.bottom, `«Emparejar» sits in the footer: ${JSON.stringify(layout)}`)
}

async function panel(method, path) {
  const signIn = await fetch(`${gateway.panel}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-rinari-panel': '1' },
    body: JSON.stringify({ password: gateway.password }),
  })
  assert.equal(signIn.status, 204, 'panel sign-in')
  const cookie = signIn.headers.get('set-cookie').split(';')[0]
  return fetch(`${gateway.panel}${path}`, { method, headers: { cookie, 'x-rinari-panel': '1' } })
}

async function exercise() {
  const local = await status()
  assert.ok(!local.remote, 'starts on this computer')
  writeFileSync(localFile, JSON.stringify({ home_id: local.home_id }))

  await openServers()
  await checkLayout()
  await screenshot('servers-local')
  await input('#server-link', gateway.uri)
  await clickText('Emparejar')
  await wait(`document.body.innerText.includes('Emparejado con 127.0.0.1:')`, 30_000)
  const paired = (await engines()).remotes[0]
  assert.ok(paired, 'the server is stored')
  // Emparejar lo conecta junto a este equipo: nadie se desconecta.
  await wait(`(async () => (await ${remoteState(paired.id)})?.state === 'ready')()`, 60_000)
  const remote = await evaluate(remoteState(paired.id))
  assert.equal(remote.remote?.server, gateway.remote)
  assert.notEqual(remote.home_id, local.home_id, 'talks to the server Engine, not this one')
  const stillLocal = await status()
  assert.equal(stillLocal.state, 'ready', 'this computer stays connected')
  assert.equal(stillLocal.connection, local.connection, 'pairing does not reconnect this computer')
  assert.equal((await engines()).active, 'local', 'new conversations still start here until asked')
  await screenshot('paired')

  await clickText('Usar para nuevas', '[data-testid="server-settings"] li button')
  await wait(`(async () => (await window.rinariDesktop.engines.list()).active === ${JSON.stringify(paired.id)})()`, 30_000)
  assert.equal((await status()).connection, local.connection, 'choosing it does not reconnect anything')
  await screenshot('connected')

  // El modelo se configura en el Engine del servidor, por la conexión remota.
  await useLocalModel({ engine: paired.id })
  await reload()
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Nueva conversación') && b.textContent.includes('Ctrl')).click()`)
  await wait('Boolean(document.querySelector(".composer-surface textarea"))')
  // El chip del borrador dice dónde nacerá: en el servidor elegido, con el
  // nombre que el servidor dice de sí mismo (se emparejó solo con su dirección).
  const serverName = remote.environment?.name
  assert.ok(serverName, 'the server says its name in its hello')
  await wait(`document.querySelector('[data-testid="environment-chip"]')?.textContent.includes(${JSON.stringify(serverName)})`, 30_000)
  await delay(300)
  await input('.composer-surface textarea', 'Hola, servidor')
  await click('.composer-surface button[aria-label="Enviar mensaje"]')
  await wait(`document.body.innerText.includes('HOLA DESDE EL SERVIDOR')`, 60_000)
  await wait(asideHas('Saludo al servidor'), 30_000)
  // La lista une los dos entornos y marca la conversación del servidor.
  await wait(`[...document.querySelectorAll('aside [data-testid="environment-badge"]')].some((badge) => badge.dataset.engine === ${JSON.stringify(paired.id)})`, 30_000)
  await screenshot('chat-on-server')

  // Un archivo de este equipo se sube al servidor y vuelve como artifact descargable.
  const { sessions } = await command('session_list', {}, paired.id)
  const session = sessions.find((item) => item.title === 'Saludo al servidor')
  assert.ok(session, 'the conversation lives on the server')
  const { sessions: here } = await command('session_list', {}, 'local')
  assert.ok(!here.some((item) => item.title === 'Saludo al servidor'), 'and not on this computer')
  const note = join(ui.data, 'nota-local.txt')
  writeFileSync(note, 'CONTENIDO DESDE ESTE EQUIPO\n')
  const { attachments } = await command('attachment_prepare', {
    session_id: session.id,
    attachments: [{ id: 'att-1', path: note, name: 'nota-local.txt', source: 'native' }],
  })
  assert.match(attachments[0].uri ?? '', /^artifact:\/\//, 'the server imported the upload')
  const media = await evaluate(`window.rinariDesktop.files.media(${JSON.stringify({ session_id: session.id, path: attachments[0].uri })})`)
  assert.equal(readFileSync(media.path, 'utf8'), 'CONTENIDO DESDE ESTE EQUIPO\n', 'the artifact comes back from the server')
  assert.ok(media.path.startsWith(join(ui.data, 'profile', 'remote-files')), 'downloaded into the cache')
  report({ passed: ['pairs with the panel link', 'the server connects next to this computer', 'new conversations start on the server once chosen', 'a turn runs on the server and shows in the merged list with its badge', 'uploads an attachment and downloads its artifact'] })
}

async function restart() {
  const local = JSON.parse(readFileSync(localFile, 'utf8'))
  const view = await engines()
  const paired = view.remotes[0]
  assert.ok(paired, 'the server is still paired')
  assert.equal(view.active, paired.id, 'new conversations still start on the server')
  await wait(`(async () => (await ${remoteState(paired.id)})?.state === 'ready')()`, 60_000)
  assert.equal((await status()).home_id, local.home_id, 'this computer is connected too')
  await wait(asideHas('Saludo al servidor'), 30_000)
  await screenshot('reconnected')

  const devices = await (await panel('GET', '/api/devices')).json()
  const list = Array.isArray(devices) ? devices : devices.devices
  assert.equal(list.length, 1, 'one paired device')
  assert.equal((await panel('DELETE', `/api/devices/${list[0].device_id}`)).status, 204)

  await wait(`(async () => { const s = await ${remoteState(paired.id)}; return s?.state === 'failed' && (s.detail ?? '').startsWith('REMOTE_UNPAIRED') })()`, 30_000)
  // Este equipo sigue a lo suyo: sin pantalla de arranque ni aviso de conexión.
  assert.equal(await evaluate(`Boolean(document.querySelector('.startup'))`), false, 'the app stays open when the server revokes this device')
  assert.equal((await status()).state, 'ready', 'this computer stays connected')
  await openServers()
  await wait(`document.body.innerText.includes('Ya no está emparejado')`)
  await screenshot('revoked')

  await clickText('Usar para nuevas', '[data-testid="server-settings"] li button')
  await wait(`(async () => (await window.rinariDesktop.engines.list()).active === 'local')()`, 30_000)
  await clickText('Olvidar', '[data-testid="server-settings"] li button')
  await wait(`Boolean(document.querySelector('[role="alertdialog"]'))`)
  await clickText('Olvidar', '[role="alertdialog"] button')
  await wait(`(async () => (await window.rinariDesktop.engines.list()).remotes.length === 0)()`, 30_000)
  assert.equal((await status()).home_id, local.home_id, 'on this computer')
  await reload()
  await delay(500)
  assert.equal(await evaluate(asideHas('Saludo al servidor')), false, 'the server conversation is not on this computer')
  await screenshot('back-local')
  report({ passed: ['reconnects on start next to this computer', 'a revoked device leaves this computer working', 'revoked device shows as unpaired', 'forgetting the server leaves only this computer'] })
}

async function unreachable() {
  if (ui.phase === 'restart') {
    assert.equal((await engines()).remotes.length, 0, 'a failed pairing stores nothing')
    assert.ok(!(await status()).remote, 'a failed pairing leaves this computer in use')
    report({ passed: ['still on this computer after restart'], skipped: SKIPPED })
    return
  }
  await openServers()
  await checkLayout()
  await screenshot('servers-local')
  // 127.0.0.1:9 (discard) no escucha: el emparejamiento no llega.
  await input('#server-address', 'http://127.0.0.1:9')
  await input('#server-code', 'ABCD2345')
  await clickText('Emparejar')
  await wait(`document.querySelector('[role="alert"]')?.textContent.startsWith('No se pudo llegar al servidor')`, 30_000)
  assert.equal((await evaluate('window.rinariDesktop.engines.list()')).remotes.length, 0, 'nothing stored')
  assert.ok(!(await status()).remote)
  await screenshot('unreachable')
  report({ passed: ['the server page lays out its cards apart, says there is no server yet and keeps «Emparejar» in the footer', 'unreachable server shows its error', 'nothing stored'], skipped: SKIPPED })
}

scenario(async () => {
  if (!gateway) await unreachable()
  else if (ui.phase === 'restart') await restart()
  else await exercise()
}, { width: 1400, height: 900 })
