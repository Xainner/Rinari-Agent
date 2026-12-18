import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/**
 * Elige una opción de un `<Select>` canónico (`src/components/ui/select.tsx`):
 * abre su lista desde el disparador y pulsa la opción por su nombre, como lo
 * haría el dueño. Es lo que antes hacía `userEvent.selectOptions` con el
 * `<select>` nativo.
 */
export async function chooseOption(trigger: HTMLElement, name: string | RegExp) {
  await userEvent.click(trigger)
  await userEvent.click(await screen.findByRole('menuitem', { name }))
}

/** Los nombres de las opciones de un `<Select>`, con la lista abierta un momento. */
export async function optionNames(trigger: HTMLElement): Promise<string[]> {
  await userEvent.click(trigger)
  const names = (await screen.findAllByRole('menuitem')).map((item) => item.textContent ?? '')
  await userEvent.keyboard('{Escape}')
  return names
}
