// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  FileLink,
  FileTurnContext,
  FileViewer,
  FileWorkspaceProvider,
  fileUrlTransform,
  localFileTarget,
} from './FileWorkspace'
import type { ReactNode } from 'react'
import { desktopApi } from '../../services/desktop'
import { setPlatformForTests } from '../../platform'
import { createTestBridge, type TestBridge } from '../../platform/testBridge'
import { rememberSessionEngine, resetEnvironmentsForTests } from '../../platform/environments'
import { useEnvironments, type EnvironmentView } from '../../stores/environments'

vi.mock('../../services/desktop', () => ({
  desktopApi: {
    watchFile: vi.fn().mockResolvedValue({
      watch_id: 'watch-1',
      preview: {
        path: 'C:/repo/plan.md',
        name: 'plan.md',
        language: 'md',
        content: '# Planning document',
        size: 19,
      },
    }),
    unwatchFile: vi.fn().mockResolvedValue({}),
    readFile: vi
      .fn()
      .mockResolvedValue({
        path: 'C:/repo/plan.md',
        name: 'plan.md',
        language: 'md',
        content: '# Planning document',
        size: 19,
      }),
  },
}))
vi.mock('../../lib/highlight', () => ({ highlightToHtml: vi.fn().mockResolvedValue(null) }))
let bridge: TestBridge
let restore: () => void
beforeEach(() => {
  bridge = createTestBridge()
  bridge.engineStatus.capabilities.workspace_file_watch_v1 = true
  restore = setPlatformForTests(bridge)
})
afterEach(() => {
  cleanup()
  restore()
  vi.clearAllMocks()
})

it('handles Windows paths, spaces, line suffixes and file URIs', () => {
  expect(localFileTarget('C:/my%20repo/plan.md:12')).toBe('C:/my repo/plan.md')
  expect(localFileTarget('file:///C:/my%20repo/plan.md')).toBe('C:/my repo/plan.md')
  expect(localFileTarget('file:///home/user/plan.md')).toBe('/home/user/plan.md')
  expect(localFileTarget('https://example.com/file.md')).toBe(null)
  expect(fileUrlTransform('javascript:alert(1)')).toBe('')
  expect(fileUrlTransform('data:text/html,test')).toBe('')
})

/** Controlador + visor, como los monta la superficie Archivos del dock. */
function Files({ children }: { children: ReactNode }) {
  return (
    <FileWorkspaceProvider sessionId="session">
      {children}
      <FileViewer />
    </FileWorkspaceProvider>
  )
}

it('opens the engine preview with turn provenance and deduplicates tabs', async () => {
  const user = userEvent.setup()
  render(
    <Files>
      <FileTurnContext.Provider value="old-turn">
        <FileLink href="plan.md">Open plan</FileLink>
      </FileTurnContext.Provider>
    </Files>,
  )
  await user.click(screen.getByText('Open plan'))
  expect(await screen.findByRole('heading', { name: 'Planning document' })).toBeTruthy()
  expect(desktopApi.watchFile).toHaveBeenCalledWith('session', 'plan.md', 'old-turn')
  await user.click(screen.getByText('Open plan'))
  expect(screen.getAllByRole('tab')).toHaveLength(1)
  await user.click(screen.getByText('Ver fuente'))
  expect(await screen.findByText('# Planning document')).toBeTruthy()
  await user.click(screen.getByLabelText('Cerrar plan.md'))
  expect(screen.queryAllByRole('tab')).toHaveLength(0)
  expect(desktopApi.unwatchFile).toHaveBeenCalledWith('session', 'watch-1')
})

it('shows missing file errors without replacing the conversation', async () => {
  vi.mocked(desktopApi.watchFile).mockRejectedValueOnce(new Error('File no longer exists'))
  const user = userEvent.setup()
  render(
    <Files>
      <FileLink href="missing.md">Original conversation</FileLink>
    </Files>,
  )
  await user.click(screen.getByText('Original conversation'))
  expect((await screen.findByRole('alert')).textContent).toContain('File no longer exists')
  expect(screen.getByText('Original conversation')).toBeTruthy()
})

