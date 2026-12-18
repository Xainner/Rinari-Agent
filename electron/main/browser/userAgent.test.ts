import { describe, expect, it } from 'vitest'

import { plainChromeUserAgent } from './userAgent'

const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.7977.78 Safari/537.36'

describe('plainChromeUserAgent', () => {
  it("drops the app's name and Electron's version, keeping platform and Chrome", () => {
    const electron =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) RinariAgent/0.4.5 Chrome/152.0.7977.78 Electron/44.4.1 Safari/537.36'
    expect(plainChromeUserAgent(electron)).toBe(CHROME)
  })

  it('works for any app name and platform', () => {
    const mac =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) RinariAgentNightly/0.4.6 Chrome/152.0.7977.78 Electron/44.4.1 Safari/537.36'
    expect(plainChromeUserAgent(mac)).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.7977.78 Safari/537.36',
    )
  })

  it('leaves a plain Chrome agent as it is', () => {
    expect(plainChromeUserAgent(CHROME)).toBe(CHROME)
    expect(plainChromeUserAgent(plainChromeUserAgent(CHROME))).toBe(CHROME)
  })

  it('touches nothing else when there is no Chrome token', () => {
    expect(plainChromeUserAgent('Something/1.0 (KHTML, like Gecko) Other/2')).toBe(
      'Something/1.0 (KHTML, like Gecko) Other/2',
    )
  })
})
