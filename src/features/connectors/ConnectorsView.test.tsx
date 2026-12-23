// @vitest-environment jsdom
import { installMockPlatform } from '../../test/mockPlatform'
const { bridge } = installMockPlatform()
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { engineApi, type McpCatalogEntry, type McpServer, type McpToolPermissions } from '../../services/engine'
import ConnectorsView from './ConnectorsView'
import { resetConnectorEvents } from './connectorStore'
import { useSignIn } from './SignInDialog'

const ALL = { mcp_remote_v1: true, mcp_oauth_v1: true, mcp_background_connect_v1: true, mcp_tool_permissions_v1: true, mcp_catalog_v1: true }

const notion: McpServer = { name: 'notion', transport: 'http', command: '', url: 'https://mcp.notion.com/mcp', scope: 'global', enabled: true, connected: false, updated_at: null, auth: { kind: 'oauth' }, status: 'error', connection: { code: 'MCP_AUTH_REJECTED', hint: 'oauth_required', tools: 0, resources: false, attempts: 1 } }
const local: McpServer = { name: 'files', transport: 'stdio', command: 'npx -y files', scope: 'project', project_root: 'C:/repo', enabled: true, connected: false, updated_at: null, status: 'error', connection: { code: 'MCP_SPAWN_FAILED', hint: 'check_command_installed', message: 'npx not found', tools: 0, resources: false, attempts: 3, retry_in_s: 8 } }
const notionEntry = {
  id: 'notion', name: 'Notion', logo: 'notion', category: 'work', description: { es: 'Páginas y bases de Notion.', en: 'Notion pages.' }, docs_url: 'https://developers.notion.com/docs/mcp',
  server: { transport: 'http', url: 'https://mcp.notion.com/mcp', auth: { kind: 'oauth' } }, setup: { kind: 'registration', help: { es: 'Pulsa Conectar.', en: 'Press Connect.' } },
  added: true, servers: [{ name: 'notion', scope: 'global', enabled: true, status: 'error' }],
} as McpCatalogEntry
const gmailEntry = {
  id: 'google-gmail', name: 'Gmail', logo: 'google-gmail', category: 'google', group: 'google', preview: true,
  description: { es: 'Correos de Gmail.', en: 'Gmail.' }, notes: { es: 'Los MCP de Google Workspace están en Developer Preview.', en: 'Preview.' }, docs_url: 'https://developers.google.com',
  server: { transport: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1', auth: { kind: 'oauth' } },
  setup: { kind: 'own_client', fields: [{ name: 'client_id', required: true }, { name: 'client_secret', required: true }, { name: 'redirect_port', required: false }], console_url: 'https://console.cloud.google.com/apis/credentials' },
  added: false, servers: [],
} as McpCatalogEntry

const tools: McpToolPermissions = {
  name: 'files', scope: 'project', status: 'connected', default: null,
  tools: [{ name: 'delete_file', tool: 'mcp.files.delete_file', title: 'Delete file', description: 'Deletes a file', listed: true, annotations: { server: { destructiveHint: true } }, kind: 'destructive', sends_out: false, setting: null, decision: null, decision_source: 'mode', by_mode: {} }],
}

beforeEach(() => {
  vi.spyOn(engineApi, 'mcpList').mockResolvedValue({ servers: [notion, local] })
  vi.spyOn(engineApi, 'mcpCatalogList').mockResolvedValue({ version: 1, entries: [notionEntry, gmailEntry] })
  vi.spyOn(engineApi, 'mcpAuthStatus').mockResolvedValue({ name: 'notion', kind: 'oauth', signed_in: false, reauth_required: false, has_refresh_token: false, scopes: [] })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); resetConnectorEvents(); useSignIn.getState().close() })

function mount(capabilities: Record<string, boolean> = ALL) {
  return render(<I18nProvider lang="es"><ConnectorsView onChanged={() => {}} engineCapabilities={capabilities} /></I18nProvider>)
}
const card = (name: string) => document.querySelector(`[data-connector="${name}"]`) as HTMLElement
const findCard = (name: string) => waitFor(() => { const found = card(name); if (!found) throw new Error(`no card ${name}`); return found })

