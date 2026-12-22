/**
 * Textos que pinta el proceso principal: menú nativo, bandeja, avisos y el
 * diálogo de actualización.
 *
 * main no ve el catálogo del renderer ni su idioma, y estos textos se
 * construían en español fijo aunque la interfaz estuviera en inglés. El
 * renderer le dice a main su idioma (`app.setLanguage`) y main lo guarda para
 * el próximo arranque; hasta entonces decide el idioma del sistema.
 */

import { IS_NIGHTLY, PRODUCT_NAME } from '../channel'

export type HostLanguage = 'es' | 'en'

export function isHostLanguage(value: unknown): value is HostLanguage {
  return value === 'es' || value === 'en'
}

/** Idioma antes de que el renderer diga el suyo: el del sistema. */
export function hostLanguageFromLocale(locale: string): HostLanguage {
  return locale.toLowerCase().startsWith('es') ? 'es' : 'en'
}

const ES = {
  menuFile: 'Archivo',
  menuNewChat: 'Nueva conversación',
  menuOpenFolder: 'Abrir carpeta…',
  menuCloseSession: 'Cerrar sesión',
  menuSettings: 'Configuración…',
  menuQuit: 'Salir',
  menuEdit: 'Editar',
  menuUndo: 'Deshacer',
  menuRedo: 'Rehacer',
  menuCut: 'Cortar',
  menuCopy: 'Copiar',
  menuPaste: 'Pegar',
  menuSelectAll: 'Seleccionar todo',
  spellAddToDictionary: 'Agregar al diccionario',
  spellNoSuggestions: 'Sin sugerencias',
  menuView: 'Ver',
  menuNormal: 'Normal',
  menuBoards: 'Boards',
  menuFlows: 'Flujos',
  menuSidebar: 'Barra lateral',
  menuSidePanel: 'Panel lateral',
  menuPresencePanel: 'Rinari en el panel lateral',
  menuFiles: 'Panel de archivos',
  menuBrowser: 'Panel de navegador',
  menuWorkspace: 'Panel de Workspace',
  menuTerminal: 'Terminal',
  menuCommands: 'Paleta de comandos',
  menuZoomIn: 'Acercar',
  menuZoomOut: 'Alejar',
  menuZoomReset: 'Tamaño real',
  menuHelp: 'Ayuda',
  menuAbout: `Acerca de ${PRODUCT_NAME}`,
  menuEngine: 'Estado del motor',
  menuUpdates: 'Buscar actualizaciones',
  menuReportBug: 'Reportar error…',
  diagnosticsSaveTitle: 'Guardar diagnóstico',
  imageSaveTitle: 'Guardar imagen',
  trayOpen: 'Abrir Rinari',
  trayMarkAllRead: 'Marcar todo como leído',
  trayOrbShow: 'Mostrar el orbe',
  trayOrbHide: 'Ocultar el orbe',
  orbHideForNow: 'Ocultar por ahora',
  orbSettings: 'Ajustes del orbe',
  trayQuit: 'Salir',
  noticeReply: 'Responder',
  trayNoticeTitle: 'Rinari sigue en la bandeja',
  trayNoticeBody: 'Ábrela desde su icono en la bandeja del sistema. Para salir, usa «Salir» en ese menú. Con Rinari cerrada, las tareas programadas de este equipo no corren.',
  updateRestart: 'Reiniciar y actualizar',
  keepRunningQuestion: '¿Dejar corriendo lo que Rinari pidió mantener?',
  keepRunningDetail: 'Al salir se detiene todo lo que Rinari dejó corriendo, salvo esto:\n\n{list}',
  keepRunningKeep: 'Dejar corriendo',
  keepRunningStop: 'Detener',
  updateCancel: 'Cancelar',
  otherChannelTitle: IS_NIGHTLY ? 'Rinari Agent está abierto' : 'Rinari Agent Nightly está abierto',
  otherChannelBody: `Las dos comparten tus conversaciones y no pueden trabajar a la vez. Cierra ${IS_NIGHTLY ? 'Rinari Agent' : 'Rinari Agent Nightly'} (también desde la bandeja) y pulsa «Reintentar».`,
  otherChannelRetry: 'Reintentar',
  updateRunningTitle: `Se está actualizando ${PRODUCT_NAME}`,
  updateRunningBody: 'Se abrirá sola al terminar la instalación.',
  updateQuestion: '¿Aplicar la actualización ahora?',
  quitTurnsQuestion: 'Rinari está trabajando en {n} conversaciones',
  quitTurnsQuestionOne: 'Rinari está trabajando en una conversación',
  quitTurnsDetail: 'Si sales ahora, se detiene lo que está haciendo.',
  quitTurnsDetailTray: 'Si sales ahora, se detiene lo que está haciendo. En la bandeja sigue trabajando y te avisa al terminar; puedes apagar la bandeja en Ajustes.',
  quitTasks: 'Con Rinari cerrada, las tareas programadas de este equipo tampoco corren.',
  quitTurnsTray: 'Seguir en la bandeja',
  quitTurnsQuit: 'Salir igual',
  updateDetail: 'Rinari cerrará el Engine y reiniciará con la versión descargada. Los turnos y procesos activos se interrumpen.',
  updateWaitsOutside: 'La actualización se instalará cuando termine el turno pedido desde fuera.',
  updateNothingToDownload: 'No hay ninguna actualización para descargar.',
  updateDownloadFirst: 'Descarga y verifica la actualización antes de aplicarla.',
  updateNoLongerReady: 'La actualización ya no está lista para instalarse.',
  updateUnavailable: IS_NIGHTLY
    ? 'Rinari Agent Nightly se actualiza volviendo a correr «npm run nightly».'
    : 'El actualizador solo funciona en una versión instalada o en un canal de prueba explícito.',
}

