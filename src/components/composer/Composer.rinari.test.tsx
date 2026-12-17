// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
installMockPlatform()
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { useComposerStore } from '../../stores/composer'
import type { AttachmentRef } from '../../types'
import Composer from './Composer'
import { offersRinari, rinariMessage } from '../../features/presence/rinariMention'

afterEach(cleanup)
beforeEach(() => {
  window.localStorage.clear()
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })
})

type Props = {
  onSend?: (text: string) => Promise<boolean>
  onRinari?: (text: string, files: AttachmentRef[]) => Promise<boolean>
  onSteer?: (text: string) => Promise<boolean>
  streaming?: boolean
}

function composer(props: Props) {
  return (
    <I18nProvider lang="es">
      <Composer
        placement="bottom"
        sessionId="ses_chat"
        primary={false}
        acceptsGlobalFocus
        onSend={props.onSend ?? vi.fn(async () => true)}
        isStreaming={props.streaming ?? false}
        onStop={vi.fn()}
        onSteer={props.onSteer}
        models={[]}
        activeAlias=""
        onUseModel={vi.fn()}
        onDiscoverModels={vi.fn()}
        onOpenProviders={vi.fn()}
        sessionMode="build"
        onModeChange={vi.fn()}
        reasoningEffort="off"
        onReasoningChange={vi.fn()}
        permissionProfile="workspace"
        effectivePermissionProfile="workspace"
        permissionProfilesV2
        onPermissionChange={vi.fn()}
        onSearchFiles={async () => ({ root: '/', files: [] })}
        onRinari={props.onRinari}
      />
    </I18nProvider>
  )
}

it('reads @Rinari only at the start of the message', () => {
  expect(rinariMessage('@Rinari avísame cuando esto acabe')).toBe('avísame cuando esto acabe')
  expect(rinariMessage('@rinari, ¿qué hace este chat?')).toBe('¿qué hace este chat?')
  expect(rinariMessage('  @Rinari')).toBe('')
  expect(rinariMessage('@Rinarita hola')).toBeNull()
  expect(rinariMessage('hola @Rinari')).toBeNull()
  expect(offersRinari('@')).toBe(true)
  expect(offersRinari('@Ri')).toBe(true)
  expect(offersRinari('@README')).toBe(false)
  expect(offersRinari('hola @')).toBe(false)
})

it('offers Rinari when writing @ and sends «@Rinari …» to her, not to the chat (RC-11)', async () => {
  const onSend = vi.fn(async () => true)
  const onRinari = vi.fn(async () => true)
  render(composer({ onSend, onRinari }))
  const user = userEvent.setup()
  const textarea = screen.getByRole('textbox', { name: 'Mensaje' })
  await user.type(textarea, '@ri')
  expect(await screen.findByTestId('composer-rinari')).toBeTruthy()
  await user.keyboard('{Tab}')
  expect((textarea as HTMLTextAreaElement).value).toBe('@Rinari ')
  await user.type(textarea, 'resume lo que va')
  await user.keyboard('{Enter}')
  await waitFor(() => expect(onRinari).toHaveBeenCalledWith('resume lo que va', []))
  expect(onSend).not.toHaveBeenCalled()
  expect((textarea as HTMLTextAreaElement).value).toBe('')
})

it('reaches her while the chat works, instead of joining its turn', async () => {
  const onSteer = vi.fn(async () => true)
  const onRinari = vi.fn(async () => true)
  render(composer({ onSteer, onRinari, streaming: true }))
  const user = userEvent.setup()
  const textarea = screen.getByRole('textbox', { name: 'Mensaje' })
  await user.type(textarea, '@Rinari avísame cuando acabe')
  await user.keyboard('{Enter}')
  await waitFor(() => expect(onRinari).toHaveBeenCalledWith('avísame cuando acabe', []))
  expect(onSteer).not.toHaveBeenCalled()
})

it('keeps the message when it could not reach her, and offers nothing without Presencia', async () => {
  const onRinari = vi.fn(async () => false)
  const { unmount } = render(composer({ onRinari }))
  const user = userEvent.setup()
  const textarea = screen.getByRole('textbox', { name: 'Mensaje' })
  await user.type(textarea, '@Rinari hola')
  await user.keyboard('{Enter}')
  await waitFor(() => expect(onRinari).toHaveBeenCalled())
  await waitFor(() => expect((textarea as HTMLTextAreaElement).value).toBe('@Rinari hola'))
  unmount()
  useComposerStore.setState({ sessionKey: 'draft', text: '', attachments: [], draftsBySession: {} })

  const onSend = vi.fn(async () => true)
  render(composer({ onSend }))
  const box = screen.getByRole('textbox', { name: 'Mensaje' })
  await user.type(box, '@')
  expect(screen.queryByTestId('composer-rinari')).toBeNull()
  await user.type(box, 'Rinari hola')
  await user.keyboard('{Enter}')
  await waitFor(() => expect(onSend).toHaveBeenCalledWith('@Rinari hola', []))
})