it('shows each connector with its chip, its real state and the plain-language hint', async () => {
  mount()
  await waitFor(() => expect(card('files')).toBeTruthy())
  const files = card('files')
  expect(within(files).getByText('MCP local')).toBeTruthy()
  expect(within(files).getByText('Este proyecto')).toBeTruthy()
  expect(within(files).getByText('Error')).toBeTruthy()
  expect(files.textContent).toContain('Comprueba que el programa esté instalado')
  expect(files.textContent).toContain('Rinari lo volverá a intentar solo.')
  const notionCard = card('notion')
  expect(within(notionCard).getByText('Notion')).toBeTruthy()
  expect(within(notionCard).getByText('MCP remoto')).toBeTruthy()
  expect(within(notionCard).getByText('Falta iniciar sesión')).toBeTruthy()
  expect(within(notionCard).getByText('Sin sesión iniciada')).toBeTruthy()
  // What asks something of the owner comes first; nothing says «connected».
  expect(document.body.textContent).not.toContain('Conectado')
})

it('what a notice names opens; one that is gone says so on the list, and an unread list says nothing', async () => {
  const { useUIStore } = await import('../../stores/ui')
  const said = vi.spyOn(toast, 'info').mockReturnValue('')
  useUIStore.getState().openConnector('notion', 'local')
  mount()
  expect(await screen.findByTestId('connector-detail')).toBeTruthy()
  expect(said).not.toHaveBeenCalled()
  // Another notice, with that one still open: the list is the closest there is.
  act(() => useUIStore.getState().openConnector('drive', 'local'))
  await waitFor(() => expect(said).toHaveBeenCalledWith('drive', { description: 'Ya no existe: puede que se haya borrado o cerrado.' }))
  expect(screen.queryByTestId('connector-detail')).toBeNull()
  expect(await findCard('files')).toBeTruthy()
  expect(useUIStore.getState().connectorFocus).toBeNull()
  cleanup()

  said.mockClear()
  vi.spyOn(engineApi, 'mcpList').mockRejectedValue(new Error('offline'))
  act(() => useUIStore.getState().openConnector('drive', 'local'))
  mount()
  await waitFor(() => expect(document.body.textContent).toContain('offline'))
  expect(said).not.toHaveBeenCalled()
  // Still to be opened when it can be read.
  expect(useUIStore.getState().connectorFocus).toBe('drive')
  act(() => useUIStore.getState().goChat())
  useUIStore.getState().clearConnectorFocus()
})

it('reconnects and follows the state from the event, not from the click', async () => {
  const reconnect = vi.spyOn(engineApi, 'mcpReconnect').mockResolvedValue({ server: { ...local, status: 'connecting' } })
  mount()
  const user = userEvent.setup()
  await user.click(await within(await findCard('files')).findByRole('button', { name: 'Reconectar' }))
  expect(reconnect).toHaveBeenCalledWith('files', 'local')
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'mcp.status.changed', payload: { name: 'files', status: 'connected', connection: { tools: 3, resources: false, attempts: 4 } } }))
  await waitFor(() => expect(within(card('files')).getByText('Conectado')).toBeTruthy())
  expect(card('files').textContent).toContain('3 herramientas')
})

it('signs in with progress from the events and says «signed in», not «connected»', async () => {
  const start = vi.spyOn(engineApi, 'mcpAuthStart').mockResolvedValue({ name: 'notion', flow_id: 'f1', authorize_url: 'https://auth.example/authorize?x=1', redirect_uri: 'http://127.0.0.1:5555/callback', browser_opened: true, client: 'registered' })
  mount()
  const user = userEvent.setup()
  await user.click(await within(await findCard('notion')).findByRole('button', { name: 'Iniciar sesión' }))
  expect(start).toHaveBeenCalledWith('notion', 'local')
  const dialog = await screen.findByTestId('connector-signin')
  expect(await within(dialog).findByText('Abrí tu navegador. Termina de iniciar sesión ahí.')).toBeTruthy()
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'mcp.auth.progress', payload: { name: 'notion', flow_id: 'f1', stage: 'exchanging_code' } }))
  await waitFor(() => expect(dialog.querySelector('[data-state="current"]')?.textContent).toContain('Guardar la sesión'))
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'mcp.auth.finished', payload: { name: 'notion', flow_id: 'f1', outcome: 'signed_in' } }))
  expect(await within(dialog).findByText('Sesión iniciada')).toBeTruthy()
  expect(dialog.textContent).toContain('Rinari está conectando el servidor')
})