it('refreshes watched files and preserves the last content when the refresh fails', async () => {
  const user = userEvent.setup()
  render(<Files><FileLink href="plan.md">Open plan</FileLink></Files>)
  await user.click(screen.getByText('Open plan'))
  expect(await screen.findByRole('heading', { name: 'Planning document' })).toBeTruthy()

  vi.mocked(desktopApi.readFile).mockResolvedValueOnce({
    path: 'C:/repo/plan.md', name: 'plan.md', language: 'md', content: '# Updated', size: 9,
  })
  bridge.emitEngineEvent({
    type: 'event', event: 'workspace.file.changed',
    payload: { watch_id: 'watch-1', session_id: 'session', path: 'C:/repo/plan.md', revision: 1, state: 'changed' },
  })
  expect(await screen.findByRole('heading', { name: 'Updated' })).toBeTruthy()

  vi.mocked(desktopApi.readFile).mockRejectedValueOnce(new Error('PERMISSION_DENIED'))
  bridge.emitEngineEvent({
    type: 'event', event: 'workspace.file.changed',
    payload: { watch_id: 'watch-1', session_id: 'session', path: 'C:/repo/plan.md', revision: 2, state: 'recreated' },
  })
  expect(await screen.findByText(/PERMISSION_DENIED/)).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Updated' })).toBeTruthy()
})

const preview = (title: string) => ({ path: 'C:/repo/plan.md', name: 'plan.md', language: 'md', content: `# ${title}`, size: title.length + 2 })
function changed(revision: number, state = 'changed') {
  bridge.emitEngineEvent({ type: 'event', event: 'workspace.file.changed',
    payload: { watch_id: 'watch-1', session_id: 'session', revision, state } })
}

it('keeps a deleted preview until a valid recreation and ignores older revisions', async () => {
  const user = userEvent.setup()
  render(<Files><FileLink href="plan.md">Open plan</FileLink></Files>)
  await user.click(screen.getByText('Open plan'))
  await screen.findByRole('heading', { name: 'Planning document' })
  act(() => changed(1, 'deleted'))
  expect(screen.getByRole('heading', { name: 'Planning document' })).toBeTruthy()
  expect(screen.getByText('El archivo fue eliminado.')).toBeTruthy()
  vi.mocked(desktopApi.readFile).mockResolvedValueOnce(preview('Recreated'))
  act(() => changed(2, 'recreated'))
  await screen.findByRole('heading', { name: 'Recreated' })
  act(() => changed(1, 'deleted'))
  expect(screen.queryByText('El archivo fue eliminado.')).toBeNull()
})

it('does not let a slow manual refresh overwrite a newer deletion', async () => {
  const user = userEvent.setup()
  render(<Files><FileLink href="plan.md">Open plan</FileLink></Files>)
  await user.click(screen.getByText('Open plan'))
  await screen.findByRole('heading', { name: 'Planning document' })
  let resolve!: (file: ReturnType<typeof preview>) => void
  vi.mocked(desktopApi.readFile).mockReturnValueOnce(new Promise(r => { resolve = r }))
  await user.click(screen.getByLabelText('Recargar archivo'))
  act(() => changed(1, 'deleted'))
  await act(async () => resolve(preview('Obsolete')))
  expect(screen.queryByRole('heading', { name: 'Obsolete' })).toBeNull()
  expect(screen.getByText('El archivo fue eliminado.')).toBeTruthy()
})

it('releases a watch returned after its tab was closed and reopened', async () => {
  const user = userEvent.setup()
  let resolve!: (value: { watch_id: string; preview: ReturnType<typeof preview> }) => void
  vi.mocked(desktopApi.watchFile).mockReturnValueOnce(new Promise(r => { resolve = r }))
  render(<Files><FileLink href="plan.md">Open plan</FileLink></Files>)
  await user.click(screen.getByText('Open plan'))
  await waitFor(() => expect(desktopApi.watchFile).toHaveBeenCalledTimes(1))
  await user.click(screen.getByLabelText('Cerrar plan.md'))
  await user.click(screen.getByText('Open plan'))
  await screen.findByRole('heading', { name: 'Planning document' })
  await act(async () => resolve({ watch_id: 'stale-watch', preview: preview('Obsolete') }))
  expect(desktopApi.unwatchFile).toHaveBeenCalledWith('session', 'stale-watch')
  expect(screen.queryByRole('heading', { name: 'Obsolete' })).toBeNull()
})

