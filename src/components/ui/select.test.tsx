// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n'
import { languageName } from '../../lib/languageNames'
import { Select, SELECT_SEARCH_FROM, type SelectOption } from './select'

afterEach(cleanup)

const MODELS: SelectOption[] = [
  { value: '', label: 'El de la conversación' },
  ...['deepseek-v4-pro', 'deepseek-v4.1-flash', 'gemini-4-argon', 'glm-5.3', 'glm-5.4', 'gpt-6-luna', 'grok-4.7', 'hy4', 'hy4-flash', 'qwen-3.5', 'Señal'].map((alias) => ({ value: `mdl_${alias}`, label: `${alias} · opencode-go` })),
]

function Harness({ options, initial = '', onChange }: { options: readonly SelectOption[]; initial?: string; onChange?: (value: string) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <I18nProvider lang="es">
      <label htmlFor="pick">Modelo</label>
      <Select id="pick" value={value} options={options} onChange={(next) => { setValue(next); onChange?.(next) }} />
    </I18nProvider>
  )
}

it('no native <select> in the app: its open list is the system menu, white on the dark theme', () => {
  const sources = import.meta.glob('/src/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  const offenders = Object.entries(sources)
    .filter(([path, source]) => !path.endsWith('.test.tsx') && /<select[\s>]/.test(source))
    .map(([path]) => path)
  expect(offenders).toEqual([])
})

it('a long list filters as you type, ignoring accents, and Enter picks the first match', async () => {
  const onChange = vi.fn()
  render(<Harness options={MODELS} onChange={onChange} />)
  const trigger = screen.getByLabelText('Modelo')
  expect(MODELS.length).toBeGreaterThanOrEqual(SELECT_SEARCH_FROM)
  await userEvent.click(trigger)
  const search = await screen.findByRole('searchbox', { name: 'Buscar…' })
  await waitFor(() => expect(document.activeElement).toBe(search))
  await userEvent.keyboard('senal')
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Señal · opencode-go'])
  await userEvent.clear(search)
  await userEvent.keyboard('glm')
  expect(screen.getAllByRole('menuitem')).toHaveLength(2)
  await userEvent.keyboard('{Enter}')
  expect(onChange).toHaveBeenCalledWith('mdl_glm-5.3')
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  expect(trigger.textContent).toBe('glm-5.3 · opencode-go')
})

it('with no match it says so, and the arrows go from the field to the list and back', async () => {
  render(<Harness options={MODELS} />)
  await userEvent.click(screen.getByLabelText('Modelo'))
  const search = await screen.findByRole('searchbox')
  await userEvent.keyboard('zzz')
  expect(screen.getByRole('status').textContent).toBe('Sin coincidencias')
  await userEvent.clear(search)
  await userEvent.keyboard('{ArrowDown}')
  expect(document.activeElement?.textContent).toBe('El de la conversación')
  await userEvent.keyboard('{ArrowUp}')
  expect(document.activeElement).toBe(search)
  // Typing with the focus on the list keeps filtering in the field.
  await userEvent.keyboard('{ArrowDown}')
  await userEvent.keyboard('qw')
  expect(document.activeElement).toBe(search)
  expect((search as HTMLInputElement).value).toBe('qw')
})

it('a short list has no field: the focus lands on the chosen option and the keyboard picks another', async () => {
  const onChange = vi.fn()
  const options = [{ value: 'es', label: 'Español' }, { value: 'en', label: 'English' }, { value: 'pt', label: 'Português' }]
  render(<Harness options={options} initial="en" onChange={onChange} />)
  const trigger = screen.getByLabelText('Modelo')
  // The value is said along with the name.
  expect(document.getElementById(trigger.getAttribute('aria-describedby')!)?.textContent).toBe('English')
  trigger.focus()
  await userEvent.keyboard('{Enter}')
  expect(screen.queryByRole('searchbox')).toBeNull()
  await waitFor(() => expect(document.activeElement?.textContent).toBe('English'))
  await userEvent.keyboard('{ArrowDown}')
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Português'))
  await userEvent.keyboard('{Enter}')
  expect(onChange).toHaveBeenCalledWith('pt')
  // Esc closes without changing anything and gives the focus back.
  await userEvent.keyboard('{Enter}')
  await screen.findByRole('menu')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  expect(onChange).toHaveBeenCalledTimes(1)
  expect(document.activeElement).toBe(trigger)
})

it('groups go under their heading, and a disabled option cannot be chosen', async () => {
  const onChange = vi.fn()
  const options: SelectOption[] = [
    { value: '', label: 'Ninguno' },
    { value: 'a', label: 'Uno', group: 'Proveedor A' },
    { value: 'b', label: 'Dos', group: 'Proveedor A', disabled: true },
    { value: 'c', label: 'Tres', group: 'Proveedor B' },
  ]
  render(<Harness options={options} onChange={onChange} />)
  await userEvent.click(screen.getByLabelText('Modelo'))
  const groupA = await screen.findByRole('group', { name: 'Proveedor A' })
  expect(groupA.querySelectorAll('[role="menuitem"]')).toHaveLength(2)
  expect(screen.getByRole('group', { name: 'Proveedor B' })).toBeTruthy()
  const disabled = screen.getByRole('menuitem', { name: 'Dos' })
  expect(disabled.getAttribute('aria-disabled')).toBe('true')
  await userEvent.click(disabled)
  expect(onChange).not.toHaveBeenCalled()
})

it('language codes read as names in the app language', () => {
  expect(languageName('pt', 'es')).toBe('Portugués')
  expect(languageName('en', 'es')).toBe('Inglés')
  expect(languageName('de', 'en')).toBe('German')
  expect(languageName('not a code', 'es')).toBe('not a code')
})
