// El cierre del turno (plan 0.4.6 §7.2–7.5) con la app y el Engine reales:
// 1. Rinari anota pasos, deja una nota y cierra con `turn.finish`: la respuesta
//    sale como respuesta, lo que queda va debajo («Queda 1 cosa») y la llamada
//    no aparece como fila de trabajo.
// 2. Un resumen al que el aviso de la lista hace seguir no se esconde: el
//    resultado tiene el resumen más la línea de lo que falta, y el resumen no
//    se repite en el trabajo.
// 3. «Hacer aquí» en la nota manda su tarea como mensaje en esta conversación.
// 4. «Bifurcar» desde la primera respuesta abre una copia hasta ahí, colgada
//    de su madre; la copia de la copia cuelga de la copia (madre → hija → nieta).
const assert = require('node:assert/strict')
const { ui, click, command, evaluate, input, reload, report, scenario, screenshot, settleAnimations, size, useLocalModel, wait } = require('../harness.cjs')

const RESULT = '[data-testid="turn-result"]'

async function send(text) {
  await input('.composer-surface textarea', text)
  await click('.composer-surface button[aria-label="Enviar mensaje"]')
}

scenario(async () => {
  await size(1500, 900)
  await useLocalModel()
  const { session } = await command('session_create', { title: 'Revisión del mod', chat: true })
  await reload()
  await click('.view-switcher button[aria-label="Normal"]')
  await wait(`[...document.querySelectorAll('aside li button')].some((b) => b.innerText.includes('Revisión del mod'))`)
  await evaluate(`[...document.querySelectorAll('aside li button')].find((b) => b.innerText.includes('Revisión del mod')).click()`)
  await wait('Boolean(document.querySelector(".composer-surface"))')

  // 1. turn.finish: the answer, what is left under it, and no row for the call.
  await send('Revisa el mod y dale a todo')
  await wait(`[...document.querySelectorAll('${RESULT}')].some((r) => r.innerText.includes('MOD REVISADO'))`)
  await wait(`Boolean(document.querySelector('[data-testid="turn-left"]'))`)
  const left = await evaluate(`document.querySelector('[data-testid="turn-left"]').innerText`)
  assert.match(left, /Queda 1 cosa/)
  assert.match(left, /Probar en multijugador/)
  assert.match(left, /solo lo puedes probar tú con otra persona/)
  const body = await evaluate('document.body.innerText')
  assert.doesNotMatch(body, /turn[._]finish/, 'the finish call is not shown as work')
  await settleAnimations()
  await screenshot('finish-left')

  // 2. The checklist note makes the model go on after its summary: the summary stays the answer.
  await send('Sigue')
  await wait(`[...document.querySelectorAll('${RESULT}')].some((r) => r.innerText.includes('Queda el paso B.'))`)
  const second = await evaluate(`(() => { const r = [...document.querySelectorAll('${RESULT}')].find((el) => el.innerText.includes('Queda el paso B.')); return r.innerText })()`)
  assert.match(second, /RESUMEN DOS: el paso A quedó hecho/, 'the summary is in the result, not only the last line')
  // Open the turn's work: the summary is not repeated there.
  await evaluate(`(() => { const turns = [...document.querySelectorAll('[data-activity-turn]')]; const turn = turns.at(-1); turn.querySelector('.disclosure-button')?.click() })()`)
  await settleAnimations()
  const repeats = await evaluate(`(() => { const turn = [...document.querySelectorAll('[data-activity-turn]')].at(-1); return turn.innerText.split('RESUMEN DOS').length - 1 })()`)
  assert.equal(repeats, 1, 'the summary shows once in its turn')
  await screenshot('standing-summary')

  // 3. «Hacer aquí»: the note's task goes as a message here.
  await wait(`Boolean(document.querySelector('[data-testid="followup-note"], [data-testid="followup-chip"]'))`)
  if (await evaluate(`!document.querySelector('[data-testid="followup-note"]')`)) await click('[data-testid="followup-chip"]')
  await wait(`Boolean(document.querySelector('[data-testid="note-here"]'))`)
  await settleAnimations()
  await screenshot('note-here')
  await click('[data-testid="note-here"]')
  await wait(`[...document.querySelectorAll('${RESULT}')].some((r) => r.innerText.includes('NOTA HECHA AQUÍ'))`)
  const asked = await evaluate(`[...document.querySelectorAll('[data-testid="user-message-bubble"]')].map((b) => b.innerText)`)
  assert.ok(asked.some((text) => text.includes('Prepara el arte del Workshop')), 'the note was sent as the owner\'s message: ' + JSON.stringify(asked))
  await wait(`!document.querySelector('[data-testid="followup-note"], [data-testid="followup-chip"]')`)
  const notes = await command('followup_list', { sessionId: session.id })
  assert.equal(notes.suggestions.length, 0, 'the note was taken')

  // 4. «Bifurcar» from the first answer: a copy up to there, hanging from its mother.
  await evaluate(`(() => { const r = [...document.querySelectorAll('${RESULT}')].find((el) => el.innerText.includes('MOD REVISADO')); r.querySelector('[data-testid="answer-fork"]').click() })()`)
  await wait(`[...document.querySelectorAll('aside [data-testid="session-children"] li button')].some((b) => b.innerText.includes('(fork)'))`)
  const listed = await command('session_list', {})
  const forked = (listed.sessions ?? listed).find((item) => item.forked_from === session.id)
  assert.ok(forked, 'the fork exists')
  const history = await command('session_history', { reference: forked.id, limit: 100 })
  const texts = history.messages.map((m) => JSON.stringify(m))
  // The answer handed in with turn.finish is a reply of Rinari's, not only a call's argument.
  assert.ok(history.messages.some((m) => m.role === 'assistant' && !(m.tool_calls ?? []).length && String(m.content ?? '').includes('MOD REVISADO')), 'the copy has the first answer as a reply: ' + texts.join('\n').slice(0, 2000))
  assert.ok(!texts.some((text) => text.includes('RESUMEN DOS') || text.includes('NOTA HECHA')), 'the copy stops at that answer')
  // The copy of the copy hangs from the copy: mother → daughter → granddaughter.
  await command('session_fork', { reference: forked.id, title: 'Nieta de prueba' })
  await reload()
  await wait(`Boolean(document.querySelector('aside [data-testid="session-children"][data-parent-id="${forked.id}"]'))`)
  const tree = await evaluate(`(() => {
    const inner = document.querySelector('aside [data-testid="session-children"][data-parent-id="${forked.id}"]')
    const outer = document.querySelector('aside [data-testid="session-children"][data-parent-id="${session.id}"]')
    return { inner: inner.innerText, nested: Boolean(outer && outer.contains(inner)) }
  })()`)
  assert.match(tree.inner, /Nieta de prueba/)
  assert.ok(tree.nested, 'the granddaughter sits inside her mother, inside the root')
  // Opened, the copy reads like the conversation it came from, answer included.
  await evaluate(`[...document.querySelectorAll('aside [data-testid="session-children"] li button')].find((b) => b.innerText.includes('Nieta de prueba')).click()`)
  await wait(`document.querySelector('.app-topbar-context')?.innerText.includes('Nieta de prueba') && document.querySelector('.session-workspace-chat')?.innerText.includes('MOD REVISADO')`)
  await settleAnimations()
  await screenshot('fork-tree')
  report({ fork: forked.id })
})
