// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider, translate, type I18nKey } from '../../i18n'
import type { EngineEventMsg } from '../../services/engine'
import { useActivityDisclosure } from '../../stores/activityDisclosure'
import { createInitialTimelineState, turnTimelineReducer } from './turnTimelineReducer'
import TurnTimelineView from './TurnTimelineView'
import { verdictReasons } from './verdictText'

const t = (key: I18nKey, vars?: Record<string, string | number>) => translate('es', key, vars)
const said = (code: string, items: string[] = [], reason = 'the Engine in English') => verdictReasons({ reasons: [reason], details: [{ code, items }] }, t)[0]

afterEach(() => { cleanup(); useActivityDisclosure.getState().reset() })

describe('why the completion gate decided what it decided', () => {
  it('every reason of the Engine is said in the owner’s language', () => {
    expect(said('missing', ['test', 'typecheck'])).toBe('Falta comprobar: pruebas, tipos')
    expect(said('passed', ['test', 'build'])).toBe('Pasó todo lo que había que comprobar: pruebas, compilación')
    expect(said('failed', ['npm test', 'lint'])).toBe('Falló: npm test; estilo del código')
    expect(said('failed_before', ['pytest tests/a.py'])).toBe('Falló antes del último cambio y no se volvió a correr: pytest tests/a.py')
    expect(said('unfinished', ['npm run e2e'])).toBe('No terminó a tiempo, así que todavía no prueba nada: npm run e2e')
    expect(said('left', ['subir la app', 'avisar'])).toBe('Queda por hacer: subir la app; avisar')
    expect(said('blocked', ['falta tu clave'])).toBe('Bloqueado: falta tu clave')
    expect(said('unresolved', ['la build falla'])).toBe('Fallos sin resolver: la build falla')
    expect(said('tasks', ['Migrar la base'])).toBe('Tareas sin cerrar: Migrar la base')
    expect(said('stale', ['npm test'])).toMatch(/^Los archivos cambiaron después de comprobarlos/)
    expect(said('declared', ['manual'])).toMatch(/^Se dio por comprobado sin verlo/)
    expect(said('no_evidence')).toMatch(/^No hay ninguna comprobación registrada/)
  })

  it('the model’s own words are never taken for the name of a check', () => {
    expect(said('left', ['test'])).toBe('Queda por hacer: test')
    expect(said('blocked', ['build'])).toBe('Bloqueado: build')
  })

  it('a long command keeps its end, where its file and its filter are', () => {
    const text = said('failed', [`${'x'.repeat(400)} tests/unit/test_flow.py -k verdict`])
    expect(text).toMatch(/^Falló: …x+ tests\/unit\/test_flow\.py -k verdict$/)
    expect(text.length).toBeLessThan(175)
  })

  it('a code it does not know, one that names nothing, or an older Engine: the reason as it came', () => {
    expect(said('something_new', ['a'])).toBe('the Engine in English')
    expect(said('failed', [])).toBe('the Engine in English')
    expect(verdictReasons({ reasons: ['no validation evidence recorded'] }, t)).toEqual(['no validation evidence recorded'])
    // Not one to one: which is which cannot be told.
    expect(verdictReasons({ reasons: ['a', 'b'], details: [{ code: 'stale', items: [] }] }, t)).toEqual(['a', 'b'])
    expect(verdictReasons({ detail: 'the verifier crashed' }, t)).toEqual(['the verifier crashed'])
    expect(verdictReasons({}, t)).toEqual([])
  })

  it('the row of the turn shows them, straight from the event', async () => {
    const event = (name: string, payload: Record<string, unknown>) => ({ type: 'engine/event' as const, now: 1, event: { type: 'event', event: name, payload: { turn_id: 't1', session_id: 's1', ...payload } } as EngineEventMsg })
    let state = turnTimelineReducer(createInitialTimelineState(), event('turn.started', {}))
    state = turnTimelineReducer(state, event('verification.completed', {
      outcome: 'FAILED',
      reasons: ['failed or false-successful: test (npm test)', 'unresolved failures: the login test'],
      details: [{ code: 'failed', items: ['npm test'] }, { code: 'unresolved', items: ['la prueba del login'] }],
    }))
    render(<I18nProvider lang="es"><TurnTimelineView timeline={state.timelines.t1} now={2} onResolveApproval={vi.fn()} onContinue={vi.fn()} /></I18nProvider>)
    await userEvent.click(screen.getByText('La verificación falló'))
    expect(screen.getByText('Falló: npm test')).toBeTruthy()
    expect(screen.getByText('Fallos sin resolver: la prueba del login')).toBeTruthy()
    expect(screen.queryByText(/false-successful/)).toBeNull()
  })
})
