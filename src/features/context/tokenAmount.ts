/** Below this a compaction would leave almost nothing to work with (the Engine refuses it). */
export const MIN_COMPACT_AT_TOKENS = 10_000

/**
 * An amount of tokens the way people write it: `500k`, `1.2M`, `500000` or
 * `500 000`. `off`, `0` or nothing → `null` (no amount); unreadable or too
 * small → `undefined`.
 */
export function parseTokenAmount(text: string): number | null | undefined {
  const raw = text.trim().toLowerCase().replace(/[\s_]/g, '').replace(',', '.')
  if (['', '0', 'off', 'no', 'none', 'reset', 'quitar', 'nada'].includes(raw)) return null
  const match = /^(\d+(?:\.\d+)?)([km])?$/.exec(raw)
  if (!match) return undefined
  const scale = match[2] === 'k' ? 1_000 : match[2] === 'm' ? 1_000_000 : 1
  const amount = Math.round(Number(match[1]) * scale)
  return amount >= MIN_COMPACT_AT_TOKENS ? amount : undefined
}

/** `500000` → `500k`, `1200000` → `1.2M`: short, and parseable back. */
export function formatTokenAmount(value: number): string {
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(2))}M`
  if (value >= 1_000) return `${Number((value / 1_000).toFixed(1))}k`
  return String(value)
}
