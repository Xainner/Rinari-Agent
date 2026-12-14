// Notas de Rinari con el Engine real y un modelo guionado:
// 1. Un turno deja dos notas: aparece una (con «1/2»), sin empezar nada nuevo;
//    el paginador pasa a la segunda y vuelve.
// 2. «Hacer en otra conversación» crea una conversación nueva con el título
//    de la nota y su turno se ejecuta; la conversación de origen sigue igual.
// 3. La conversación nueva cuelga de «Origen» en la barra lateral, sin
//    contador; abierta, su cabecera vuelve a la madre (#40). Entra bajando
//    desde la fila de la madre y, al terminar, lleva su check.
// 4. «Descartar» quita la otra. Recargar no las devuelve.
const assert = require('node:assert/strict')
const { click, clickText, command, delay, evaluate, input, reload, report, scenario, screenshot, settleAnimations, useLocalModel, wait } = require('../harness.cjs')

const REDUCED = process.env.RINARI_UI_REDUCED_MOTION === '1'

const text = (value) => `document.body.innerText.includes(${JSON.stringify(value)})`
const SEND = '.composer-surface button[aria-label="Enviar mensaje"]'
const NOTE = '[data-testid="followup-note"]'

scenario(async () => {
  await useLocalModel()
  await command('session_create', { chat: true, title: 'Origen' })
  await reload()
  await click('.view-switcher button[aria-label="Normal"]')
  await clickText('Origen', 'aside button', { includes: true })
  await wait('Boolean(document.querySelector(".composer-surface"))')
  const before = (await command('session_list', { include_closed: true })).sessions.length

  // 1. Two notes from one turn; one shows, nothing starts.
  await input('.composer-surface textarea', 'Arregla el parser')
  await wait(`!document.querySelector(${JSON.stringify(SEND)})?.disabled`)
  await click(SEND)
  await wait(text('PARSER ARREGLADO'))
  await wait(`Boolean(document.querySelector(${JSON.stringify(NOTE)}))`)
  await settleAnimations()
  const PAGER = `${NOTE} .sticky-note-pager`
  const TITLE = `document.querySelector(${JSON.stringify(NOTE + ' .sticky-note-title')}).innerText`
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(PAGER)})?.innerText.trim()`), '1/2', 'one more note waits')
  const firstTitle = await evaluate(TITLE)
  await click(`${PAGER} button[aria-label="Nota siguiente"]`)
  await wait(`document.querySelector(${JSON.stringify(PAGER)}).innerText.trim() === '2/2'`)
  assert.notEqual(await evaluate(TITLE), firstTitle, 'the second note can be read')
  await click(`${PAGER} button[aria-label="Nota anterior"]`)
  await wait(`document.querySelector(${JSON.stringify(PAGER)}).innerText.trim() === '1/2'`)
  assert.equal(await evaluate(TITLE), firstTitle, 'and the first one comes back')
  assert.equal((await command('session_list', { include_closed: true })).sessions.length, before, 'showing a note starts nothing')
  // Everything stays on the paper: its text, its pager and both actions (0.4.6).
  const spill = await evaluate(`(() => {
    const note = document.querySelector(${JSON.stringify(NOTE)})
    const paper = note.offsetWidth
    const inner = [...note.querySelectorAll('.sticky-note-head, .sticky-note-title, .sticky-note-prompt, .sticky-note-actions button')]
    return inner.map((el) => ({ cls: el.className, right: el.offsetLeft + el.offsetWidth, paper })).filter((box) => box.right > box.paper + 0.5)
  })()`)
  assert.deepEqual(spill, [], 'nothing spills off the note: ' + JSON.stringify(spill))
  assert.ok(await evaluate(`Boolean(document.querySelector(${JSON.stringify(NOTE)} + ' [data-testid="note-here"]'))`), '«Hacer aquí» is on the note')
  await screenshot('note')

  // 2. Accept: a new conversation runs the task.
  const title = await evaluate(`document.querySelector(${JSON.stringify(NOTE)} + ' .sticky-note-title').innerText`)
  await clickText('Hacer en otra conversación', `${NOTE} button`)
  await wait(`document.querySelector('aside')?.innerText.includes(${JSON.stringify(title)})`)
  // The new child comes out of its mother's row (an animation only with motion on).
  const CHILD_ROW = `[...document.querySelectorAll('[data-testid="session-children"] > li')].find((li) => li.innerText.includes(${JSON.stringify(title)}))`
  await wait(`Boolean(${CHILD_ROW})`)
  assert(await evaluate(`${CHILD_ROW}.hasAttribute('data-entering')`), 'the new child is marked as entering')
  if (!REDUCED) assert.equal(await evaluate(`getComputedStyle(${CHILD_ROW}).animationName`), 'sidebar-child-in', 'the new child enters with its animation')
  await wait(text('TAREA HECHA') + ` || [...document.querySelectorAll('aside button')].some(b => b.innerText.includes(${JSON.stringify(title)}))`)
  const created = (await command('session_list', {})).sessions.find((s) => s.title === title)
  assert(created, 'the accepted note became a conversation')
  await delay(500)
  await screenshot('accepted')

  // 3. The child hangs from its mother and its header goes back to it (#40).
  assert.equal(created.parent_session_id, (await command('session_list', {})).sessions.find((s) => s.title === 'Origen').id)
  assert.equal(created.lineage_kind, 'note')
  await wait(`[...document.querySelectorAll('[data-testid="session-children"]')].some((list) => list.innerText.includes(${JSON.stringify(title)}))`)
  assert.equal(await evaluate(`Boolean(document.querySelector('[data-testid="session-children-chip"]'))`), false, 'the mother carries no counter')
  // Once its turn ends the child reads like any session: no check, and its
  // result is pending like any other that finished while you looked elsewhere (#103).
  await wait(`[...document.querySelectorAll('[data-testid="session-children"] li')].some((li) => li.innerText.includes(${JSON.stringify(title)}) && !li.querySelector('[role="status"]:not([data-signal])'))`, 30_000)
  await wait(`${CHILD_ROW}?.querySelector('[data-signal="unread"]') !== null`, 5_000)
  assert.equal(await evaluate(`Boolean(document.querySelector('[data-testid="session-children"] [role="img"][aria-label="Terminada"]'))`), false, 'no check on a finished child')
  await clickText(title, '[data-testid="session-children"] button', { includes: true })
  await wait(`document.querySelector('[data-testid="chat-header-mother"]')?.innerText.includes('Origen')`)
  await screenshot('child')
  await click('[data-testid="chat-header-mother"]')
  await wait(`document.querySelector('aside button[aria-current="page"]')?.innerText.includes('Origen')`)

  // 4. Dismiss the other; it does not come back after a reload.
  await wait(`Boolean(document.querySelector(${JSON.stringify(NOTE)}))`)
  await click(`${NOTE} .sticky-note-dismiss`)
  await wait(`!document.querySelector(${JSON.stringify(NOTE)})`)
  await reload()
  await click('.view-switcher button[aria-label="Normal"]')
  await clickText('Origen', 'aside button', { includes: true })
  await wait('Boolean(document.querySelector(".composer-surface"))')
  await delay(800)
  assert.equal(await evaluate(`Boolean(document.querySelector(${JSON.stringify(NOTE)}))`), false)
  report({ passed: ['note shows without starting work', 'accept opens a conversation that runs the task', 'the child hangs from its mother without a counter', 'the new child enters from its mother', 'the finished child carries its check', 'the child header goes back to the mother', 'dismiss removes it for good'] })
// Wide enough for the note to sit beside the conversation without covering it
// (StickyNote ROOM_FOR_NOTE_PX); narrower, it waits as a chip.
}, { width: 1640, height: 900 })
