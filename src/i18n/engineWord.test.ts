// The program that does the work is «el motor» in Spanish and "the engine" in
// English, never «Engine» as if it were a brand. The host's texts have the
// same guard in electron/main/native/hostText.test.ts.
import { expect, it } from 'vitest'
import { en } from './en'
import { es } from './es'

const saying = (texts: Record<string, string>, word: RegExp) => Object.entries(texts)
  .filter(([, text]) => word.test(text.replace(/\{\w+/g, '{')))
  .map(([key, text]) => `${key}: ${text}`)

it('no text says «Engine» in Spanish, nor with a capital inside a sentence in English', () => {
  expect(saying(es, /\bengine\b/i)).toEqual([])
  expect(saying(en, /\S\s*\bEngine\b/)).toEqual([])
})
