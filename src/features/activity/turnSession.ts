import { createContext, useContext } from 'react'
import { contextEngine, engineOfSession } from '../../platform/environments'

/** The conversation a rendered turn belongs to (for actions inside its messages). */
export const TurnSessionContext = createContext<string | null>(null)

/**
 * The environment of that conversation. A pane of Boards or the side panel can
 * show one that lives elsewhere than the chat in use: what a card reads, does
 * and opens by name belongs to its own conversation.
 */
export function useTurnEngine(): string {
  return engineOfSession(useContext(TurnSessionContext)) ?? contextEngine()
}
