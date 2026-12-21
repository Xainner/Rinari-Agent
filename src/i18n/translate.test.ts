import { expect, it } from 'vitest'
import { translate } from '.'

it('puts a value in as it comes, also with $$, $& or $1 in it', () => {
  expect(translate('es', 'notify.private.done', { name: 'Pagar $$ 50' })).toBe('«Pagar $$ 50» terminó.')
  expect(translate('es', 'notify.private.done', { name: 'a $& b $1 c $` d' })).toBe('«a $& b $1 c $` d» terminó.')
  expect(translate('en', 'notify.private.done', { name: 'US$ 50' })).toContain('US$ 50')
})
