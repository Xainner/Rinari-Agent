#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod operations;

use operations::{SetupOperation, SetupPlan, SetupProgress, SetupStatus};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager, WindowEvent};

#[tauri::command]
fn setup_status() -> Result<SetupStatus, String> {
    operations::status().map_err(|error| error.to_string())
}

#[tauri::command]
fn choose_install_directory(
    window: tauri::Window,
    current: String,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let selected = window
        .dialog()
        .file()
        .set_directory(PathBuf::from(current))
        .blocking_pick_folder();
    Ok(selected.map(|path| path.to_string()))
}

#[tauri::command]
async fn execute_plan(app: tauri::AppHandle, plan: SetupPlan) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        operations::execute(plan, |progress: SetupProgress| {
            let _ = app.emit("setup-progress", progress);
        })
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn cancel_operation() {
    operations::request_cancel();
}

#[derive(serde::Serialize)]
struct OperationState {
    active: bool,
    cancellable: bool,
}

#[tauri::command]
fn setup_operation_state() -> OperationState {
    OperationState {
        active: operations::operation_active(),
        cancellable: operations::operation_cancellable(),
    }
}

#[tauri::command]
fn open_install_directory() -> Result<(), String> {
    operations::open_install_directory().map_err(|error| error.to_string())
}

#[tauri::command]
fn open_install_log() -> Result<(), String> {
    operations::open_install_log().map_err(|error| error.to_string())
}

#[tauri::command]
fn launch_agent() -> Result<(), String> {
    operations::launch_agent().map_err(|error| error.to_string())
}

/// Lo que va pasando en una actualización (`--updated`): el último progreso y,
/// si falló, por qué. La ventana lo lee al abrirse por si llegó antes que ella.
struct UpdateShared {
    version: String,
    progress: Mutex<Option<SetupProgress>>,
    failure: Mutex<Option<String>>,
}

/// `Some` solo cuando el setup corre como actualización.
struct UpdateMode(Option<Arc<UpdateShared>>);

#[derive(serde::Serialize)]
struct UpdateSnapshot {
    version: String,
    progress: Option<SetupProgress>,
    failure: Option<String>,
}

#[tauri::command]
fn update_session(mode: tauri::State<'_, UpdateMode>) -> Option<UpdateSnapshot> {
    mode.0.as_ref().map(|shared| UpdateSnapshot {
        version: shared.version.clone(),
        progress: shared.progress.lock().ok().and_then(|value| value.clone()),
        failure: shared.failure.lock().ok().and_then(|value| value.clone()),
    })
}

/// Cierra la ventana de una actualización que falló, con el código de salida
/// de un fallo (quien la lanzó, como `rinari update`, puede esperarlo).
#[tauri::command]
fn finish_update(app: tauri::AppHandle, mode: tauri::State<'_, UpdateMode>) {
    let failed = mode
        .0
        .as_ref()
        .is_some_and(|shared| shared.failure.lock().is_ok_and(|value| value.is_some()));
    app.exit(if failed { 1 } else { 0 });
}

/// Con una operación en curso, cerrar la ventana la cancela si aún se puede y
/// espera; si no hay nada en marcha, se cierra.
fn guard_close(window: &tauri::Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        if operations::operation_active() {
            if operations::operation_cancellable() {
                operations::request_cancel();
            }
            api.prevent_close();
            let _ = window.emit("setup-close-deferred", ());
        }
    }
}

const UPDATE_WIDTH: f64 = 460.0;
const UPDATE_HEIGHT: f64 = 300.0;

