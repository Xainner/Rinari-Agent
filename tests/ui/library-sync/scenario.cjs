// Tu biblioteca entre entornos (plan «Entornos», E7b) contra un Rinari Gateway
// real (tests/ui/gateway.mjs). Esta app solo se empareja: el Gateway sincroniza
// solo, al conectarse la PC y cuando un lado dice que su biblioteca cambió.
//   1. Antes de emparejar, Ajustes → Tu biblioteca dice que vive solo aquí.
//   2. Al emparejar, la skill y las instrucciones para todo de esta PC llegan
//      al servidor; una personalidad creada en el servidor llega aquí.
//   3. La página dice cuándo se sincronizó; editar las instrucciones aquí las
//      lleva al servidor.
//   4. Un proveedor con clave llega al servidor sin ella: «Falta conectar».
//   5. La misma skill cambiada en los dos lados a la vez deja una copia
//      apagada; «Quedarme con las dos» la enciende y viaja.
//   6. Quitarla en el servidor la deja en la papelera de aquí; «Restaurar» la
//      devuelve y vuelve a viajar.
// Sin Gateway queda la parte de la app: la biblioteca vive solo aquí.
const assert = require('node:assert/strict')
const { existsSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const { click, clickText, command, delay, evaluate, input, menuShortcut, report, scenario, screenshot, wait, ui } = require('../harness.cjs')

const gatewayFile = join(ui.data, 'gateway.json')
const gateway = existsSync(gatewayFile) ? JSON.parse(readFileSync(gatewayFile, 'utf8')) : null

const SKILL = (text) => ['---', 'name: cortar-video', 'description: Corta un video en clips.', '---', '', text, ''].join('\n')
const remoteState = (id) => `(async () => {
  const view = await window.rinariDesktop.engines.list()
  return (view.statuses ?? []).find((item) => item.engine === ${JSON.stringify(id)}) ?? null
})()`
const pageHas = (text) => `Boolean(document.querySelector('[data-testid="library-settings"]')?.innerText.includes(${JSON.stringify(text)}))`

async function openSettings(section) {
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText(section, 'nav button')
}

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

const skills = async (engine) => (await command('skill_list', {}, engine)).skills
const skillNamed = async (engine, name) => (await skills(engine)).find((skill) => skill.name === name) ?? null

async function exercise() {
  // -- 1. solo aquí ------------------------------------------------------------------
  await openSettings('Tu biblioteca')
  await wait(`Boolean(document.querySelector('[data-testid="library-empty"]'))`, 30_000)
  await wait(`document.querySelector('[data-testid="library-kinds"] [data-kind="skill"]')?.innerText.includes('cortar-video') === true`)
  await wait(`document.querySelector('[data-testid="library-instructions"]')?.value === 'Responde en español.\\n'`)
  await screenshot('alone')
  if (!gateway) {
    report({ skipped: ['real Gateway: set RINARI_E2E_GATEWAY and RINARI_E2E_GATEWAY_ENGINE'] })
    return
  }

  // -- 2. emparejar y la primera sincronización --------------------------------------
  await clickText('Entornos', 'nav button')
  await wait(`Boolean(document.querySelector('#server-link'))`)
  await input('#server-link', gateway.uri)
  await clickText('Emparejar')
  await wait(`document.body.innerText.includes('Emparejado con 127.0.0.1:')`, 30_000)
  const paired = (await evaluate('window.rinariDesktop.engines.list()')).remotes[0]
  assert.ok(paired, 'the server is stored')
  await wait(`(async () => (await ${remoteState(paired.id)})?.state === 'ready')()`, 60_000)

  const there = await until(() => skillNamed(paired.id, 'cortar-video'), 90_000, 'the skill reaches the server')
  assert.equal(there.enabled, true, 'it arrives turned on')
  await until(async () => (await command('instructions_global_get', {}, paired.id)).content === 'Responde en español.\n', 60_000, 'RINARI.md reaches the server')

  await command('soul_create', { id: 'juno', name: 'Juno', identity: 'Eres Juno, cálida y precisa.' }, paired.id)
  await until(async () => (await command('soul_list', {}, 'local')).souls?.some((soul) => soul.id === 'juno'), 60_000, 'the soul reaches this computer')

  // -- 3. la página con el servidor ------------------------------------------------------
  await clickText('Tu biblioteca', 'nav button')
  await wait(`Boolean(document.querySelector('[data-testid="library-hub"]'))`, 30_000)
  await wait(`/^Sincronizado /.test(document.querySelector('[data-testid="library-synced"]')?.textContent ?? '')`, 30_000)
  await wait(`document.querySelector('[data-testid="library-kinds"] [data-kind="soul"]')?.innerText.includes('Juno') === true`, 30_000)
  assert.equal(await evaluate(`Boolean(document.querySelector('[data-testid="library-empty"]'))`), false, 'no longer «only here»')
  await screenshot('synced')

  await input('[data-testid="library-instructions"]', 'Responde en español y explica antes de cambiar.')
  await click('[data-testid="library-instructions-save"]')
  await until(async () => (await command('instructions_global_get', {}, paired.id)).content === 'Responde en español y explica antes de cambiar.\n', 60_000, 'edited instructions reach the server')

  // -- 4. lo que llega sin su clave ----------------------------------------------------------
  await command('provider_create', { alias: 'nube-e2e', provider_type: 'openai', endpoint: 'https://llm.e2e.invalid/v1', account_hint: 'cuenta-e2e', secret: 'e2e-clave-que-no-viaja' }, 'local')
  await until(async () => (await command('provider_list', {}, paired.id)).providers?.some((provider) => provider.alias === 'nube-e2e'), 60_000, 'the provider reaches the server')
  await wait(`[...document.querySelectorAll('[data-testid="library-missing"]')].some((row) => row.innerText.includes('nube-e2e'))`, 30_000)
  const missing = await evaluate(`[...document.querySelectorAll('[data-testid="library-missing"]')].map((row) => row.innerText).join(' | ')`)
  assert.match(missing, /nube-e2e · en /, `says where it still needs connecting: ${missing}`)
  await screenshot('missing')

  // -- 5. dos versiones a la vez -------------------------------------------------------------
  await Promise.all([
    command('skill_write', { name: 'cortar-video', content: SKILL('Versión del servidor: usa ffmpeg con -c copy.') }, paired.id),
    command('skill_write', { name: 'cortar-video', content: SKILL('Versión de esta PC: corta en los silencios.') }, 'local'),
  ])
  await wait(`Boolean(document.querySelector('[data-testid="library-conflict"]'))`, 90_000)
  const copy = await evaluate(`document.querySelector('[data-testid="library-conflict"]').dataset.skill`)
  assert.match(copy, /^cortar-video-/, `the copy keeps the name with the environment: ${copy}`)
  assert.equal((await skillNamed('local', copy))?.enabled, false, 'the copy arrives turned off')
  await evaluate(`document.querySelector('[data-testid="library-conflicts"]').scrollIntoView({ block: 'center' })`)
  await delay(300)
  await screenshot('conflict')
  await click('[data-testid="library-conflict"] [data-keep="both"]')
  await wait(`!document.querySelector('[data-testid="library-conflict"]')`, 30_000)
  await until(async () => (await skillNamed(paired.id, copy))?.enabled === true, 90_000, 'keeping both travels to the server')

  // -- 6. papelera ---------------------------------------------------------------------------
  await command('skill_remove', { name: copy }, paired.id)
  await wait(`[...document.querySelectorAll('[data-testid="library-trash-item"]')].some((row) => row.dataset.skill === ${JSON.stringify(copy)})`, 90_000)
  assert.equal(await skillNamed('local', copy), null, 'removed here too')
  await evaluate(`document.querySelector('[data-testid="library-trash"]').scrollIntoView({ block: 'center' })`)
  await delay(300)
  await screenshot('trash')
  await evaluate(`[...document.querySelectorAll('[data-testid="library-trash-item"]')].find((row) => row.dataset.skill === ${JSON.stringify(copy)}).querySelector('button').click()`)
  await until(() => skillNamed('local', copy), 30_000, 'restored here')
  await until(() => skillNamed(paired.id, copy), 90_000, 'and back on the server')
  await wait(`!document.querySelector('[data-testid="library-trash-item"]')`, 30_000)
  await wait(pageHas('Al día'), 60_000)
}

scenario(exercise, { timeout: 330_000 })
