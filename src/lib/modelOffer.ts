import type { ModelSummary } from '../services/engine'
import { isChatModel } from './modelDisplay'

/**
 * Which models a list offers (`model_catalog_v1`). Rinari says whether one can
 * be chosen and what it serves for; the guess by name is kept only where it says
 * that it does not know.
 */
export type ModelUse = 'chat' | 'subagent' | 'fallback' | 'auxiliary' | 'vision' | 'image'

/** It left its provider's list and nothing says it still answers. */
export function isUnlisted(model: ModelSummary): boolean {
  return model.selectable === false && model.selection?.reason === 'unlisted'
}

/** `older`: what the list did with an older Rinari, which says nothing of this. */
export function offersModel(model: ModelSummary, use: ModelUse, older = true): boolean {
  if (model.selectable === false) return false
  if (!model.selection) return older
  const said = model.selection.uses?.[use]
  if (typeof said === 'boolean') return said
  if (use === 'vision') return model.capabilities?.vision !== false
  return use === 'image' || isChatModel(model)
}
