import { expect, it } from 'vitest'
import { formatTokenAmount, parseTokenAmount } from './tokenAmount'

it('reads amounts the way people write them and writes them back short', () => {
  expect(parseTokenAmount('500k')).toBe(500_000)
  expect(parseTokenAmount('1.2M')).toBe(1_200_000)
  expect(parseTokenAmount('1,5m')).toBe(1_500_000)
  expect(parseTokenAmount('500 000')).toBe(500_000)
  expect(parseTokenAmount('off')).toBeNull()
  expect(parseTokenAmount('')).toBeNull()
  expect(parseTokenAmount('2k')).toBeUndefined()
  expect(parseTokenAmount('mucho')).toBeUndefined()
  expect(formatTokenAmount(500_000)).toBe('500k')
  expect(formatTokenAmount(1_200_000)).toBe('1.2M')
  expect(parseTokenAmount(formatTokenAmount(1_250_000))).toBe(1_250_000)
})