it('cancels a pending sign-in and explains a refused one', async () => {
  vi.spyOn(engineApi, 'mcpAuthStart').mockResolvedValueOnce({ name: 'notion', flow_id: 'f2', authorize_url: 'https://auth.example/a', redirect_uri: 'http://127.0.0.1:5555/callback', browser_opened: false, client: 'registered' })
  const cancel = vi.spyOn(engineApi, 'mcpAuthCancel').mockResolvedValue({ name: 'notion', cancelled: true })
  mount()
  const user = userEvent.setup()
  await user.click(await within(await findCard('notion')).findByRole('button', { name: 'Iniciar sesión' }))
  const dialog = await screen.findByTestId('connector-signin')
  expect(await within(dialog).findByText(/No pude abrir el navegador/)).toBeTruthy()
  await user.click(within(dialog).getByRole('button', { name: 'Cancelar inicio de sesión' }))
  expect(cancel).toHaveBeenCalledWith('notion', 'local')
  await waitFor(() => expect(screen.queryByTestId('connector-signin')).toBeNull())

  vi.spyOn(engineApi, 'mcpAuthStart').mockRejectedValueOnce({ code: 'MCP_AUTH_FAILED', message: 'no client', details: { code: 'OAUTH_CLIENT_REQUIRED', hint: 'oauth_client_required', message: 'needs a client' } })
  await user.click(within(card('notion')).getByRole('button', { name: 'Iniciar sesión' }))
  const failed = await screen.findByTestId('connector-signin')
  expect(await within(failed).findByText(/no deja que Rinari se registre solo/)).toBeTruthy()
})

it('cancelling while the sign-in still starts cancels it in the Engine, and the first steps show', async () => {
  let resolve: (value: Awaited<ReturnType<typeof engineApi.mcpAuthStart>>) => void = () => {}
  vi.spyOn(engineApi, 'mcpAuthStart').mockReturnValue(new Promise((done) => { resolve = done }))
  const cancel = vi.spyOn(engineApi, 'mcpAuthCancel').mockResolvedValue({ name: 'notion', cancelled: true })
  mount()
  const user = userEvent.setup()
  await user.click(await within(await findCard('notion')).findByRole('button', { name: 'Iniciar sesión' }))
  const dialog = await screen.findByTestId('connector-signin')
  // Discovering and registering show while it starts (their flow_id comes only by event).
  await waitFor(() => expect(dialog.querySelector('[data-state="current"]')?.textContent).toContain('Buscar'))
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'mcp.auth.progress', payload: { name: 'notion', flow_id: 'f9', stage: 'registering' } }))
  await waitFor(() => expect(dialog.querySelector('[data-state="current"]')?.textContent).toContain('Preparar el cliente'))
  await user.click(within(dialog).getByRole('button', { name: 'Cancelar inicio de sesión' }))
  expect(cancel).toHaveBeenCalledWith('notion', 'local')
  await waitFor(() => expect(screen.queryByTestId('connector-signin')).toBeNull())
  // If the Engine still answered with a sign-in waiting for the browser, it is cancelled too.
  await act(async () => resolve({ name: 'notion', flow_id: 'f9', authorize_url: 'https://auth.example/a', redirect_uri: 'http://127.0.0.1:5555/callback', browser_opened: true, client: 'registered' }))
  await waitFor(() => expect(cancel).toHaveBeenCalledTimes(2))
})

