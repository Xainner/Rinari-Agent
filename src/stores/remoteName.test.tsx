// @vitest-environment jsdom
// M-9: un servidor emparejado antes del #144 se guardó con su dirección como
// nombre; en Ajustes se nombra como el entorno dice de sí mismo.
import { renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useEnvironments, useRemoteName } from './environments'

it('an old pairing named by its address shows the environment name', () => {
  useEnvironments.setState({
    environments: [
      { engine: 'local', kind: 'local', name: null, pairingName: null, machineName: 'PC', state: 'ready', environmentId: 'a', server: undefined, capabilities: {} },
      { engine: 'remote-1', kind: 'remote', name: 'saturno', pairingName: '192.168.0.26:18751', machineName: 'saturno', state: 'ready', environmentId: 'b', server: 'https://192.168.0.26:18751', capabilities: {} },
    ],
  } as never)
  const { result } = renderHook(() => useRemoteName())
  expect(result.current('remote-1', '192.168.0.26:18751')).toBe('saturno')
  expect(result.current('remote-2', 'casa')).toBe('casa')
})