it('uses manual reads when the Engine does not advertise watches', async () => {
  bridge.engineStatus.capabilities.workspace_file_watch_v1 = false
  const user = userEvent.setup()
  render(<Files><FileLink href="plan.md">Open plan</FileLink></Files>)
  await user.click(screen.getByText('Open plan'))
  await screen.findByRole('heading', { name: 'Planning document' })
  expect(desktopApi.watchFile).not.toHaveBeenCalled()
  await user.click(screen.getByLabelText('Recargar archivo'))
  expect(desktopApi.readFile).toHaveBeenCalledTimes(2)
})

it('discards session tabs and releases watches on a session switch', async () => {
  const user = userEvent.setup()
  const content = (id: string) => <FileWorkspaceProvider sessionId={id}><FileLink href="plan.md">Open plan</FileLink><FileViewer /></FileWorkspaceProvider>
  const view = render(content('session'))
  await user.click(screen.getByText('Open plan'))
  await screen.findByRole('heading', { name: 'Planning document' })
  view.rerender(content('other'))
  // Cada watch se retira con la sesión que lo abrió, no con la nueva.
  expect(desktopApi.unwatchFile).toHaveBeenCalledWith('session', 'watch-1')
  view.rerender(content('session'))
  expect(screen.queryAllByRole('tab')).toHaveLength(0)
})

it('re-registers open watches when the Engine restarts', async () => {
  // El registro de watches vive en el proceso del Engine. Tras reiniciarlo, la
  // pestaña seguía abierta pero ya no se sincronizaba, sin decirlo.
  const user = userEvent.setup()
  const content = (generation: number) => (
    <FileWorkspaceProvider sessionId="session" engineGeneration={generation}>
      <FileLink href="plan.md">Open plan</FileLink>
      <FileViewer />
    </FileWorkspaceProvider>
  )
  const view = render(content(1))
  await user.click(screen.getByText('Open plan'))
  await screen.findByRole('heading', { name: 'Planning document' })
  expect(desktopApi.watchFile).toHaveBeenCalledTimes(1)
  // El watch viejo llega a la revisión 3 antes del reinicio.
  vi.mocked(desktopApi.readFile).mockResolvedValueOnce(preview('Before restart'))
  act(() => changed(3))
  await screen.findByRole('heading', { name: 'Before restart' })

  vi.mocked(desktopApi.watchFile).mockResolvedValueOnce({ watch_id: 'watch-2', preview: preview('Rewatched') })
  view.rerender(content(2))
  await screen.findByRole('heading', { name: 'Rewatched' })
  expect(desktopApi.watchFile).toHaveBeenCalledTimes(2)
  expect(desktopApi.watchFile).toHaveBeenLastCalledWith('session', 'plan.md', undefined)

  // Un evento del watch viejo ya no significa nada.
  act(() => changed(5, 'deleted'))
  expect(screen.queryByText('El archivo fue eliminado.')).toBeNull()
  // El nuevo empieza sus revisiones en 1 y se atiende: la monotonía se reinició.
  vi.mocked(desktopApi.readFile).mockResolvedValueOnce(preview('After restart'))
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'workspace.file.changed',
    payload: { watch_id: 'watch-2', session_id: 'session', revision: 1, state: 'changed' } }))
  await screen.findByRole('heading', { name: 'After restart' })

  // La misma generación no vuelve a inscribir nada.
  view.rerender(content(2))
  expect(desktopApi.watchFile).toHaveBeenCalledTimes(2)
})

it('the files of a conversation of a server follow what that one can do, and are watched again when it is back', async () => {
  // This computer's Rinari does not watch files: the one of the server does.
  bridge.engineStatus.capabilities.workspace_file_watch_v1 = false
  const before = useEnvironments.getState().environments
  const server = (state: EnvironmentView['state']) => useEnvironments.setState({ environments: [...before,
    { engine: 'srv_1', name: 'Taller', machineName: null, kind: 'remote', state, environmentId: null, capabilities: state === 'ready' ? { workspace_file_watch_v1: true } : {} }] })
  rememberSessionEngine('session', 'srv_1')
  server('ready')
  const user = userEvent.setup()
  const content = (generation: number) => (
    <FileWorkspaceProvider sessionId="session" engineGeneration={generation}>
      <FileLink href="plan.md">Open plan</FileLink>
      <FileViewer />
    </FileWorkspaceProvider>
  )
  const view = render(content(1))
  await user.click(screen.getByText('Open plan'))
  await screen.findByRole('heading', { name: 'Planning document' })
  expect(desktopApi.watchFile).toHaveBeenCalledTimes(1)

  vi.mocked(desktopApi.watchFile).mockResolvedValueOnce({ watch_id: 'watch-2', preview: preview('Changed meanwhile') })
  act(() => server('degraded'))
  expect(desktopApi.watchFile).toHaveBeenCalledTimes(1)
  act(() => server('ready'))
  await screen.findByRole('heading', { name: 'Changed meanwhile' })
  // If only the connection was lost, the earlier one was still there.
  await waitFor(() => expect(desktopApi.unwatchFile).toHaveBeenCalledWith('session', 'watch-1'))

  // This computer's Rinari starting again has nothing to do with them.
  view.rerender(content(2))
  expect(desktopApi.watchFile).toHaveBeenCalledTimes(2)
  useEnvironments.setState({ environments: before })
  resetEnvironmentsForTests()
})

