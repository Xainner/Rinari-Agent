import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { translate, type I18nKey } from '../../i18n'
import type { Language } from '../../types'
import { LOCAL_ENGINE } from '../../platform/environments'
import { engineApi, onEngineEvent } from '../../services/engine'
import { useNotificationCenter, type NotificationTarget } from '../../stores/notificationCenter'
import { chainStopText } from './chainStop'

/**
 * D-2: una cadena de la oficina que el Engine paró se dice, con el porqué, y
 * la campana la conserva en el perfil de su equipo. «Ver» abre esa oficina en
 * el entorno que lo dijo, que puede no ser el que está en uso.
 */
export function useChainStopNotices(lang: Language, onOpen: (target: NotificationTarget) => void): void {
  const latest = useRef({ lang, onOpen })
  latest.current = { lang, onOpen }
  useEffect(() => {
    let stop: (() => void) | undefined
    let disposed = false
    void onEngineEvent(async (event) => {
      if (event.event !== 'agency.chain.stopped') return
      const payload = event.payload as { reason?: string; detail?: string; team_id?: string; chain_id?: string } | undefined
      const engine = event.engine ?? LOCAL_ENGINE
      const teamId = typeof payload?.team_id === 'string' ? payload.team_id : null
      const team = teamId ? await engineApi.agencyTeam(teamId, engine).then((result) => result.team).catch(() => null) : null
      if (disposed) return
      const say = (key: I18nKey, params?: Record<string, string | number>) => translate(latest.current.lang, key, params)
      const why = chainStopText(payload, say)
      const title = team ? say('agency.chain.stoppedIn', { team: team.name }) : say('agency.chain.stopped')
      const target: NotificationTarget | undefined = teamId ? { kind: 'agency-office', teamId, engine } : undefined
      toast.warning(title, {
        description: why,
        duration: 15_000,
        action: target ? { label: say('agency.chain.see'), onClick: () => latest.current.onOpen(target) } : undefined,
      })
      // The bell keeps it (the toast goes away): in the profile of that team.
      useNotificationCenter.getState().push({
        id: payload?.chain_id ? `chain:${payload.chain_id}` : undefined,
        module: 'agency',
        title,
        body: why,
        tone: 'warning',
        target,
        profileId: team?.rinari_profile_id ?? null,
      })
    }).then((unlisten) => {
      if (disposed) unlisten()
      else stop = unlisten
    })
    return () => {
      disposed = true
      stop?.()
    }
  }, [])
}
