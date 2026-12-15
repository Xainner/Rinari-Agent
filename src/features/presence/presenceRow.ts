import { createContext } from 'react'

/**
 * Dónde está una fila en la escena de Presencia: `now` es el intercambio de
 * ahora (bajo su orbe, lo que dice ella en grande) y `past` lo anterior, que
 * se aleja. Fuera de Presencia no hay escena (`null`).
 */
export type PresenceRowPlace = 'now' | 'past' | null

export const PresenceRowContext = createContext<PresenceRowPlace>(null)
