import { describe, expect, it } from 'vitest'
import { describeDeletedFiles } from './deletedFiles'

const place = (path: string, in_use = false) => ({ path, in_use })

describe('describeDeletedFiles', () => {
  it('says nothing when nothing stays behind', () => {
    expect(describeDeletedFiles('es', { removed: 4, pending: 0, kept: [] })).toBeUndefined()
    expect(describeDeletedFiles('es', undefined, true)).toBeUndefined()
  })

  it('counts what was removed only when the files were asked to go', () => {
    expect(describeDeletedFiles('es', { removed: 1, pending: 0, kept: [] }, true)).toBe('Se eliminó 1 archivo del disco.')
    expect(describeDeletedFiles('es', { removed: 3, pending: 2, kept: [] }, true))
      .toBe('Se eliminaron 3 archivos del disco. Faltan por borrar 2 archivos; se hará después.')
  })

  it('names three places where files stay, and counts the rest', () => {
    const kept = [place('/a'), place('/b', true), place('/c'), place('/d')]
    expect(describeDeletedFiles('es', { removed: 0, pending: 0, kept }))
      .toBe('Se conservan archivos en /a, /b (en uso), /c y en 1 lugar más.')
    expect(describeDeletedFiles('en', { removed: 0, pending: 0, kept: [place('/a')] })).toBe('Files are kept in /a.')
  })
})

it('someone who kept their files is not told of Rinari\u2019s own that are still to go', () => {
  expect(describeDeletedFiles('es', { removed: 0, pending: 1, kept: [] })).toBeUndefined()
})
