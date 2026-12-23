import { expect, it } from 'vitest'
import { translate } from '.'

it('gives each number of a text the word that goes with it', () => {
  expect(translate('es', 'agency.office.members', { n: 1 })).toBe('1 agente')
  expect(translate('es', 'agency.office.members', { n: 0 })).toBe('0 agentes')
  expect(translate('en', 'agency.office.members', { n: 1 })).toBe('1 agent')
  expect(translate('en', 'agency.office.members', { n: 21 })).toBe('21 agents')
  // Two counters in one sentence, each with its own form; and a number that comes as text.
  expect(translate('es', 'agency.stopAll.done', { turns: 1, rules: 2 })).toBe('Detenidos: 1 turno cortado y 2 reglas en pausa.')
  expect(translate('es', 'agency.stopAll.done', { turns: 3, rules: '1' })).toBe('Detenidos: 3 turnos cortados y 1 regla en pausa.')
  // The form can hold the number, and leave it out for one.
  expect(translate('es', 'changes.card.more', { n: 1 })).toBe('Ver el que falta')
  expect(translate('en', 'changes.card.more', { n: 4 })).toBe('Show the other 4')
})

it('never reads a form inside a value', () => {
  expect(translate('es', 'agency.templates.created', { name: '{n|a|b}', n: 1 })).toBe('Equipo {n|a|b} creado con 1 agente')
})

it('puts a value in as it comes, also with $$, $& or $1 in it', () => {
  expect(translate('es', 'notify.private.done', { name: 'Pagar $$ 50' })).toBe('«Pagar $$ 50» terminó.')
  expect(translate('es', 'notify.private.done', { name: 'a $& b $1 c $` d' })).toBe('«a $& b $1 c $` d» terminó.')
  expect(translate('en', 'notify.private.done', { name: 'US$ 50' })).toContain('US$ 50')
})