it('leaving Conectores mid sign-in cancels it and does not start another on return', async () => {
  const start = vi.spyOn(engineApi, 'mcpAuthStart').mockReturnValue(new Promise(() => {}))
  const cancel = vi.spyOn(engineApi, 'mcpAuthCancel').mockResolvedValue({ name: 'notion', cancelled: true })
  const view = mount()
  const user = userEvent.setup()
  await user.click(await within(await findCard('notion')).findByRole('button', { name: 'Iniciar sesión' }))
  await screen.findByTestId('connector-signin')
  view.unmount()
  expect(cancel).toHaveBeenCalledWith('notion', 'local')
  expect(useSignIn.getState().name).toBeNull()
  mount()
  await findCard('notion')
  expect(screen.queryByTestId('connector-signin')).toBeNull()
  expect(start).toHaveBeenCalledTimes(1)
})

it('cancels a sign-in where it was asked, whatever environment is in use by then', async () => {
  const { setContextEngine } = await import('../../platform/environments')
  vi.spyOn(engineApi, 'mcpAuthStart').mockReturnValue(new Promise(() => {}))
  const cancel = vi.spyOn(engineApi, 'mcpAuthCancel').mockResolvedValue({ name: 'notion', cancelled: true })
  const view = mount()
  const user = userEvent.setup()
  await user.click(await within(await findCard('notion')).findByRole('button', { name: 'Iniciar sesión' }))
  await screen.findByTestId('connector-signin')
  try {
    // Leaving Settings goes back to the environment of the open conversation.
    act(() => setContextEngine('srv'))
    view.unmount()
    expect(cancel).toHaveBeenCalledWith('notion', 'local')
  } finally {
    setContextEngine('local')
  }
})

it('what a connector of the same name does in another environment is not told here', async () => {
  mount()
  const user = userEvent.setup()
  const files = await findCard('files')
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'mcp.status.changed', payload: { name: 'files', status: 'connected', connection: { tools: 3, resources: false, attempts: 1 } } }))
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'mcp.status.changed', engine: 'srv', payload: { name: 'files', status: 'reauth_required' } }))
  expect(await within(files).findByText('Conectado')).toBeTruthy()
  expect(within(files).queryByText('Hay que reconectar')).toBeNull()
  await user.click(within(files).getByRole('button', { name: 'Detalles' }))
  await user.click(within(await screen.findByTestId('connector-detail')).getByRole('tab', { name: 'Actividad' }))
  expect((await screen.findByTestId('connector-activity')).querySelectorAll('li')).toHaveLength(1)
})

it('sets Allow / Ask / Block per tool, the connector default and corrects an annotation', async () => {
  vi.spyOn(engineApi, 'mcpToolsList').mockResolvedValue({ server: tools })
  const set = vi.spyOn(engineApi, 'mcpToolsSet').mockImplementation(async (request) => ({ server: { ...tools, tools: [{ ...tools.tools[0], setting: request.decision ?? null, decision: request.decision ?? null, decision_source: 'tool' }] }, tool: tools.tools[0] }))
  const setDefault = vi.spyOn(engineApi, 'mcpToolsSetDefault').mockResolvedValue({ server: { ...tools, default: 'ask' } })
  vi.spyOn(engineApi, 'projectIntelligence').mockResolvedValue({ instructions: { trusted: true, scopes: [] } } as never)
  mount()
  const user = userEvent.setup()
  await user.click(await within(await findCard('files')).findByRole('button', { name: 'Detalles' }))
  const detail = await screen.findByTestId('connector-detail')
  const tool = await within(detail).findByText('Delete file')
  const row = tool.closest('[data-tool]') as HTMLElement
  expect(within(row).getByText('Destructiva')).toBeTruthy()
  await user.click(within(row).getByRole('radio', { name: 'Bloquear' }))
  expect(set).toHaveBeenCalledWith({ name: 'files', tool: 'delete_file', decision: 'deny', scope: 'project' }, 'local')
  await waitFor(() => expect(within(row).getByRole('radio', { name: 'Bloquear' }).getAttribute('aria-checked')).toBe('true'))
  await user.click(within(row).getByRole('radio', { name: 'Por defecto' }))
  expect(set).toHaveBeenLastCalledWith({ name: 'files', tool: 'delete_file', decision: null, scope: 'project' }, 'local')

  await user.click(within(screen.getByTestId('connector-default')).getByRole('radio', { name: 'Preguntar' }))
  expect(setDefault).toHaveBeenCalledWith({ name: 'files', decision: 'ask', scope: 'project' }, 'local')

  await user.click(within(row).getByText('Anotaciones'))
  await user.click(within(row).getByRole('button', { name: /Puede borrar o cambiar datos/ }))
  await user.click(await screen.findByRole('menuitem', { name: 'No' }))
  expect(set).toHaveBeenLastCalledWith({ name: 'files', tool: 'delete_file', annotations: { destructiveHint: false }, scope: 'project' }, 'local')

  // Scope: this project, its folder and whether it is trusted.
  await user.click(within(detail).getByRole('tab', { name: 'Conexión' }))
  const scope = await within(detail).findByTestId('connector-scope')
  expect(scope.textContent).toContain('Solo en este proyecto')
  expect(scope.textContent).toContain('C:/repo')
  expect(await within(scope).findByText('Carpeta de confianza')).toBeTruthy()
})

