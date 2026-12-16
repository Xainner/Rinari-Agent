// «Permitir que Rinari use esta PC» (plan 0.4.6 §8): en Ajustes → Permisos,
// encendido por defecto; apagarlo lo guarda el Engine (ningún chat tiene las
// herramientas del escritorio) y volver a encenderlo también. Debajo,
// «Confirmar lo que no tiene vuelta atrás» (RC-2): encendido por defecto, se
// apaga y se enciende en el Engine, y sin manos no se puede tocar.
const assert = require('node:assert/strict')
const { click, clickText, command, evaluate, menuShortcut, scenario, screenshot, until, wait } = require('../harness.cjs')

const SWITCH = '[data-testid="desktop-switch"] button[role="switch"]'
const CONFIRM = '[data-testid="desktop-confirm"] button[role="switch"]'
const has = (selector) => `Boolean(document.querySelector(${JSON.stringify(selector)}))`
const checked = () => evaluate(`document.querySelector(${JSON.stringify(SWITCH)})?.getAttribute('aria-checked') ?? ''`)
const desktop = async () => (await command('desktop_get')).desktop

scenario(async () => {
  assert.equal((await desktop()).allowed, true, 'on by default')
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Permisos', 'nav button')
  await wait(has(SWITCH))
  await until(async () => (await checked()) === 'true', 'the switch shows it on')
  assert.match(await evaluate(`document.querySelector('[data-testid="desktop-switch"]').innerText`), /ningún chat tiene estas manos/)
  await screenshot('switch-on')

  // Lo que no tiene vuelta atrás: encendido por defecto, y el dueño lo apaga.
  assert.equal((await desktop()).confirm_irreversible, true, 'confirming is on by default')
  await wait(has(CONFIRM))
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(CONFIRM)}).getAttribute('aria-checked')`), 'true')
  await click(CONFIRM)
  await until(async () => (await desktop()).confirm_irreversible === false, 'the Engine stores the confirmation off')
  await screenshot('confirm-off')
  await click(CONFIRM)
  await until(async () => (await desktop()).confirm_irreversible === true, 'and on again')

  await click(SWITCH)
  await until(async () => (await desktop()).allowed === false, 'the Engine stores it off')
  await until(async () => (await checked()) === 'false', 'the switch shows it off')
  await wait(`document.querySelector(${JSON.stringify(CONFIRM)}).disabled === true`)
  await screenshot('switch-off')

  await click(SWITCH)
  await until(async () => (await desktop()).allowed === true, 'the Engine stores it on again')
})
