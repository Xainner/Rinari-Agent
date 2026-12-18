# Pruebas nativas de interfaz

Recorridos con la app de producción (`dist-electron`) y un Engine real, para
lo que jsdom no puede comprobar: geometría, scroll, foco, arrastre de
archivos, diálogos nativos y persistencia tras reiniciar.

```bash
npm run build
npm run desktop:build
npm run ui:e2e -- --list             # escenarios disponibles
npm run ui:e2e -- boards-fit         # uno o varios
npm run ui:e2e -- --all              # todos
npm run ui:e2e -- boards-fit --keep  # deja la ventana abierta al terminar
```

**Engine.** Si `RINARI_ENGINE_BIN` está definido (con `RINARI_ENGINE_ARGS` o
`RINARI_ENGINE_ARGS_JSON`, y `RINARI_ENGINE_CWD`), se usa ese. Si no, se usa
`uv run rinari` en el checkout `RINARI_CLI`, que debe estar en el
`engine_git_sha` de `engine-manifest.json`. La CI hace lo mismo en el job
`ui-e2e`, con la pantalla del runner a 1920×1080: los escenarios necesitan
ventanas de hasta 1900 px, y el arnés falla con la causa si no caben.

**Aislamiento.** Cada escenario:

- arranca con un perfil de Electron y un `RINARI_HOME` temporales, con
  `RINARI_KEYRING=0`;
- pone el proxy en un puerto muerto, con solo el loopback exento;
- usa un modelo falso en loopback o, si no lo necesita, un proveedor muerto
  (`127.0.0.1:9`).

No toca credenciales, sesiones ni el portapapeles del equipo. Si el escenario
pasa, sus datos se borran; si falla, o con `--keep`, se conservan y el
lanzador imprime la ruta.

**Evidencias.** Las capturas y el `report.json` de cada fase quedan en
`release/evidence/ui/<escenario>/`, una carpeta que git ignora. Un fallo deja
también `failure.png` y el final del texto visible en la consola.

## Escenarios

