// Lo que una skill necesita de la máquina (plan «Entornos», E7a), con el
// Engine real: una skill de la biblioteca que pide un programa que este equipo
// no tiene sale en Ajustes › Skills como «No disponible aquí» con lo que falta,
// y su ficha dice lo que declara. Una que no declara nada no cambia.
const assert = require('node:assert/strict')
const { clickText, evaluate, menuShortcut, scenario, screenshot, settleAnimations, wait } = require('../harness.cjs')

scenario(async () => {
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Skills', 'nav button')
  await wait(`Boolean(document.querySelector('[data-testid="skill-missing"]'))`)
  const missing = await evaluate(`document.querySelector('[data-testid="skill-missing"]').textContent`)
  assert.equal(missing, 'Falta aquí: rinari-e2e-programa-inexistente', missing)
  const chips = await evaluate(`[...document.querySelectorAll('[data-testid="skill-unavailable"]')].map(c => c.textContent)`)
  assert.deepEqual(chips, ['No disponible aquí'])
  await settleAnimations()
  await screenshot('unavailable-in-list')

  await clickText('cortar-video', 'button', { includes: true })
  await wait(`Boolean(document.querySelector('[data-testid="skill-requires"]'))`)
  const requires = await evaluate(`document.querySelector('[data-testid="skill-requires"]').textContent`)
  assert.ok(requires.includes('Necesita: rinari-e2e-programa-inexistente'), requires)
  assert.ok(requires.includes('Nota de la skill: Va más rápido con GPU.'), requires)
  assert.ok(requires.includes('Falta aquí: rinari-e2e-programa-inexistente'), requires)
  await settleAnimations()
  await screenshot('detail')
})
