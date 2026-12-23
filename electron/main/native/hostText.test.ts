import { expect, it } from 'vitest'
import { hostText } from './hostText'

const saying = (language: 'es' | 'en', word: RegExp) => Object.values(hostText(language)).filter((text) => typeof text === 'string' && word.test(text))

it('no menu, notice or dialog of the system says «engine» nor «motor», as in the rest of the app', () => {
  expect(saying('es', /\b(engine|motor)\b/i)).toEqual([])
  expect(saying('en', /\bengine\b/i)).toEqual([])
  expect(hostText('es').updateDetail).toBe('Rinari se cerrará y volverá a abrirse con la versión descargada. Los turnos y procesos activos se interrumpen.')
})
