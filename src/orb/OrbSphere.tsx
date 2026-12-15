import type { OrbState } from '../../electron/shared/orb'

/**
 * La esfera de los bocetos aprobados (idea-orbe.md §3). Cada estado lleva,
 * además del color, una señal que se lee sin él: chispas, arco, «!», «×»,
 * barras de pausa o un punto. El estado lo dice en palabras quien la usa.
 */
export function OrbSphere({ state, size }: { state: OrbState; size?: 'md' | 'xs' | 'sm' | 'lg' }) {
  return (
    <div className={size && size !== 'md' ? `orb ${size}` : 'orb'} data-state={state} aria-hidden="true">
      <div className="orb-halo" />
      <div className="orb-edge" />
      <div className="orb-core">
        <div className="orb-neb" />
        <div className="orb-spec" />
      </div>
      <div className="orb-ring" />
      <div className="orb-sats">
        <i />
        <i />
      </div>
      <div className="orb-ping" />
      <div className="orb-waves">
        <i />
        <i />
      </div>
      <div className="orb-in">
        <i />
        <i />
        <i />
      </div>
      <div className="orb-glyph" />
      <div className="orb-badge" />
    </div>
  )
}
