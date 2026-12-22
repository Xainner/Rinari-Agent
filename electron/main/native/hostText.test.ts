import { expect, it } from 'vitest'
import { hostText } from './hostText'

const saying = (language: 'es' | 'en', word: RegExp) => Object.values(hostText(language)).filter((text) => typeof text === 'string' && word.test(text))

it('the update dialog and the menu say «motor», and "engine" in English, as the rest of the app', () => {
  expect(saying('es', /\bengine\b/i)).toEqual([])
  expect(saying('en', /\S\s*\bEngine\b/)).toEqual([])
  expect(hostText('es').updateDetail).toBe('Rinari cerrará el motor y reiniciará con la versión descargada. Los turnos y procesos activos se interrumpen.')
})
