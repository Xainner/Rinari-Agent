// K1: borrar un proveedor de tu biblioteca lo borra en los otros entornos;
// el diálogo lo dice antes de confirmar.
import { expect, it } from 'vitest'
import type { EnvironmentLibrary } from '../library/library'
import { deleteReach } from './useDeleteReach'

const item = (label: string) => ({ kind: 'provider', key: `id:${label}`, label, pending: [] })

function library(engine: string, label: string, items: string[], hubs: string[] = []): EnvironmentLibrary {
  return {
    engine,
    label,
    view: {
      items: items.map(item),
      hubs: hubs.map((name) => ({ id: name, name, synced_at: null, pending: 0 })),
    },
  } as unknown as EnvironmentLibrary
}

it('names the environments the deletion reaches', () => {
  const libraries = [
    library('local', 'Este equipo', ['opencode-go', 'qwen-local'], ['saturno']),
    library('saturno', 'saturno', ['opencode-go']),
  ]
  expect(deleteReach(libraries, 'local', 'opencode-go')).toEqual(['saturno'])
  // From the server (the hub): the PC that has it too.
  expect(deleteReach(libraries, 'saturno', 'opencode-go')).toEqual(['Este equipo'])
  // Not in the library (a local endpoint never travels): nothing to say.
  expect(deleteReach([library('local', 'Este equipo', [], ['saturno'])], 'local', 'qwen-local')).toEqual([])
})