| Escenario | Qué cubre |
|---|---|
| [diagnostics-export](diagnostics-export/scenario.cjs) | Acerca de: «Exportar diagnóstico» muestra el contenido, guarda el ZIP y el paquete lleva registros y el resumen del Engine sin argumentos, títulos ni la carpeta personal |
| [activity-disclosure](activity-disclosure/README.md) | Avances visibles en vivo, operaciones plegadas y resumen al terminar en Normal y Boards |
| [composer-status](composer-status/scenario.cjs) | Estado del turno arriba dentro del composer (plan C): entra creciendo desde 0 y sale plegándose sin mover el borde de abajo del composer, nunca hay tarjeta viva en el turno, la lista comparte la barra y se abre hacia arriba, se ve leyendo arriba, los tokens son los de salida (también al pie) y al terminar queda la lista o se cierra |
| [turn-fold](turn-fold/scenario.cjs) | Al terminar un turno, el hueco de las operaciones plegadas se cierra con un fantasma cuadro a cuadro (siguiendo el final) y lo que se lee arriba no se mueve; con movimiento reducido, de golpe |
| [attention-taskbar](attention-taskbar/README.md) | Un resultado en otro chat de Normal sube el número de pendientes |
| [boards-fit](boards-fit/README.md) | Ajustar a la vista en Boards |
| [image-create](image-create/scenario.cjs) | Crear imágenes con un servicio falso en loopback: la clave se guarda como referencia, Rinari pregunta con el servicio y el costo, y la imagen llega con su tarjeta (#28) |
| [boards-shortcuts](boards-shortcuts/scenario.cjs) | Ctrl+1…9 (composer o vistazo si está plegado), Ctrl+J sin pendientes, soltar una conversación de la barra lateral entre dos paneles y la barra solo con contadores, ajuste, «⋯» y «Añadir panel» (B.4) |
| [boards-switch-blank](boards-switch-blank/scenario.cjs) | Una conversación larga pasa de Normal a Boards 14 veces a distintas alturas y con cambio de tamaño: el panel nunca queda en blanco (C9) |
| [boards-collapsed-live](boards-collapsed-live/scenario.cjs) | Un panel plegado es una columna que sigue su lista, su paso y su resultado sin desplegarse; el vistazo tras una pausa; la tira de 48 px cuando no cabe (B.2) |
| [boards-pane-quiet](boards-pane-quiet/scenario.cjs) | Enviar en un panel: ni «Preparando el turno…» ni la fila viva aparecen en ningún cuadro hasta que hay algo que contar (C1) |
| [boards-remove-all](boards-remove-all/README.md) | Quitar todos los paneles, con confirmación |
| [boards-side-panel](boards-side-panel/README.md) | Panel lateral cerrado por defecto en Boards |
| [chat-image-overlay](chat-image-overlay/README.md) | Visor de adjuntos sobre toda la ventana |
| [chat-scroll-button](chat-scroll-button/README.md) | Flecha de bajar junto al composer |
| [chat-send-jump](chat-send-jump/README.md) | Enviar desde arriba del historial lleva al final |
| [composer-file-drag](composer-file-drag/README.md) | Arrastrar archivos a todo el chat |
| [presence](presence/README.md) | Presencia: la conversación continua con Rinari |
| [conversation-draft](conversation-draft/README.md) | Conversación nueva como borrador hasta el primer mensaje |
| [document-sheet](document-sheet/README.md) | Un XLSX del workspace se ve como cuadrícula, con fórmulas pendientes honestas |
| [document-preview](document-preview/README.md) | Un PPTX del workspace se ve renderizado, con su contenido, su verificación y sus revisiones |
| [file-media](file-media/README.md) | Video, imagen grande, PDF y audio del workspace; tonos de aviso |
| [memory-proposal](memory-proposal/scenario.cjs) | Memoria visible: la propuesta llega como tarjeta al chat, se aprueba, aparece en Ajustes > Memoria; en modo automático se guarda sola y «Deshacer» la olvida |
| [startup-timing](startup-timing/scenario.cjs) | Arranque: el Engine se lanza antes de que cargue la ventana, la ventana se muestra sin el respaldo de 1,5 s, Avanzado tiene la línea de tiempos y el saludo medido queda en `host-settings.json` para el límite «Automático» |
| [spell-check](spell-check/scenario.cjs) | Corrector del composer: con clic derecho sobre una palabra mal escrita, el menú nativo trae hasta 5 sugerencias y «Agregar al diccionario» antes de la edición; elegir una la reemplaza; fuera de un campo sigue el menú de la app |
| [followup-note](followup-note/scenario.cjs) | Nota de Rinari: un turno deja dos notas, se ve una con «+1» y no empieza nada; «Hacer en otra conversación» crea la conversación con el título de la nota y ejecuta la tarea; «Descartar» quita la otra y no vuelve al recargar |
| [checklist-dock](checklist-dock/scenario.cjs) | Lista de tareas en vivo: Rinari la arma y la marca, queda «Quedan 2 pasos» arriba dentro del composer (una línea, sin tapar lo que escribes), desplegada muestra cada estado, recargar la conserva quieta, el turno siguiente la completa y el otro la retira; una charla simple nunca la muestra |
| [memory-portability](memory-portability/scenario.cjs) | Ajustes > Memoria: importar un archivo de otra instalación muestra el resumen (nuevos, olvidados) y espera confirmación; lo exportado lleva su digest y no lo olvidado; reimportarlo no añade nada; un archivo cambiado se rechaza |
| [wake-word](wake-word/scenario.cjs) | «Oye Rinari»: Ajustes › Conversación enciende la frase con su sensibilidad. Con `RINARI_E2E_WAKE_WAV` (un WAV con la frase y silencio alrededor) un micrófono simulado la dice: el punto de la barra aparece cuando el detector local cargó, la frase llama a Presencia, no escucha mientras la llamada está abierta y vuelve a escuchar al terminar (la capa de voz no tiene servicio y la llamada falla a propósito). Sin ese WAV comprueba solo Ajustes |
| [dictation](dictation/scenario.cjs) | Dictado: con `RINARI_E2E_WHISPER_DIR` (whisper-cli, `ggml-small-q5_1.bin` y `frase.wav`) un micrófono simulado dicta con whisper.cpp real, el texto queda en el composer sin enviarse y con «Enviar al terminar» se envía; sin esa carpeta comprueba que el micrófono explica qué falta |
| [engine-switch-refresh](engine-switch-refresh/scenario.cjs) | Una conversación y un modelo creados fuera de la ventana; main reinicia el Engine como al cambiar de servidor (`engines.use`): la app sigue abierta con el aviso «Reconectando…» (nunca vuelve la pantalla de arranque) y, sin recargar, la barra lateral muestra la conversación y el composer el modelo nuevo. El host da un número de conexión distinto |
| [remote-server](remote-server/scenario.cjs) | Conectar a mi servidor: la página de Servidor separa sus tarjetas, dice que no hay servidor todavía y deja «Emparejar» en el pie. Con `RINARI_E2E_GATEWAY` (checkout de Rinari-Gateway 0.2 con `uv sync`) y `RINARI_E2E_GATEWAY_ENGINE` (Python del Engine que fija el Gateway) levanta un Gateway desechable con `[remote]`, empareja con el enlace del panel, conversa con el Rinari del servidor, sube un adjunto y descarga su artifact; al reabrir reconecta solo, el panel revoca el equipo y, con la app abierta y su aviso, Ajustes → Servidor dice «Ya no está emparejado» y se vuelve a «Este equipo». Sin esas variables comprueba el error de un servidor inalcanzable |
| [environment-errands](environment-errands/scenario.cjs) | Encargos entre entornos (E6a). Con `RINARI_E2E_GATEWAY` y `RINARI_E2E_GATEWAY_ENGINE`, la app empareja con un Gateway desechable y se ofrece por él. Una conversación del servidor le pide un paso a esta PC y sigue sin esperar; la PC lo hace en su conversación de encargos, marcada en la lista con el nombre del servidor; el informe despierta la conversación del servidor como una línea «Informe del encargo en …». Después, al revés: una conversación de la PC le encarga algo al servidor a través de la app y el informe vuelve. Los chats van en las pruebas del Gateway, con un canal simulado. Sin esas variables se salta |
| [continue-elsewhere](continue-elsewhere/scenario.cjs) | Seguir en otro entorno (E6b). Con `RINARI_E2E_GATEWAY` y `RINARI_E2E_GATEWAY_ENGINE`, la app empareja con un Gateway desechable. Una conversación de esta PC sigue en el servidor desde el menú de la lista: el diálogo dice qué viaja, la nueva se abre allí con la anterior como historial y «Viene de …», sigue trabajando allí, y la de aquí dice «Siguió en …»; los dos enlaces abren la otra. Después la Presencia se muda al servidor desde Ajustes → Entornos y la de aquí queda como chat «Rinari (anterior)». Sin esas variables se salta |
| [library-sync](library-sync/scenario.cjs) | Tu biblioteca entre entornos (E7b). Sin servidor, Ajustes → Tu biblioteca dice que vive solo aquí y muestra la skill y las instrucciones de esta PC. Con `RINARI_E2E_GATEWAY` y `RINARI_E2E_GATEWAY_ENGINE`, la app solo empareja y el Gateway sincroniza solo: la skill y `RINARI.md` llegan al servidor, una personalidad del servidor llega aquí, la página dice «Sincronizado …», editar las instrucciones las lleva al servidor, un proveedor con clave llega sin ella y sale en «Falta conectar», la misma skill cambiada a la vez en los dos lados deja una copia apagada que «Quedarme con las dos» enciende en ambos, y quitarla en el servidor la deja en la papelera de aquí, de donde «Restaurar» la devuelve a los dos |
| [secret-copy](secret-copy/scenario.cjs) | Copiar una clave a otro entorno (E7c). Con `RINARI_E2E_GATEWAY` y `RINARI_E2E_GATEWAY_ENGINE`: un proveedor con clave escrita aquí y un conector remoto con token y cabecera secreta llegan al servidor sin ellas; «Copiar desde este equipo» en «Falta conectar» los deja conectados allí, y lo que vuelve a la ventana solo dice qué se llenó, nunca la clave ni el sobre. Sin Gateway se salta |
| [skill-requirements](skill-requirements/scenario.cjs) | Lo que una skill pide de la máquina (E7a), con el Engine real. Una skill de la biblioteca declara un programa que este equipo no tiene (`metadata.requires-bins`). En Ajustes › Skills sale «No disponible aquí» con «Falta aquí: …», y su ficha dice lo que necesita y la nota `compatibility`. Una skill que no declara nada no cambia |
| [claude-subscription-toggle](claude-subscription-toggle/scenario.cjs) | Claude Subscription es opt-in: apagado por defecto en Ajustes > Proveedores, no se ofrece al agregar un proveedor hasta encenderlo, y el Engine guarda el ajuste |
| [model-change-notice](model-change-notice/README.md) | Aviso «Se cambió de modelo de A a B» |
| [project-reveal](project-reveal/README.md) | Desplegar el proyecto al crear una conversación |
| [provider-limit](provider-limit/README.md) | Cuota agotada: la razón real y «Revisar uso y límites» del proveedor que falló |
| [chat-follow-live](chat-follow-live/README.md) | Seguir el final mientras Rinari escribe una respuesta pesada: sin flecha, sin apagarse con un clic, ≤ 2 px del fondo |
| [provider-toggle](provider-toggle/README.md) | Desactivar un proveedor: dependencias, reemplazo, «Desactivado» y «Activar» desde la tarjeta de error |
| [session-menu-id](session-menu-id/README.md) | ID de sesión en una sola línea |
| [session-title](session-title/README.md) | Título que resume el primer mensaje, en vivo |
| [project-create](project-create/scenario.cjs) | «Nuevo proyecto» abre una ventana: carpetas del selector (la primera principal), una que ya es de otro proyecto se explica y no deja crear, confiar en todas, resumen y crear deja el proyecto con dos carpetas de confianza y su primera conversación |
| [profiles-switch](profiles-switch/scenario.cjs) | Perfiles como espacios de trabajo: lo existente está en «Predeterminado», cambiar a uno nuevo vacía la barra con transición y Rinari saluda, lo creado ahí se queda ahí, «Mover a perfil» y el perfil activo sobrevive a reiniciar |
| [title-rename-motion](title-rename-motion/scenario.cjs) | Cuando Rinari renombra la conversación el título cambia con una animación breve en su sitio: la fila no cambia de alto cuadro a cuadro y al volver a abrirla no se repite |
| [agency](agency/scenario.cjs) | Rinari Agency (A1 y A2): la tarjeta encima de Ajustes, el tutorial de la primera vez (una vez por perfil), «Nuevo agente» en la vista principal, su chat directo fuera de las conversaciones de Rinari, «Agencia» deshabilitada con «Pronto», «Reglas» en el panel lateral, volver a Rinari, Ajustes y «Detener a todos»; un equipo con su oficina, una @mención que responde desde el puesto (modelo falso), un recado entregado y aceptado, «Pizarra» en el puesto y la Vía 2 con «Pronto» |
| [agency-builder](agency-builder/scenario.cjs) | «Arma tu equipo con Rinari»: describir el equipo, la propuesta de un modelo falso (agentes, jefe, flujo, rutina, carpeta de resultados y lo que falta), elegir reutilizar al agente del dueño, crear todo de una vez, la carpeta creada y de confianza, y «Para empezar» en el panel del equipo, que arranca la rutina al resolverse |
| [full-access-confirm](full-access-confirm/scenario.cjs) | «Acceso completo» pide confirmación con lo que permite, lo que sigue preguntando y cómo quitarlo; cancelar deja workspace, confirmar aplica full-access y bajar el permiso no pregunta |
| [steer-now](steer-now/scenario.cjs) | Un comando que no termina pasa a segundo plano con su botón y sigue vivo como proceso del chat; Ctrl+Enter manda un mensaje «ahora»: la respuesta en curso se corta, el turno lo lee y la burbuja dice «Interrumpió el paso» |
| [approval-scopes](approval-scopes/scenario.cjs) | En un chat suelto la aprobación ofrece «Denegar», «Permitir una vez» y «En este chat», sin «Siempre…», con el motivo en español; el mismo chat no vuelve a preguntar y otro chat sí |
| [question-steps](question-steps/scenario.cjs) | Tres preguntas: un solo botón «Continuar» / «Enviar respuestas», puntos de progreso, y la pregunta entra desde el lado hacia el que se avanzó (sin desplazarse con movimiento reducido) |
| [question-multi](question-multi/scenario.cjs) | Pregunta de selección múltiple: casillas con su check dibujado que no avanzan solas, «Otra» que exige su texto, y la respuesta guardada en el Engine como lista en el orden de las opciones |
| [child-sessions](child-sessions/scenario.cjs) | Sesiones hijas: pedir «en otra sesión» abre una hija anidada; su informe llega a la madre en una tarjeta y la madre hace un turno corto («Informe de…»); una oferta «¿Lo hago en una sesión nueva?» con «Hazlo aquí» no abre nada; la hija empieza con el encargo de su madre |
| [subagent-follow](subagent-follow/README.md) | La actividad de un subagente sigue su final |
| [connectors-oauth](connectors-oauth/README.md) | Conectores: catálogo, OAuth con un servidor falso en loopback (el navegador del equipo no se abre), permisos por herramienta, reconectar y desconectar la cuenta |
| [connectors-import](connectors-import/README.md) | Conectores: importar de Codex y pegar JSON sin mostrar secretos, la pregunta del .mcp.json de un proyecto de confianza una sola vez, y su ámbito con la confianza |

## Escribir un escenario

1. Crea `tests/ui/<nombre>/scenario.cjs` con el arnés:

   ```js
   const { scenario, useLocalModel, command, click, wait, screenshot, report } = require('../harness.cjs')

   scenario(async (ui) => {
     await useLocalModel()
     const { session } = await command('session_create', { chat: true, title: 'Prueba' })
     // …
     await screenshot('estado')
     report({ passed: ['…'] })
   })
   ```

2. Regístralo en `scenarios.mjs`, con sus fases, su modelo falso y sus fixtures.
3. Añade su `README.md`: qué comportamiento fija y cómo se comprueba.

Reglas del arnés:

- **Acciones:** `click` usa eventos de ratón de confianza; `domClick` y
  `clickText` sirven para menús y filas cuya posición no se prueba.
- **Títulos:** tras un `click` el puntero se queda encima, y la capa de
  títulos guarda el `title` en `data-r-title` para que no salga el tooltip del
  sistema. Busca por `title` con `titled('Texto')` y léelo con `titleOf(expr)`,
  nunca con `[title="…"]` ni `.title`.
- **Fixtures:** solo se preparan por almacenamiento los fixtures, como
  `seedBoard`. La acción que se prueba se hace siempre desde la interfaz.
- **Restricciones:** nada de proveedores externos ni de credenciales.