it('falls back to manual reads when the restarted Engine has no watches', async () => {
  const user = userEvent.setup()
  const content = (generation: number) => (
    <FileWorkspaceProvider sessionId="session" engineGeneration={generation}>
      <FileLink href="plan.md">Open plan</FileLink>
      <FileViewer />
    </FileWorkspaceProvider>
  )
  const view = render(content(1))
  await user.click(screen.getByText('Open plan'))
  await screen.findByRole('heading', { name: 'Planning document' })
  vi.mocked(desktopApi.watchFile).mockRejectedValueOnce(
    Object.assign(new Error('unknown method'), { code: 'UNKNOWN_METHOD' }),
  )
  vi.mocked(desktopApi.readFile).mockResolvedValueOnce(preview('Read manually'))
  view.rerender(content(2))
  await screen.findByRole('heading', { name: 'Read manually' })
  expect(screen.queryByRole('alert')).toBeNull()
})

it('plays a large video and shows a large image without reading them as text', async () => {
  bridge.engineStatus.capabilities.workspace_file_resolve_v1 = true
  bridge.mediaKinds['out/promo.mp4'] = 'video'
  bridge.mediaKinds['out/poster.png'] = 'image'
  render(
    <Files>
      <FileTurnContext.Provider value="turn-7">
        <FileLink href="out/promo.mp4">Ver la promo</FileLink>
        <FileLink href="out/poster.png">Póster</FileLink>
      </FileTurnContext.Provider>
    </Files>,
  )
  await userEvent.click(screen.getByText('Ver la promo'))
  const video = await waitFor(() => {
    const element = document.querySelector('video')
    expect(element).toBeTruthy()
    return element!
  })
  expect(video.getAttribute('src')).toBe('app://rinari/__media/test-promo.mp4')
  await userEvent.click(screen.getByText('Póster'))
  await waitFor(() => expect(document.querySelector('img[src="app://rinari/__media/test-poster.png"]')).toBeTruthy())
  expect(desktopApi.watchFile).not.toHaveBeenCalled()
  expect(desktopApi.readFile).not.toHaveBeenCalled()
})

it('offers opening outside or in its folder for files without a viewer', async () => {
  bridge.engineStatus.capabilities.workspace_file_resolve_v1 = true
  bridge.mediaKinds['out/manual.pdf'] = 'pdf'
  render(
    <Files>
      <FileTurnContext.Provider value="turn-7">
        <FileLink href="out/manual.pdf">Manual</FileLink>
      </FileTurnContext.Provider>
    </Files>,
  )
  await userEvent.click(screen.getByText('Manual'))
  await screen.findByText(/no tiene un visor/)
  const reveal = screen.getAllByRole('button', { name: 'Abrir en el Explorador de archivos' })
  await userEvent.click(reveal.at(-1)!)
  expect(bridge.revealedFiles).toEqual([{ session_id: 'session', path: 'out/manual.pdf', turn_id: 'turn-7' }])
  await userEvent.click(screen.getAllByRole('button', { name: 'Abrir externamente' }).at(-1)!)
  expect(bridge.openedFiles).toEqual([{ session_id: 'session', path: 'out/manual.pdf', turn_id: 'turn-7' }])
})

