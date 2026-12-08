// Copiar una clave a otro entorno (plan «Entornos», E7c, D30) contra un Rinari
// Gateway real (tests/ui/gateway.mjs). La biblioteca lleva un proveedor y un
// conector remoto al servidor sin su clave; desde «Falta conectar», «Copiar
// desde este equipo» la pasa sellada para el servidor.
//   1. Un proveedor con clave escrita aquí llega al servidor sin ella.
//   2. «Copiar desde este equipo» lo deja conectado allí; la fila se va.
//   3. Lo mismo con el token y una cabecera secreta de un conector remoto.
//   4. Lo que vuelve a la ventana nunca trae la clave ni el sobre.
// Sin Gateway se salta: hacen falta dos entornos.
const assert = require('node:assert/strict')
const { existsSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const { clickText, command, delay, evaluate, input, menuShortcut, report, scenario, screenshot, wait, ui } = require('../harness.cjs')

const gatewayFile = join(ui.data, 'gateway.json')
const gateway = existsSync(gatewayFile) ? JSON.parse(readFileSync(gatewayFile, 'utf8')) : null

const PROVIDER_KEY = 'e2e-clave-sellada-para-el-servidor'
const TOKEN = 'e2e-token-sellado'
const HEADER = 'e2e-cabecera-sellada'

const remoteState = (id) => `(async () => {
  const view = await window.rinariDesktop.engines.list()
  return (view.statuses ?? []).find((item) => item.engine === ${JSON.stringify(id)}) ?? null
})()`
const missingRow = (name) => `[...document.querySelectorAll('[data-testid="library-missing"]')].find((row) => row.innerText.includes(${JSON.stringify(name)}))`

/** Espera a que algo sea cierto preguntando a un Engine (no al DOM). */
async function until(check, timeout = 90_000, what = 'condition') {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`${what}: not reached in ${timeout / 1000}s`)
    await delay(500)
  }
}

const libraryItem = async (engine, kind, label) =>
  ((await command('library_view', {}, engine)).items ?? []).find((item) => item.kind === kind && item.label === label) ?? null

async function copyFromHere(name) {
  await wait(`Boolean(${missingRow(name)}?.querySelector('[data-testid="library-copy-key"]'))`, 60_000)
  await evaluate(`${missingRow(name)}.scrollIntoView({ block: 'center' })`)
  await delay(300)
  await evaluate(`${missingRow(name)}.querySelector('[data-testid="library-copy-key"]').click()`)
}

async function exercise() {
  if (!gateway) {
    report({ skipped: ['real Gateway: set RINARI_E2E_GATEWAY and RINARI_E2E_GATEWAY_ENGINE'] })
    return
  }
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Entornos', 'nav button')
  await wait(`Boolean(document.querySelector('#server-link'))`)
  await input('#server-link', gateway.uri)
  await clickText('Emparejar')
  await wait(`document.body.innerText.includes('Emparejado con 127.0.0.1:')`, 30_000)
  const paired = (await evaluate('window.rinariDesktop.engines.list()')).remotes[0]
  assert.ok(paired, 'the server is stored')
  await wait(`(async () => (await ${remoteState(paired.id)})?.state === 'ready')()`, 60_000)
  const status = await evaluate(remoteState(paired.id))
  assert.equal(status.capabilities?.secret_copy_v1, true, 'the server can receive keys')
  assert.match(status.environment?.public_key ?? '', /^x25519:/, 'its hello brings its public key')

  // -- 1. llega sin su clave ---------------------------------------------------------
  await command('provider_create', { alias: 'nube-e2e', provider_type: 'openai', endpoint: 'https://llm.e2e.invalid/v1', account_hint: 'cuenta-e2e', secret: PROVIDER_KEY }, 'local')
  const arrived = await until(() => libraryItem(paired.id, 'provider', 'nube-e2e'), 90_000, 'the provider reaches the server')
  assert.equal(arrived.connected, false, 'it arrives without its key')

  await clickText('Tu biblioteca', 'nav button')
  await wait(`Boolean(${missingRow('nube-e2e')})`, 60_000)
  await screenshot('missing')

  // -- 2. copiar desde este equipo ---------------------------------------------------------
  await copyFromHere('nube-e2e')
  await until(async () => (await libraryItem(paired.id, 'provider', 'nube-e2e'))?.connected === true, 30_000, 'the provider is connected on the server')
  await wait(`!${missingRow('nube-e2e')}`, 30_000)
  await wait(`document.body.innerText.includes('nube-e2e ya está conectado en')`, 10_000)
  await screenshot('copied')

  // -- 3. un conector remoto con token y cabecera secreta --------------------------------------
  await command('mcp_create', {
    name: 'docs-e2e',
    transport: 'http',
    url: 'https://mcp.e2e.invalid/mcp',
    auth: { kind: 'bearer', token: TOKEN },
    headers: { 'X-Api-Key': { value: HEADER, secret: true }, 'X-Team': 'core' },
  }, 'local')
  await until(async () => (await libraryItem(paired.id, 'mcp_remote', 'docs-e2e'))?.needs_secret === true, 90_000, 'the connector reaches the server without its secrets')
  await copyFromHere('docs-e2e')
  await until(async () => (await libraryItem(paired.id, 'mcp_remote', 'docs-e2e'))?.needs_secret === false, 30_000, 'the connector has its secrets on the server')
  await wait(`!${missingRow('docs-e2e')}`, 30_000)

  // -- 4. la ventana no ve la clave ----------------------------------------------------------------
  const key = arrived.key
  const again = await evaluate(`window.rinariDesktop.engines.copySecret(${JSON.stringify({ from: 'local', to: paired.id, kind: 'provider', key })})`)
  assert.deepEqual(again, { kind: 'provider', key, filled: ['api_key'] }, 'only what was filled comes back')
  const text = JSON.stringify(again)
  for (const secret of [PROVIDER_KEY, TOKEN, HEADER]) assert.ok(!text.includes(secret), 'no secret reaches the window')
  report({ provider: 'connected', connector: 'connected' })
}

scenario(exercise, { timeout: 300_000 })