it('adds from the catalog and goes straight to sign in when nothing else is needed', async () => {
  const add = vi.spyOn(engineApi, 'mcpCatalogAdd').mockResolvedValue({ server: { ...notion, name: 'notion-2' }, entry_id: 'notion', next: 'sign_in' })
  vi.spyOn(engineApi, 'mcpAuthStart').mockReturnValue(new Promise(() => {}))
  mount()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Agregar conector' }))
  const catalog = await screen.findByTestId('connector-catalog')
  await user.click(await within(catalog).findByRole('button', { name: /Notion/ }))
  expect(within(catalog).getByText(/Ya lo tienes como notion/)).toBeTruthy()
  await user.click(within(catalog).getByRole('button', { name: 'Agregar e iniciar sesión' }))
  expect(add).toHaveBeenCalledWith({ id: 'notion' }, 'local')
  expect(await screen.findByTestId('connector-signin')).toBeTruthy()
})

// Planka Ideas-2: los MCP de Google Workspace piden el Developer Preview de
// Google, así que mientras el catálogo los marque `preview` no se ofrecen.
it('does not offer a connector in preview, nor a category left empty by it', async () => {
  mount()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Agregar conector' }))
  const catalog = await screen.findByTestId('connector-catalog')
  expect(await within(catalog).findByRole('button', { name: /Notion/ })).toBeTruthy()
  expect(within(catalog).queryByRole('button', { name: /Gmail/ })).toBeNull()
  expect(catalog.querySelector('[data-category="google"]')).toBeNull()
  await user.type(within(catalog).getByLabelText('Buscar conectores'), 'gmail')
  expect(await within(catalog).findByText('Nada coincide con la búsqueda.')).toBeTruthy()
})

it('guides Google step by step once it is out of preview, and asks only for the own client', async () => {
  vi.mocked(engineApi.mcpCatalogList).mockResolvedValue({ version: 1, entries: [notionEntry, { ...gmailEntry, preview: false }] })
  const add = vi.spyOn(engineApi, 'mcpCatalogAdd').mockResolvedValue({ server: { ...notion, name: 'google-gmail' }, entry_id: 'google-gmail', next: 'sign_in' })
  vi.spyOn(engineApi, 'mcpAuthStart').mockReturnValue(new Promise(() => {}))
  mount()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Agregar conector' }))
  const catalog = await screen.findByTestId('connector-catalog')
  await user.click(await within(catalog).findByRole('button', { name: /Gmail/ }))
  const guide = within(catalog).getByTestId('google-guide')
  expect(guide.querySelectorAll('li')).toHaveLength(6)
  const submit = within(catalog).getByRole('button', { name: 'Agregar e iniciar sesión' })
  expect(submit).toHaveProperty('disabled', true)
  await user.type(within(catalog).getByLabelText('Client ID'), 'id-123.apps.googleusercontent.com')
  await user.type(within(catalog).getByLabelText('Client Secret'), 'GOCSPX-secret')
  await user.type(within(catalog).getByLabelText(/Puerto de redirección/), '8765')
  await user.click(submit)
  expect(add).toHaveBeenCalledWith({ id: 'google-gmail', client_id: 'id-123.apps.googleusercontent.com', client_secret: 'GOCSPX-secret', redirect_port: 8765 }, 'local')
})

