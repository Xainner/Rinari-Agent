// «Queda» con botones (plan 0.4.6 §9.3) con la app y el Engine reales:
// 1. La respuesta deja dos cosas; cada una trae «Hacerlo ahora» y «Recordármelo».
// 2. «Recordármelo» la guarda como nota tuya: la nota dice «Para recordar» sin
//    repetir el texto, y la cosa dice «En tus notas», también al recargar.
// 3. «Hacerlo ahora» la manda como mensaje tuyo y Rinari la hace.
const assert = require('node:assert/strict')
const { click, command, evaluate, input, reload, report, scenario, screenshot, settleAnimations, size, useLocalModel, wait } = require('../harness.cjs')

const RESULT = '[data-testid="turn-result"]'
const ITEM = '[data-testid="turn-left-item"]'

scenario(async () => {
  await size(1500, 900)
  await useLocalModel()
  const { session } = await command('session_create', { title: 'Instalador', chat: true })
  const open = async () => {
    await reload()
    await click('.view-switcher button[aria-label="Normal"]')
    await wait(`[...document.querySelectorAll('aside li button')].some((b) => b.innerText.includes('Instalador'))`)
    await evaluate(`[...document.querySelectorAll('aside li button')].find((b) => b.innerText.includes('Instalador')).click()`)
    await wait('Boolean(document.querySelector(".composer-surface"))')
  }
  await open()

  // 1. Two things left, each with its two actions.
  await input('.composer-surface textarea', 'Prepara el instalador')
  await click('.composer-surface button[aria-label="Enviar mensaje"]')
  await wait(`[...document.querySelectorAll('${RESULT}')].some((r) => r.innerText.includes('INSTALADOR LISTO'))`)
  await wait(`document.querySelectorAll('${ITEM}').length === 2`)
  const left = await evaluate(`document.querySelector('[data-testid="turn-left"]').innerText`)
  assert.match(left, /Quedan 2 cosas/)
  assert.equal(await evaluate(`document.querySelectorAll('${ITEM} [data-testid="turn-left-do-now"]').length`), 2)
  assert.equal(await evaluate(`document.querySelectorAll('${ITEM} [data-testid="turn-left-remind"]').length`), 2)
  // Showing the actions moves nothing: they always take their room.
  const before = await evaluate(`document.querySelector('[data-testid="turn-left"]').getBoundingClientRect().height`)
  await evaluate(`document.querySelectorAll('${ITEM}')[1].querySelector('[data-testid="turn-left-remind"]').focus()`)
  await settleAnimations()
  assert.equal(await evaluate(`document.querySelector('[data-testid="turn-left"]').getBoundingClientRect().height`), before)
  await screenshot('left-actions')

  // 2. «Recordármelo»: the owner's note, said once, and «En tus notas».
  await click(`${ITEM}:nth-child(2) [data-testid="turn-left-remind"]`)
  await wait(`document.querySelectorAll('${ITEM}')[1].querySelector('[data-testid="turn-left-done"]')?.innerText.includes('En tus notas')`)
  await wait(`Boolean(document.querySelector('[data-testid="followup-note"], [data-testid="followup-chip"]'))`)
  if (await evaluate(`!document.querySelector('[data-testid="followup-note"]')`)) await click('[data-testid="followup-chip"]')
  await wait(`Boolean(document.querySelector('[data-testid="followup-note"]'))`)
  const card = await evaluate(`document.querySelector('[data-testid="followup-note"]').innerText`)
  assert.match(card, /Para recordar/i)  // the note heads in capitals (CSS)
  assert.equal(card.split('Subir el instalador a GitHub').length, 2, 'the item is printed once: ' + card)
  assert.match(card, /necesita tu autorización/)
  // The open note never covers the conversation's column at this width: it waits as a chip.
  assert.equal(await evaluate(`Boolean(document.querySelector('[data-testid="followup-chip"]'))`), true, 'at 1500 px the note waits as a chip')
  const notes = await command('followup_list', { sessionId: session.id })
  assert.equal(notes.suggestions.length, 1)
  assert.equal(notes.suggestions[0].origin, 'owner')
  assert.deepEqual(notes.suggestions[0].from_left.index, 1)
  await settleAnimations()
  await screenshot('left-kept')

  // Again after a reload: the item still says «En tus notas»; the other one keeps its actions.
  await open()
  await wait(`document.querySelectorAll('${ITEM}')[1]?.querySelector('[data-testid="turn-left-done"]')?.innerText.includes('En tus notas')`)
  assert.equal(await evaluate(`Boolean(document.querySelectorAll('${ITEM}')[0].querySelector('[data-testid="turn-left-do-now"]'))`), true)
  // Waiting as a chip, the owner's note says it is theirs.
  await wait(`document.querySelector('[data-testid="followup-chip"]')?.innerText.includes('Para recordar')`)

  // 3. «Hacerlo ahora»: the owner's message, and Rinari does it.
  await click(`${ITEM}:nth-child(1) [data-testid="turn-left-do-now"]`)
  await wait(`[...document.querySelectorAll('${RESULT}')].some((r) => r.innerText.includes('PROBADO AHORA'))`)
  const asked = await evaluate(`[...document.querySelectorAll('[data-testid="user-message-bubble"]')].map((b) => b.innerText)`)
  assert.ok(asked.some((text) => text.includes('Hazlo ahora: Probar en tu teléfono')), 'sent as the owner\'s message: ' + JSON.stringify(asked))
  await wait(`[...document.querySelectorAll('${ITEM}')][0]?.querySelector('[data-testid="turn-left-done"]')?.innerText.includes('Enviado')`)
  await settleAnimations()
  await screenshot('left-sent')
  report({ note: notes.suggestions[0].id })
})
