/**
 * Lo que una skill dice necesitar de la máquina (plan «Entornos», E7a, R3,
 * R23). Cada Engine lo comprueba de verdad al listarla: su sistema y los
 * programas de su `PATH`. Si aquí no corre, se dice qué falta y en qué otro
 * entorno conectado sí: allí se le puede pedir el paso con un encargo.
 */

import type { I18nKey } from '../../i18n'
import { platform } from '../../platform'
import type { SkillEntry, SkillMissing } from '../../services/engine'
import { environmentLabel, useEnvironments } from '../../stores/environments'

export const REQUIREMENTS_CAPABILITY = 'skill_requirements_v1'

const OS_NAMES: Record<string, string> = { windows: 'Windows', macos: 'macOS', linux: 'Linux' }

export function osName(os: string): string {
  return OS_NAMES[os] ?? os
}

type Translate = (key: I18nKey, vars?: Record<string, string | number>) => string

/** «ffmpeg, git · solo en Windows»: lo que falta aquí, sin repetir. */
export function missingText(missing: SkillMissing[] | undefined, t: Translate): string {
  const programs = (missing ?? []).filter((item) => item.kind === 'bin').map((item) => item.name)
  const systems = (missing ?? []).filter((item) => item.kind === 'os').flatMap((item) => item.needs.map(osName))
  return [
    programs.length ? programs.join(', ') : null,
    systems.length ? t('skills.onlyOs', { os: systems.join(' / ') }) : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Para cada skill que aquí no corre, los entornos conectados donde sí: se
 * pregunta a cada uno que sabe comprobarlo. Un entorno que no responde no
 * cuenta.
 */
export async function availableElsewhere(names: string[], here: string, thisComputer: string): Promise<Record<string, string[]>> {
  if (names.length === 0) return {}
  const wanted = new Set(names)
  const others = useEnvironments
    .getState()
    .environments.filter((item) => item.engine !== here && item.state === 'ready' && item.capabilities[REQUIREMENTS_CAPABILITY] === true)
  const found: Record<string, string[]> = {}
  await Promise.all(
    others.map(async (environment) => {
      try {
        const { skills } = await platform().command<{ skills: SkillEntry[] }>('skill_list', {}, { engine: environment.engine })
        for (const skill of skills) {
          if (!wanted.has(skill.name) || skill.available !== true || !skill.enabled) continue
          ;(found[skill.name] ??= []).push(environmentLabel(environment, thisComputer))
        }
      } catch {
        // Sin respuesta de ese entorno: no se ofrece.
      }
    }),
  )
  return found
}