it('without the new capabilities it offers only what works: the manual form, no import', async () => {
  mount({ mcp_remote_v1: true })
  const user = userEvent.setup()
  await waitFor(() => expect(card('files')).toBeTruthy())
  expect(screen.queryByRole('button', { name: 'Importar de otra app' })).toBeNull()
  expect(within(card('notion')).queryByRole('button', { name: 'Iniciar sesión' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Agregar conector' }))
  const form = await screen.findByTestId('mcp-server-dialog')
  expect(within(form).queryByRole('radio', { name: 'Iniciar sesión (OAuth)' })).toBeNull()
})

it('«Probar» in the detail shows its result and its error there, one run at a time', async () => {
  vi.spyOn(engineApi, 'mcpToolsList').mockResolvedValue({ server: tools })
  vi.spyOn(engineApi, 'projectIntelligence').mockResolvedValue({ instructions: { trusted: true, scopes: [] } } as never)
  let finish!: (value: Awaited<ReturnType<typeof engineApi.mcpTest>>) => void
  const test = vi.spyOn(engineApi, 'mcpTest').mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  mount()
  const user = userEvent.setup()
  await user.click(await within(await findCard('files')).findByRole('button', { name: 'Detalles' }))
  const detail = await screen.findByTestId('connector-detail')
  await user.click(within(detail).getByRole('tab', { name: 'Conexión' }))
  const probe = await within(detail).findByTestId('connector-detail-test')
  await user.click(probe)
  expect(probe).toHaveProperty('disabled', true)
  await user.click(probe)
  expect(test).toHaveBeenCalledTimes(1)
  await act(async () => { finish({ test: { ok: true, tools: 4, latency_ms: 12 } } as never) })
  expect(await within(detail).findByText(/4 herramientas/)).toBeTruthy()
  expect(probe).toHaveProperty('disabled', false)

  test.mockRejectedValueOnce({ code: 'MCP_SPAWN_FAILED', message: 'npx not found' })
  await user.click(probe)
  const failure = await within(detail).findByRole('alert')
  expect(failure.textContent).toContain('No se pudo arrancar el programa')
  expect(failure.textContent).toContain('npx not found')
})

it('a tools refetch that started before a change does not undo it when it comes back later', async () => {
  const list = vi.spyOn(engineApi, 'mcpToolsList').mockResolvedValueOnce({ server: tools })
  vi.spyOn(engineApi, 'mcpToolsSet').mockImplementation(async (request) => ({ server: { ...tools, tools: [{ ...tools.tools[0], setting: request.decision ?? null, decision: request.decision ?? null, decision_source: 'tool' }] }, tool: tools.tools[0] }))
  mount()
  const user = userEvent.setup()
  await user.click(await within(await findCard('files')).findByRole('button', { name: 'Detalles' }))
  const detail = await screen.findByTestId('connector-detail')
  const row = (await within(detail).findByText('Delete file')).closest('[data-tool]') as HTMLElement
  // An event asks for the tools again; that answer (still without the change) comes back late.
  let late!: (value: { server: McpToolPermissions }) => void
  list.mockImplementationOnce(() => new Promise((resolve) => { late = resolve }))
  act(() => bridge.emitEngineEvent({ type: 'event', event: 'mcp.status.changed', payload: { name: 'files', status: 'connected', connection: { tools: 1, resources: false, attempts: 1 } } }))
  await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  await user.click(within(row).getByRole('radio', { name: 'Bloquear' }))
  await waitFor(() => expect(within(row).getByRole('radio', { name: 'Bloquear' }).getAttribute('aria-checked')).toBe('true'))
  await act(async () => { late({ server: tools }) })
  expect(within(row).getByRole('radio', { name: 'Bloquear' }).getAttribute('aria-checked')).toBe('true')
})

it('signs in with this computer\'s browser for a connector of another environment', async () => {
  const { setContextEngine } = await import('../../platform/environments')
  const { useEnvironments } = await import('../../stores/environments')
  const start = vi.spyOn(engineApi, 'mcpAuthStart')
  useEnvironments.setState({
    environments: [
      { engine: 'local', name: null, machineName: 'pc', kind: 'local', state: 'ready', environmentId: 'env_pc', capabilities: {} },
      { engine: 'srv', name: 'Servidor', machineName: 'srv', kind: 'remote', state: 'ready', environmentId: 'env_srv', capabilities: { ...ALL, oauth_relay_v1: true } },
    ],
  })
  setContextEngine('srv')
  try {
    mount()
    const user = userEvent.setup()
    await user.click(await within(await findCard('notion')).findByRole('button', { name: 'Iniciar sesión' }))
    const dialog = await screen.findByTestId('connector-signin')
    await waitFor(() => expect(dialog.getAttribute('data-phase')).toBe('waiting'))
    expect(dialog.textContent).toContain('la sesión queda guardada en Servidor')
    expect(start).not.toHaveBeenCalled()
    expect(bridge.signInRelays).toEqual([{ engine: 'srv', name: 'notion' }])
    // The end comes from that Engine's own event, as with a local sign-in.
    act(() => bridge.emitEngineEvent({ type: 'event', event: 'mcp.auth.finished', engine: 'srv', payload: { name: 'notion', flow_id: 'relay-1', outcome: 'signed_in' } }))
    await waitFor(() => expect(dialog.getAttribute('data-phase')).toBe('signed_in'))

    // Closing it while it waits stops listening here and cancels it there.
    act(() => useSignIn.getState().close())
    act(() => useSignIn.getState().open('notion'))
    await waitFor(() => expect(screen.getByTestId('connector-signin').getAttribute('data-phase')).toBe('waiting'))
    await user.click(screen.getByRole('button', { name: 'Cancelar inicio de sesión' }))
    await waitFor(() => expect(bridge.signInRelayCancels).toEqual([{ engine: 'srv', name: 'notion' }]))
  } finally {
    setContextEngine('local')
  }
})

const SCOPED = { ...ALL, mcp_server_scope_v1: true }
const up = { tools: 2, resources: false, attempts: 1 }
const shared: McpServer = { name: 'docs', transport: 'http', command: '', url: 'https://docs.example/mcp', scope: 'global', enabled: true, connected: true, updated_at: null, status: 'connected', connection: up }
const own: McpServer = { ...shared, scope: 'project', project_root: 'C:/repo' }
const rows = () => [...document.querySelectorAll('[data-connector="docs"]')] as HTMLElement[]
const projectRow = () => rows().find((row) => within(row).queryByText('Este proyecto'))!
const more = (row: HTMLElement) => userEvent.click(within(row).getByRole('button', { name: /Más acciones/ }))

it('two connectors of one name never act on each other: a change says which one', async () => {
  vi.spyOn(engineApi, 'mcpList').mockResolvedValue({ servers: [shared, own] })
  const toggled = vi.spyOn(engineApi, 'mcpSetEnabled').mockResolvedValue({ server: own })
  const removed = vi.spyOn(engineApi, 'mcpRemove').mockResolvedValue({ removed: { name: 'docs' } })
  mount(SCOPED)
  await waitFor(() => expect(rows()).toHaveLength(2))
  // By name alone the other one answers, so this row does not offer it.
  expect(projectRow().textContent).toContain('Hay otro con este nombre')
  await more(projectRow())
  expect(screen.queryByRole('menuitem', { name: 'Probar' })).toBeNull()
  expect(screen.queryByRole('menuitem', { name: 'Reconectar' })).toBeNull()
  await userEvent.click(screen.getByRole('menuitem', { name: 'Desactivar' }))
  expect(toggled).toHaveBeenCalledWith('docs', false, { scope: 'project', path: 'C:/repo' }, 'local')
  await more(projectRow())
  await userEvent.click(screen.getByRole('menuitem', { name: /Eliminar|Quitar/ }))
  await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Eliminar|Quitar/ }))
  expect(removed).toHaveBeenCalledWith('docs', { scope: 'project', path: 'C:/repo' }, 'local')
})

