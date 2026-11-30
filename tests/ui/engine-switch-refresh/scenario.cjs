// Cuando el Engine de este equipo cambia de conexión sin que el renderer lo
// pida (main lo reinicia, se cae y vuelve), la app tiene que recargar lo que
// venía de la conexión anterior: la lista de conversaciones y el catálogo de
// modelos. Antes la lista seguía siendo la vieja hasta pulsar «Nueva
// conversación» y el pie de cada respuesta decía «Ejecutado por mdl_…» (0.4.5,
// puntos 3 y 4).
//
// El reinicio se pide por el preload, por fuera de los hooks del renderer: el
// renderer solo oye los avisos de estado. Y elegir dónde nace una conversación
// nueva (`engines.use`, plan «Entornos» E2) ya no reconecta nada.
const assert = require('node:assert/strict')
const { command, evaluate, report, scenario, screenshot, useLocalModel, wait } = require('../harness.cjs')

const asideHas = (text) => `Boolean(document.querySelector('aside')?.innerText.includes(${JSON.stringify(text)}))`
const status = () => evaluate('window.rinariDesktop.engine.status()')

scenario(async () => {
  await wait(`(async () => (await window.rinariDesktop.engine.status()).state === 'ready')()`, 60_000)
  const before = await status()
  assert.equal(typeof before.connection, 'number', `the host names the live connection: ${JSON.stringify(before)}`)

  // Elegir el entorno de las conversaciones nuevas no reinicia el Engine.
  await evaluate(`window.rinariDesktop.engines.use('local')`)
  assert.equal((await status()).connection, before.connection, 'choosing where new conversations start does not reconnect')

  // Cambios hechos fuera del renderer: una conversación y un modelo nuevos.
  await useLocalModel()
  await command('session_create', { chat: true, title: 'Creada fuera de la ventana' })
  assert.equal(await evaluate(asideHas('Creada fuera de la ventana')), false, 'the renderer does not know yet')

  // Mientras el Engine se reinicia la app sigue abierta: la pantalla de
  // arranque taparía lo que se estaba haciendo; lo dice el aviso de arriba.
  await evaluate(`(() => {
    window.__switch = { splash: false, banner: false }
    const look = () => {
      if (document.querySelector('.startup')) window.__switch.splash = true
      if (document.querySelector('[data-testid="engine-banner"]')) window.__switch.banner = true
    }
    window.__switchObserver = new MutationObserver(look)
    window.__switchObserver.observe(document.body, { childList: true, subtree: true })
  })()`)

  await evaluate(`window.rinariDesktop.engine.restart()`)
  await wait(`(async () => (await window.rinariDesktop.engine.status()).state === 'ready')()`, 60_000)
  const after = await status()
  assert.notEqual(after.connection, before.connection, 'a new connection after the restart')
  await wait(`!document.querySelector('[data-testid="engine-banner"]')`, 30_000)
  const seen = await evaluate(`(() => { window.__switchObserver.disconnect(); return window.__switch })()`)
  assert.equal(seen.splash, false, 'the app stays open while the Engine restarts')
  assert.equal(seen.banner, true, 'the banner says it is reconnecting')

  // Sin recargar la ventana: la lista y el catálogo son los de la conexión nueva.
  await wait(asideHas('Creada fuera de la ventana'), 30_000)
  await evaluate(`[...document.querySelectorAll('aside button, aside a')].find((el) => el.innerText.includes('Creada fuera de la ventana'))?.click()`)
  await wait(`document.querySelector('.composer-model-controls')?.innerText.includes('prueba-local')`, 30_000)
  await screenshot('after-switch')
  report({ passed: ['the host names each connection', 'choosing where new conversations start keeps the connection', 'the app stays open with a banner while the Engine restarts', 'the list reloads after a new connection', 'the composer shows a model of the new catalog'] })
}, { width: 1300, height: 820 })
