// «Oye Rinari» con el detector real (idea-conversacion.md §6).
//
// Con RINARI_E2E_WAKE_WAV (un WAV donde alguien dice «Oye Rinari», con
// silencio antes y después) Chromium simula un micrófono que lo repite: la app
// captura el audio, el detector local corre en su proceso con los modelos del
// paquete, la oye y llama a Presencia. La capa de voz apunta a un servicio que
// no existe (el proxy del arnés está muerto): la llamada intenta conectar y
// falla, y al terminar la app vuelve a escuchar.
// Sin ese WAV (CI) comprueba Ajustes › Conversación › Oye Rinari.
const { existsSync } = require('node:fs')
const { app } = require('electron')

const wav = process.env.RINARI_E2E_WAKE_WAV || ''
const real = Boolean(wav) && existsSync(wav)
if (real) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream')
  app.commandLine.appendSwitch('use-file-for-fake-audio-capture', wav)
}

const assert = require('node:assert/strict')
const { clickText, command, evaluate, menuShortcut, reload, report, scenario, screenshot, useLocalModel, wait } = require('../harness.cjs')

const DOT = '[data-testid="wake-indicator"]'
const BAR = '[data-testid="call-bar"]'

scenario(async () => {
  await useLocalModel()
  await command('presence_set', { enabled: true })
  // Una conexión de prueba para la capa de voz: no es una llave real.
  const voice = await command('provider_create', {
    alias: 'voz-prueba', provider_type: 'openai', auth_method: 'api-key', secret: 'sk-e2e-not-a-real-key', endpoint: 'https://api.openai.com/v1',
  })
  const providerId = voice.provider?.id ?? voice.id
  await command('voice_settings_update', { settings: { enabled: true, provider_id: providerId, wake_enabled: true } })
  await reload()

  // Ajustes › Conversación: la frase encendida, con su sensibilidad.
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Conversación', 'nav button')
  await wait(`document.querySelector('[data-testid="conversation-wake"]')?.getAttribute('aria-checked') === 'true'`)
  await wait(`document.body.innerText.includes('Sensibilidad')`)
  await screenshot('settings')

  if (!real) {
    report({ passed: ['Ajustes › Conversación › Oye Rinari'], skipped: ['the real detector (set RINARI_E2E_WAKE_WAV)'] })
    return
  }

  // 1. Escucha: el punto de la barra aparece cuando el detector cargó sus modelos.
  await wait(`Boolean(document.querySelector('${DOT}'))`, 30_000)
  await screenshot('listening')

  // 2. El micrófono simulado dice la frase: llama a Presencia y deja de escuchar.
  await wait(`Boolean(document.querySelector('${BAR}')) && !document.querySelector('${DOT}')`, 45_000)
  const bar = await evaluate(`document.querySelector('${BAR}').innerText`)
  await screenshot('called')

  // 3. La llamada no conecta (no hay servicio que conteste); al terminar vuelve a escuchar.
  await wait(`document.querySelector('${BAR}')?.dataset.state === 'error'`, 45_000)
  const failure = await evaluate(`document.querySelector('${BAR}').innerText`)
  await screenshot('call-failed')
  // The Engine gives the reason as a code; the bar says it in the app's language.
  assert.match(failure, /capa de voz/, `the failure is worded in Spanish: ${failure}`)
  await wait(`Boolean(document.querySelector('${DOT}'))`, 30_000)
  await screenshot('listening-again')
  const presence = (await command('presence_get')).presence
  assert.ok(presence?.enabled !== false, 'Presence is on')
  report({
    bar,
    failure,
    passed: ['the detector loads and listens', 'the phrase starts a call', 'no listening while the call is open', 'listens again after the call', 'the failure is said in Spanish'],
  })
}, { width: 1400, height: 900, timeout: 240_000 })