it('an older Rinari is told nothing about where a connector is saved', async () => {
  vi.spyOn(engineApi, 'mcpList').mockResolvedValue({ servers: [own] })
  const toggled = vi.spyOn(engineApi, 'mcpSetEnabled').mockResolvedValue({ server: own })
  mount()
  await waitFor(() => expect(rows()).toHaveLength(1))
  await more(rows()[0])
  await userEvent.click(screen.getByRole('menuitem', { name: 'Desactivar' }))
  expect(toggled).toHaveBeenCalledWith('docs', false, undefined, 'local')
})

it('a connector saved without its folder says that no chat uses it, and only removing it is offered', async () => {
  const lost: McpServer = { ...own, project_root: null, connected: false, status: 'error', connection: { code: 'MCP_PROJECT_UNKNOWN', hint: 'project_unknown', message: 'server docs was saved without its folder', tools: 0, resources: false, attempts: 0 } }
  vi.spyOn(engineApi, 'mcpList').mockResolvedValue({ servers: [lost] })
  mount(SCOPED)
  await waitFor(() => expect(rows()).toHaveLength(1))
  expect(rows()[0].textContent).toContain('Se guardó sin su proyecto, así que ningún chat lo usa.')
  expect(within(rows()[0]).queryByRole('button', { name: 'Reconectar' })).toBeNull()
  expect(rows()[0].querySelector('[data-action="remove"]')).toBeTruthy()
})