/// La actualización que lanza la app con `--updated`, ahora con una ventanita
/// de progreso: antes no levantaba interfaz y durante el minuto largo que
/// tarda en copiar parecía que no pasaba nada. Se cierra sola al abrir la
/// versión nueva; si falla, se queda con el motivo y la salida.
fn run_update_window(force_run: bool, lock: Option<operations::UpdateLock>) {
    let shared = Arc::new(UpdateShared {
        version: operations::setup_version().into(),
        progress: Mutex::new(None),
        failure: Mutex::new(None),
    });
    let worker_shared = shared.clone();
    tauri::Builder::default()
        .manage(UpdateMode(Some(shared)))
        .setup(move |app| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_title("Rinari Agent");
                let _ = window.set_resizable(false);
                let _ = window.set_maximizable(false);
                let _ =
                    window.set_min_size(Some(tauri::LogicalSize::new(UPDATE_WIDTH, UPDATE_HEIGHT)));
                let _ = window.set_size(tauri::LogicalSize::new(UPDATE_WIDTH, UPDATE_HEIGHT));
                let _ = window.center();
                let _ = window.show();
            }
            let handle = app.handle().clone();
            let shared = worker_shared;
            std::thread::spawn(move || {
                let mut lock = lock;
                let report = |progress: SetupProgress| {
                    if let Ok(mut last) = shared.progress.lock() {
                        *last = Some(progress.clone());
                    }
                    let _ = handle.emit("setup-progress", progress);
                };
                report(SetupProgress {
                    operation: SetupOperation::Update,
                    phase: "validate".into(),
                    step: "waiting_close".into(),
                    detail: "Waiting for Rinari Agent to close".into(),
                    completed: 0,
                    total: 100,
                });
                // 120 s: la app cierra el Engine antes de salir, y el CLI
                // empaquetado que lanzó `rinari update` también tiene que terminar.
                let result = operations::wait_for_agent_closed(Duration::from_secs(120))
                    .and_then(|_| operations::updater_plan())
                    .and_then(|plan| operations::execute(plan, &report))
                    .map_err(|error| error.to_string())
                    .and_then(|_| {
                        // Suelto antes de abrir la app: al arrancar mira si hay
                        // una actualización en curso.
                        drop(lock.take());
                        if force_run {
                            operations::launch_agent().map_err(|error| {
                                format!("could not start the updated app: {error}")
                            })?;
                        }
                        Ok(())
                    });
                drop(lock.take());
                match result {
                    Ok(()) => handle.exit(0),
                    Err(error) => {
                        // Sin consola: el registro guarda el motivo.
                        operations::log_update_failure(&error);
                        if let Ok(mut failure) = shared.failure.lock() {
                            *failure = Some(error.clone());
                        }
                        let _ = handle.emit("setup-update-failed", error);
                    }
                }
            });
            Ok(())
        })
        .on_window_event(guard_close)
        .invoke_handler(tauri::generate_handler![
            update_session,
            finish_update,
            setup_operation_state,
            cancel_operation,
            open_install_log,
            launch_agent,
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Rinari Setup");
}

fn silent_plan(args: &[String]) -> Option<Result<SetupPlan, String>> {
    let operation = match args.get(1).map(String::as_str) {
        Some("--silent-install") => SetupOperation::Install,
        Some("--silent-uninstall") => SetupOperation::Uninstall,
        _ => return None,
    };
    let install_dir = match args.get(2) {
        Some(path) => path.clone(),
        None => {
            return Some(Err(
                "silent operation requires an installation directory".into()
            ))
        }
    };
    Some(Ok(operations::silent_plan(operation, install_dir)))
}

fn updater_request(args: &[String]) -> Option<bool> {
    args.iter()
        .any(|arg| arg.eq_ignore_ascii_case("--updated"))
        .then(|| {
            args.iter()
                .any(|arg| arg.eq_ignore_ascii_case("--force-run"))
        })
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("--worker") {
        let (Some(path), Some(expected_sha256)) = (args.get(2), args.get(3)) else {
            std::process::exit(2)
        };
        std::process::exit(
            match operations::execute_plan_file(PathBuf::from(path), expected_sha256) {
                Ok(()) => 0,
                Err(error) => {
                    eprintln!("{error}");
                    1
                }
            },
        );
    }
    if args.get(1).map(String::as_str) == Some("--verify-payload") {
        let Some(path) = args.get(2) else {
            std::process::exit(2)
        };
        std::process::exit(match operations::verify_payload(PathBuf::from(path)) {
            Ok(()) => 0,
            Err(error) => {
                eprintln!("{error}");
                1
            }
        });
    }
    if let Some(force_run) = updater_request(&args) {
        // Antes de esperar a que la app se cierre: un segundo instalador lanzado
        // en ese hueco (la app reabierta, `rinari update`) sale aquí en vez de
        // competir por la carpeta con el primero.
        let lock = match operations::acquire_update_lock() {
            Ok(Some(lock)) => Some(lock),
            Ok(None) => {
                operations::log_update_note("another update is already running; this one exits");
                std::process::exit(0);
            }
            Err(error) => {
                operations::log_update_note(&format!(
                    "could not take the update lock ({error}); continuing"
                ));
                None
            }
        };
        run_update_window(force_run, lock);
        return;
    }
    if let Some(plan) = silent_plan(&args) {
        let code = match plan
            .and_then(|plan| operations::execute(plan, |_| {}).map_err(|error| error.to_string()))
        {
            Ok(()) => 0,
            Err(error) => {
                eprintln!("{error}");
                1
            }
        };
        std::process::exit(code);
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(UpdateMode(None))
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_title("Rinari Agent Setup");
                // La ventana nace oculta (tauri.conf.json): la de actualización
                // se encoge antes de mostrarse y no parpadea a tamaño completo.
                let _ = window.show();
            }
            Ok(())
        })
        .on_window_event(guard_close)
        .invoke_handler(tauri::generate_handler![
            update_session,
            finish_update,
            setup_status,
            choose_install_directory,
            execute_plan,
            cancel_operation,
            setup_operation_state,
            open_install_directory,
            open_install_log,
            launch_agent,
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Rinari Setup");
}
