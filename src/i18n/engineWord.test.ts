// Nobody reads «Engine» nor «motor» on screen (AGENTS.md): it is Rinari, «esta
// versión de Rinari» or, where the program itself is what matters, its «núcleo»
// ("core"). A search engine is another thing. The host's texts have the same
// guard in electron/main/native/hostText.test.ts.
import { expect, it } from 'vitest'
import { en } from './en'
import { es } from './es'

const saying = (texts: Record<string, string>, word: RegExp) => Object.entries(texts)
  .filter(([, text]) => word.test(text.replace(/\{\w+/g, '{')))
  .map(([key, text]) => `${key}: ${text}`)

it('no text says «engine» nor «motor», in Spanish or in English', () => {
  expect(saying(es, /\b(engines?|motor(es)?)\b/i)).toEqual([])
  expect(saying(en, /(?<!search )\bengines?\b/i)).toEqual([])
})