it('the context menu of a file link reveals it with its own session and turn', async () => {
  render(
    <Files>
      <FileTurnContext.Provider value="turn-7">
        <FileLink href="out/poster.png">Póster</FileLink>
        <FileLink href="https://example.com">Web</FileLink>
      </FileTurnContext.Provider>
    </Files>,
  )
  const menu = (element: Element) => element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 6 }))
  act(() => { menu(screen.getByText('Póster')) })
  const items = bridge.menus.at(-1)!.items
  expect(items.map((item) => item.text)).toEqual(['Abrir archivo', 'Abrir en el Explorador de archivos', 'Copiar dirección'])
  const reveal = items[1]
  if (reveal.kind !== 'action') throw new Error('expected an action')
  reveal.run()
  expect(bridge.revealedFiles).toEqual([{ session_id: 'session', path: 'out/poster.png', turn_id: 'turn-7' }])
  const before = bridge.menus.length
  act(() => { menu(screen.getByText('Web')) })
  expect(bridge.menus.length).toBe(before)
})

it('#67: empty links are text, sandbox paths become the file name, relative and artifact links open', async () => {
  expect(localFileTarget('')).toBe(null)
  expect(localFileTarget('   ')).toBe(null)
  expect(localFileTarget('sandbox:/mnt/data/ventas.csv')).toBe('ventas.csv')
  expect(localFileTarget('artifact://ses/media/a.png')).toBe('artifact://ses/media/a.png')
  expect(localFileTarget('out/informe.pdf')).toBe('out/informe.pdf')
  expect(fileUrlTransform('sandbox:/mnt/data/ventas.csv')).toBe('sandbox:/mnt/data/ventas.csv')
  render(
    <Files>
      <FileTurnContext.Provider value="turn-9">
        <FileLink href="">Vacío</FileLink>
        <FileLink href="sandbox:/mnt/data/ventas.csv">Ventas</FileLink>
      </FileTurnContext.Provider>
    </Files>,
  )
  expect(screen.getByText('Vacío').closest('a')).toBeNull()
  const sales = screen.getByText('Ventas').closest('a')!
  expect(sales.getAttribute('data-file-path')).toBe('ventas.csv')
})

it('#35: a local path written as code becomes a link only when the file exists', async () => {
  const { default: Markdown } = await import('../../components/Markdown')
  const { looksLikeLocalPath, resetPathChecksForTests } = await import('./FileWorkspace')
  resetPathChecksForTests()
  expect(looksLikeLocalPath(String.raw`C:\Música\donde-esta-omar.mp3`)).toBe(true)
  expect(looksLikeLocalPath('/home/ana/informe.pdf')).toBe(true)
  expect(looksLikeLocalPath('npm run build')).toBe(false)
  expect(looksLikeLocalPath('src/app.ts')).toBe(false)
  const { platform } = await import('../../platform')
  const real = platform().files.media
  vi.spyOn(platform().files, 'media').mockImplementation((input) =>
    input.path.endsWith('falta.mp3') ? Promise.reject(new Error('missing')) : real(input))
  render(
    <Files>
      <Markdown>{'Listo: `C:/out/existe.mp3` y `C:/out/falta.mp3`.'}</Markdown>
    </Files>,
  )
  await waitFor(() => expect(screen.getByText('C:/out/existe.mp3').closest('a')).not.toBeNull())
  expect(screen.getByText('C:/out/existe.mp3').closest('a')!.getAttribute('data-file-path')).toBe('C:/out/existe.mp3')
  expect(screen.getByText('C:/out/falta.mp3').closest('a')).toBeNull()
})

it('a path that exists for one conversation says nothing of another one, in its folder or its environment', async () => {
  const { default: Markdown } = await import('../../components/Markdown')
  const { resetPathChecksForTests } = await import('./FileWorkspace')
  resetPathChecksForTests()
  const { platform } = await import('../../platform')
  const real = platform().files.media
  const media = vi.spyOn(platform().files, 'media').mockImplementation((input) =>
    input.session_id === 'ses_far' ? Promise.reject(new Error('not there')) : real(input))
  const view = (sessionId: string) => (
    <FileWorkspaceProvider key={sessionId} sessionId={sessionId}><Markdown>{'Listo: `/srv/out/lista.pdf`.'}</Markdown></FileWorkspaceProvider>
  )
  const { rerender } = render(view('ses_here'))
  await waitFor(() => expect(screen.getByText('/srv/out/lista.pdf').closest('a')).not.toBeNull())
  rerender(view('ses_far'))
  await waitFor(() => expect(media).toHaveBeenCalledTimes(2))
  expect(screen.getByText('/srv/out/lista.pdf').closest('a')).toBeNull()
})