it('one that stopped retrying says so, and its list of tools says what it is missing', async () => {
  const gaveUp: McpServer = { ...shared, connected: false, status: 'error', connection: { code: 'MCP_SPAWN_FAILED', tools: 0, resources: false, attempts: 9, retries_stopped: true } }
  vi.spyOn(engineApi, 'mcpList').mockResolvedValue({ servers: [gaveUp] })
  vi.spyOn(engineApi, 'mcpToolsList').mockResolvedValue({ server: { ...tools, name: 'docs', scope: 'global', catalog: {
    read_at: '2026-01-01T00:00:00Z', received: 4, registered: 1, partial: 'page_limit', refresh_error: { code: 'MCP_TIMEOUT', message: 'timed out' },
    left_out: [{ reason: 'no_name', count: 1, names: [] }, { reason: 'repeated_name', count: 2, names: ['find'] }],
  } } })
  mount(SCOPED)
  await waitFor(() => expect(rows()).toHaveLength(1))
  expect(rows()[0].textContent).toContain('Rinari dejó de intentarlo.')
  expect(within(rows()[0]).getByRole('button', { name: 'Reconectar' })).toBeTruthy()
  await userEvent.click(within(rows()[0]).getByRole('button', { name: 'Detalles' }))
  const notes = await screen.findByTestId('connector-catalog')
  expect(notes.textContent).toContain('La última lectura de herramientas falló')
  expect(notes.textContent).toContain('Lista incompleta')
  expect(notes.textContent).toContain('1 herramienta quedó fuera porque no tiene nombre.')
  expect(notes.textContent).toContain('2 herramientas quedaron fuera por tener nombres repetidos (find).')
})

it('the Settings environment is where the catalog adds and where the sign-in is asked', async () => {
  const { useEnvironments } = await import('../../stores/environments')
  useEnvironments.setState({ settingsEngine: 'srv' })
  const add = vi.spyOn(engineApi, 'mcpCatalogAdd').mockResolvedValue({ server: { ...notion, name: 'notion-2' }, entry_id: 'notion', next: 'sign_in' })
  vi.spyOn(engineApi, 'mcpAuthStart').mockReturnValue(new Promise(() => {}))
  try {
    mount()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Agregar conector' }))
    const catalog = await screen.findByTestId('connector-catalog')
    await user.click(await within(catalog).findByRole('button', { name: /Notion/ }))
    await user.click(within(catalog).getByRole('button', { name: 'Agregar e iniciar sesión' }))
    expect(add).toHaveBeenCalledWith({ id: 'notion' }, 'srv')
    await waitFor(() => expect(useSignIn.getState().engine).toBe('srv'))
  } finally {
    useEnvironments.setState({ settingsEngine: null })
  }
})
