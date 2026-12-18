// Cambiar de modelo desde el composer y enviar: arriba del turno, antes del
// primer mensaje del modelo nuevo, aparece el chip «A → B» (que dice «Se cambió
// de modelo de A a B»), una sola vez, y sigue en su sitio tras reiniciar la app
// y el Engine (#29).
const assert = require('node:assert/strict')
const { click, clickText, command, evaluate, input, reload, report, scenario, screenshot, titled, useLocalModel, wait } = require('../harness.cjs')

const PICKER = `.composer-surface button${titled('Elegir modelo')}`

const notice = '[data-testid="model-change"]'
const expected = 'Se cambió de modelo de prueba-local a prueba-dos.'

async function send(text, reply) {
  await input('.composer-surface textarea', text)
  await click('.composer-surface button[aria-label="Enviar mensaje"]')
  await wait(`document.body.innerText.includes(${JSON.stringify(reply)})`)
  await wait(`!document.querySelector('button[aria-label="Detener generación"]')`)
}
const notices = () => evaluate(`[...document.querySelectorAll(${JSON.stringify(notice)})].map(e=>e.getAttribute('aria-label'))`)
async function noticeFollowsReply() {
  assert.deepEqual(await notices(), [expected])
  // Arriba del turno: antes de la respuesta del modelo nuevo, no debajo.
  assert(await evaluate(`(() => {const n=document.querySelector(${JSON.stringify(notice)});const r=[...document.querySelectorAll('.markdown, [data-testid="turn-result"]')].find(e=>e.textContent.includes('RESPUESTA DOS'));return Boolean(r && (n.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING))})()`))
}

async function exercise() {
  await useLocalModel()
  await command('model_add', { provider: 'prueba-local', provider_model_id: 'fake-dos', alias: 'prueba-dos' })
  await command('session_create', { chat: true, title: 'Cambio de modelo' })
  await reload()
  await clickText('Cambio de modelo', 'aside button', { includes: true })
  await wait('Boolean(document.querySelector(".composer-surface"))')
  await send('Hola', 'RESPUESTA UNO')
  assert.deepEqual(await notices(), [], 'no notice for the first model of a conversation')
  await click(PICKER)
  await input('input[placeholder="Buscar modelos…"]', 'prueba-dos')
  await clickText('prueba-dos', '[data-radix-popper-content-wrapper] button', { includes: true })
  await wait(`document.querySelector(${JSON.stringify(PICKER)})?.textContent.includes('prueba-dos')`)
  await send('Sigue', 'RESPUESTA DOS')
  await noticeFollowsReply()
  await screenshot('notice')
  await send('Otra vez', 'RESPUESTA TRES')
  assert.deepEqual(await notices(), [expected], 'same model again: no new notice')
  report({ passed: ['no notice for the first model', 'one notice after the first text of the new model', 'no repeat while the model stays'] })
}

async function restart() {
  await clickText('Cambio de modelo', 'aside button', { includes: true })
  await wait(`document.body.innerText.includes('RESPUESTA TRES')`)
  await noticeFollowsReply()
  await screenshot('notice-after-restart')
  report({ passed: ['the notice is rebuilt in place after restarting the app and the Engine'] })
}

scenario(require('../harness.cjs').ui.phase === 'restart' ? restart : exercise, { width: 1400, height: 900 })
