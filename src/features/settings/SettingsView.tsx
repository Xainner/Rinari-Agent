import { useLayoutEffect } from 'react'
import VisionSettings from '../../components/settings/VisionSettings'
import ContextSettings from '../../components/settings/ContextSettings'
import { useI18n } from '../../i18n'
import { useUIStore } from '../../stores/ui'
import type { ModelSummary, ProviderSummary } from '../../services/engine'
import SettingsShell from '../../components/settings/SettingsShell'
import GeneralSettings from '../../components/settings/GeneralSettings'
import AppearanceSettings from '../../components/settings/AppearanceSettings'
import AboutSettings from '../../components/settings/AboutSettings'
import SoonSettings from '../../components/settings/SoonSettings'
import ProvidersView, { type CatalogLists } from '../providers/ProvidersView'
import ModelsView from '../providers/ModelsView'
import AgentsView from '../agents/AgentsView'
import SoulsView from '../souls/SoulsView'
import PresenceSettings from '../presence/PresenceSettings'
import ConnectorsView from '../connectors/ConnectorsView'
import SkillsView from '../skills/SkillsView'
import PluginsView from '../ecosystem/PluginsView'
import ToolsView from '../ecosystem/ToolsView'
import TerminalView from '../ecosystem/TerminalView'
import ProfilesView from '../ecosystem/ProfilesView'
import AdvancedSettings from '../../components/settings/AdvancedSettings'
import ShortcutsSettings from '../../components/settings/ShortcutsSettings'
import MemorySettings from '../memory/MemorySettings'
import DictationSettings from '../dictation/DictationSettings'
import ConversationSettings from '../conversation/ConversationSettings'
import NotificationSettings from '../../components/settings/NotificationSettings'
import BrowserSettings from '../../components/settings/BrowserSettings'
import ServerSettings from '../remote/ServerSettings'
import LibrarySettings from '../library/LibrarySettings'
import { ZoneBoundary } from '../../components/ZoneBoundary'
import { LOCAL_ENGINE, contextEngine } from '../../platform/environments'
import { useEnvironments, useShownEngine } from '../../stores/environments'
import { ENVIRONMENT_SECTIONS, SettingsEnvironmentPicker } from '../environments/SettingsEnvironmentPicker'

const NO_PROVIDERS: ProviderSummary[] = []
const NO_MODELS: ModelSummary[] = []