export type HostText = typeof ES

const EN: HostText = {
  menuFile: 'File',
  menuNewChat: 'New conversation',
  menuOpenFolder: 'Open folder…',
  menuCloseSession: 'Close session',
  menuSettings: 'Settings…',
  menuQuit: 'Quit',
  menuEdit: 'Edit',
  menuUndo: 'Undo',
  menuRedo: 'Redo',
  menuCut: 'Cut',
  menuCopy: 'Copy',
  menuPaste: 'Paste',
  menuSelectAll: 'Select all',
  spellAddToDictionary: 'Add to dictionary',
  spellNoSuggestions: 'No suggestions',
  menuView: 'View',
  menuNormal: 'Normal',
  menuBoards: 'Boards',
  menuFlows: 'Flows',
  menuSidebar: 'Sidebar',
  menuSidePanel: 'Side panel',
  menuPresencePanel: 'Rinari in the side panel',
  menuFiles: 'Files panel',
  menuBrowser: 'Browser panel',
  menuWorkspace: 'Workspace panel',
  menuTerminal: 'Terminal',
  menuCommands: 'Command palette',
  menuZoomIn: 'Zoom in',
  menuZoomOut: 'Zoom out',
  menuZoomReset: 'Actual size',
  menuHelp: 'Help',
  menuAbout: `About ${PRODUCT_NAME}`,
  menuEngine: 'Engine status',
  menuUpdates: 'Check for updates',
  menuReportBug: 'Report a bug…',
  diagnosticsSaveTitle: 'Save diagnostics',
  imageSaveTitle: 'Save image',
  trayOpen: 'Open Rinari',
  trayMarkAllRead: 'Mark all as read',
  trayOrbShow: 'Show the orb',
  trayOrbHide: 'Hide the orb',
  orbHideForNow: 'Hide for now',
  orbSettings: 'Orb settings',
  trayQuit: 'Quit',
  noticeReply: 'Reply',
  trayNoticeTitle: 'Rinari is still running in the system tray',
  trayNoticeBody: 'Open it from its icon in the system tray. To quit, use “Quit” in that menu. While Rinari is closed, the scheduled tasks of this computer do not run.',
  updateRestart: 'Restart and update',
  keepRunningQuestion: 'Leave running what Rinari asked to keep?',
  keepRunningDetail: 'Quitting stops everything Rinari left running, except this:\n\n{list}',
  keepRunningKeep: 'Leave running',
  keepRunningStop: 'Stop',
  updateCancel: 'Cancel',
  otherChannelTitle: IS_NIGHTLY ? 'Rinari Agent is open' : 'Rinari Agent Nightly is open',
  otherChannelBody: `Both share your conversations and cannot work at the same time. Close ${IS_NIGHTLY ? 'Rinari Agent' : 'Rinari Agent Nightly'} (also from the tray) and press “Retry”.`,
  otherChannelRetry: 'Retry',
  updateRunningTitle: `${PRODUCT_NAME} is updating`,
  updateRunningBody: 'It will open by itself when the installation finishes.',
  updateQuestion: 'Apply the update now?',
  quitTurnsQuestion: 'Rinari is working in {n} conversations',
  quitTurnsQuestionOne: 'Rinari is working in a conversation',
  quitTurnsDetail: 'Quitting now stops what it is doing.',
  quitTurnsDetailTray: 'Quitting now stops what it is doing. In the system tray it keeps working and tells you when it is done; you can turn the tray off in Settings.',
  quitTasks: 'While Rinari is closed, the scheduled tasks of this computer do not run either.',
  quitTurnsTray: 'Keep it in the tray',
  quitTurnsQuit: 'Quit anyway',
  updateDetail: 'Rinari will close the Engine and restart with the downloaded version. Active turns and processes are interrupted.',
  updateWaitsOutside: 'The update will install when the turn requested from outside finishes.',
  updateNothingToDownload: 'No update is available to download.',
  updateDownloadFirst: 'Download and verify the update before applying it.',
  updateNoLongerReady: 'The update is no longer ready to install.',
  updateUnavailable: IS_NIGHTLY
    ? 'Rinari Agent Nightly updates by running “npm run nightly” again.'
    : 'The updater is available only in an installed build or an explicit update test channel.',
}

export function hostText(language: HostLanguage): HostText {
  return language === 'es' ? ES : EN
}
