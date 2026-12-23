/**
 * Nombre visible de un modelo.
 *
 * Algunos proveedores publican el nombre real del modelo (Claude Subscription
 * lo toma del selector de la propia cuenta: «Opus 5.5»). Se muestra cuando el
 * alias es el que Rinari puso solo —igual al id del proveedor—; si el usuario
 * eligió un alias propio, ese manda, porque es el nombre con el que lo busca.
 */
export function modelDisplayName(model: {
  alias?: string | null
  provider_model_id?: string | null
  capabilities?: Record<string, unknown> | null
}): string {
  const label = typeof model.capabilities?.label === 'string' ? model.capabilities.label.trim() : ''
  const alias = model.alias ?? ''
  const automaticAlias = !alias || alias === model.provider_model_id
  if (label && automaticAlias) return label
  return alias || model.provider_model_id || ''
}

/**
 * Identidad técnica para el subtítulo: el modelo concreto al que resuelve un
 * alias cuando el proveedor la informa (`opus` → `claude-opus-5-5`), si no el
 * id con el que se llama.
 */
export function modelTechnicalId(model: {
  provider_model_id?: string | null
  capabilities?: Record<string, unknown> | null
}): string {
  const resolved = model.capabilities?.resolved_model
  return typeof resolved === 'string' && resolved ? resolved : (model.provider_model_id ?? '')
}

/**
 * Visible name of a provider, by the rule of a model's: the real name of its
 * product («OpenCode Go») when the alias is the one Rinari proposed, and the
 * alias when the user chose another, because it is the name they look for.
 * Another account that keeps the product in its alias, as the ones that come
 * from another environment do (`openai-work`), says its product and which one
 * it is: «OpenAI · work». An endpoint of one's own has no name but its alias.
 */
export function providerDisplayName(provider: {
  alias: string
  product_id?: string | null
  product_name?: string | null
}): string {
  const { alias, product_id: product, product_name: name } = provider
  if (!name || !product || product === 'custom') return alias
  if (alias === product) return name
  const which = alias.startsWith(`${product}-`) ? alias.slice(product.length + 1) : ''
  return which ? `${name} · ${which}` : alias
}

/**
 * Modelos que no conversan: los catálogos de los proveedores (OpenAI, Ollama…)
 * traen también embeddings, voz a texto, texto a voz, imagen, moderación y
 * tiempo real. Sirven para otras cosas, no para un chat: los selectores de
 * modelo no los ofrecen (siguen guardados y se pueden usar por su id).
 */
const NOT_A_CHAT = /(^|[-_.:/])(embed|embedding|embeddings|rerank|whisper|transcribe|tts|moderation|dall-e|gpt-image|sora|realtime|gpt-live)([-_.:/]|\d|$)|^(text-embedding|davinci-\d|babbage-\d)/

export function isChatModel(model: { provider_model_id?: string | null; alias?: string | null }): boolean {
  const id = (model.provider_model_id || model.alias || '').toLowerCase()
  return !NOT_A_CHAT.test(id)
}