/** Vista de ajustes: shell + sección activa. Terminal llega en Fase 10. */
export default function SettingsView({
  appVersion,
  providers: listedProviders,
  models: listedModels,
  catalogEngine,
  activeSessionId,
  engineCapabilities: capabilitiesHere,
  onCatalogChanged,
  onOpenSession,
}: {
  appVersion: string
  providers: ProviderSummary[]
  models: ModelSummary[]
  /** El entorno del que son esas listas; `null` si no se pudieron leer. */
  catalogEngine?: string | null
  activeSessionId: string | null
  engineCapabilities?: Record<string, boolean>
  onCatalogChanged: () => void
  /** Abre una conversación (el origen de un recuerdo, #75). */
  onOpenSession?: (id: string) => void
}) {
  const { lang } = useI18n()
  const section = useUIStore((s) => s.settingsSection)
  const goBackToWork = useUIStore((s) => s.goBackToWork)
  const setLang = useUIStore((s) => s.setLang)
  const setSection = useUIStore((s) => s.setSettingsSection)
  const shown = useShownEngine()
  // Un servidor puede tener otra versión: se ofrece lo que tiene el entorno que se edita.
  const capabilitiesThere = useEnvironments((s) => s.environments.find((item) => item.engine === shown)?.capabilities)
  const engineCapabilities = shown === LOCAL_ENGINE ? capabilitiesHere : capabilitiesThere ?? capabilitiesHere
  const perEnvironment = ENVIRONMENT_SECTIONS.has(section)
  // Al cambiar de entorno su lista tarda un momento, o no llega: no se enseña
  // la del anterior como si fuera suya (aquí se edita por su nombre).
  const lists: CatalogLists = catalogEngine === undefined || catalogEngine === shown ? 'known' : catalogEngine === null ? 'unknown' : 'loading'
  const providers = lists === 'known' ? listedProviders : NO_PROVIDERS
  const models = lists === 'known' ? listedModels : NO_MODELS

  // Plan «Entornos» (E2): lo del Engine se edita en un entorno a la vez. Se
  // abre en el que pida quien trae hasta aquí (un aviso, una tarjeta) o, si no,
  // en el de la conversación de la que se viene.
  useLayoutEffect(() => {
    const { settingsEngine, setSettingsEngine } = useEnvironments.getState()
    if (settingsEngine === null) setSettingsEngine(contextEngine())
  }, [])

  return (
    <SettingsShell onBack={goBackToWork}>
      {perEnvironment && <SettingsEnvironmentPicker />}
      {/* Otro entorno vuelve a montar la sección: lee lo de ese entorno. */}
      <ZoneBoundary zone="settings" key={perEnvironment ? `${section}:${shown}` : section}>
      {section === 'general' && (
        <GeneralSettings language={lang} onLanguageChange={(next) => setLang(next)} />
      )}
      {section === 'shortcuts' && <ShortcutsSettings />}
      {section === 'appearance' && <AppearanceSettings />}
      {section === 'providers' && (
        <ProvidersView providers={providers} lists={lists} onChanged={onCatalogChanged} engineCapabilities={engineCapabilities} />
      )}
      {section === 'vision' && <VisionSettings models={models} providers={providers} imageCreation={engineCapabilities?.image_creation_v1 === true} />}
      {section === 'context' && <ContextSettings models={models} providers={providers} />}
      {section === 'memory' && <MemorySettings onOpenSession={onOpenSession} />}
      {section === 'dictation' && <DictationSettings />}
      {section === 'notifications' && <NotificationSettings />}
      {section === 'browser' && <BrowserSettings />}
      {section === 'models' && (
        <ModelsView
          providers={providers}
          lists={lists}
          onChanged={onCatalogChanged}
          onAddProvider={() => setSection('providers')}
        />
      )}
      {section === 'agents' && (
        <AgentsView
          models={models}
          activeSessionId={activeSessionId}
          onChanged={onCatalogChanged}
        />
      )}
      {section === 'presence' && <PresenceSettings />}
      {section === 'conversation' && <ConversationSettings models={models} providers={providers} />}
      {section === 'soul' && <SoulsView onChanged={onCatalogChanged} />}
      {section === 'skills' && <SkillsView />}
      {section === 'mcp' && <ConnectorsView onChanged={onCatalogChanged} engineCapabilities={engineCapabilities} />}
      {section === 'plugins' && <PluginsView onChanged={onCatalogChanged} />}
      {section === 'tools' && <ToolsView />}
      {section === 'profiles' && (
        <ProfilesView
          activeSessionId={activeSessionId}
          onChanged={onCatalogChanged}
        />
      )}
      {section === 'terminal' && <TerminalView />}
      {section === 'servers' && <ServerSettings />}
      {section === 'library' && <LibrarySettings />}
      {section === 'advanced' && <AdvancedSettings models={models} providers={providers} activeSessionId={activeSessionId} />}
      {section === 'about' && <AboutSettings version={appVersion} />}
      {/* Solo lo que aún no tiene página: Dictado, Notificaciones y Navegador ya la tienen. */}
      {!['presence', 'conversation', 'context', 'memory', 'vision', 'general', 'shortcuts', 'appearance', 'providers', 'models', 'agents', 'soul', 'skills', 'mcp', 'plugins', 'tools', 'profiles', 'terminal', 'dictation', 'notifications', 'browser', 'advanced', 'servers', 'library', 'about'].includes(section) && (
        <SoonSettings />
      )}
      </ZoneBoundary>
    </SettingsShell>
  )
}
