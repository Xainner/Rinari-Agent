// @vitest-environment jsdom
import { createRef } from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { setPlatformForTests } from '../../platform'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import { setContextEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { useEnvironments } from '../../stores/environments'
import { useUIStore } from '../../stores/ui'

const recording = vi.hoisted(() => ({ stop: vi.fn(async () => new Uint8Array(4)), cancel: vi.fn(), loudest: () => 0.5 }))
vi.mock('./recorder', () => ({ startRecording: vi.fn(async () => recording) }))
import DictationButton from './DictationButton'

let bridge: TestBridge
let restore: () => void
/** What each Rinari can do: only the one of this computer has its model. */
const status = (ready: boolean) => ({ model: 'small', language: 'es', vocabulary: '', binary_found: true, model_installed: ready, ready, models: [{ id: 'small', file: 'x.bin', size: 1, tier: 'default', installed: ready }], languages: ['es'] })
beforeEach(() => {
  bridge = createTestBridge()
  restore = setPlatformForTests(bridge)
  bridge.mockCommand('speech_status', (_args, engine) => status(engine === 'local'))
  // In Normal there is a conversation of the server open.
  setContextEngine('srv_1')
})
afterEach(() => { cleanup(); restore(); resetEnvironmentsForTests(); vi.useRealTimers() })

const onText = vi.fn()
const button = (engine?: string) => <I18nProvider lang="es"><DictationButton textareaRef={createRef()} engine={engine} onText={onText} /></I18nProvider>
const asked = (name: string) => bridge.calls.filter((call) => call.name === name).map((call) => call.engine)

it('what is said in a pane of this computer is written here, not sent to the server open in Normal', async () => {
  bridge.mockCommand('speech_transcribe', () => {
    setTimeout(() => bridge.emitEngineEvent({ type: 'event', event: 'speech.transcribed', payload: { job_id: 'job_1', text: 'Hola' } }), 0)
    return { job_id: 'job_1', status: 'running' }
  })
  const user = userEvent.setup()
  render(button('local'))
  const now = vi.spyOn(Date, 'now')
  await user.click(screen.getByTestId('dictation-button'))
  await waitFor(() => expect(screen.getByTestId('dictation-button').dataset.state).toBe('recording'))
  now.mockReturnValue(Date.now() + 5_000)
  await user.click(screen.getByTestId('dictation-button'))
  await waitFor(() => expect(onText).toHaveBeenCalledWith('Hola'))
  now.mockRestore()
  expect(asked('speech_status')).toEqual(['local'])
  expect(asked('speech_transcribe')).toEqual(['local'])
})

it('what is missing is downloaded and set up where the conversation is, and another place is asked again', async () => {
  bridge.mockCommand('speech_model_download', () => ({ model: 'small', status: 'running' }))
  const user = userEvent.setup()
  const view = render(button('local'))
  await user.click(screen.getByTestId('dictation-button'))
  await waitFor(() => expect(screen.getByTestId('dictation-button').dataset.state).toBe('recording'))
  // The same composer, now for one of another server: what this one said is not of that one.
  setContextEngine('local')
  view.rerender(button('srv_1'))
  await user.click(screen.getByTestId('dictation-button'))
  await waitFor(() => expect(screen.getByTestId('dictation-button').dataset.state).toBe('idle'))
  await user.click(screen.getByTestId('dictation-button'))
  await user.click(await screen.findByRole('button', { name: /Descargar/ }))
  expect(asked('speech_status')).toEqual(['local', 'srv_1'])
  expect(asked('speech_model_download')).toEqual(['srv_1'])
  await user.click(screen.getByRole('button', { name: 'Ajustes de dictado' }))
  expect(useUIStore.getState()).toMatchObject({ view: 'settings', settingsSection: 'dictation' })
  expect(useEnvironments.getState().settingsEngine).toBe('srv_1')
})
