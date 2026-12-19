//! Project Illusion desktop app. A Tauri shell around a loopback server that serves the built
//! web bundle and every helper route, in-process. The page is loaded from that server as an
//! external URL, so it stays same-origin with the API and every Host, Origin and Sec-Fetch-Site
//! check works unchanged. The page gets no Tauri IPC permission at all: it talks only HTTP.

mod appmode;
mod assets;
// Capture and media control run on Windows and macOS. The shared maths, parsers and the macOS
// media logic are compiled everywhere and tested everywhere; Linux has neither.
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
mod audio;
mod desktop;
mod download;
mod guard;
mod http;
mod install;
#[cfg(target_os = "macos")]
mod macos_exec;
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
mod media;
mod notify;
mod saver;
mod screens;
mod server;
mod system;
mod text;
mod update;
mod util;
mod wake;

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use tauri::{Manager, RunEvent};
use tokio::sync::watch;

const DEFAULT_PORT: u16 = 5173;
/// What the start at sign-in adds to the command line.
const AUTOSTART_ARG: &str = "--autostart";
/// The Windows Run value name, and the macOS launch agent's. It must be exactly the product name:
/// the NSIS uninstaller deletes the Run value `${PRODUCTNAME}` by that name.
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
const AUTOSTART_NAME: &str = "Project Illusion";

/// `--port N` or `--port=N`. Anything else is ignored; a bad number is an error.
fn parse_port(args: &[String]) -> Result<u16, String> {
    let mut port = DEFAULT_PORT;
    let mut it = args.iter().skip(1);
    while let Some(arg) = it.next() {
        let value = if arg == "--port" {
            it.next().map(String::as_str)
        } else if let Some(v) = arg.strip_prefix("--port=") {
            Some(v)
        } else {
            continue;
        };
        port = value
            .and_then(|v| v.parse::<u16>().ok())
            .filter(|p| *p >= 1)
            .ok_or_else(|| "--port needs a whole number from 1 to 65535.".to_string())?;
    }
    Ok(port)
}

/// The system starts the app at sign-in with `--autostart` (see `AUTOSTART_ARG`). Read here like
/// the other arguments; nothing forwards it.
fn launched_by_autostart(args: &[String]) -> bool {
    args.iter().skip(1).any(|a| a == AUTOSTART_ARG)
}

/// `HOMEBASE` is on only when it is exactly "1".
fn homebase_from(value: Option<&str>) -> bool {
    value == Some("1")
}

/// The managed-update inputs, read once at start: `HOMEBASE_DESKTOP_UPDATE` (must be exactly "1")
/// and `HOMEBASE_HUB_URL` (must be exactly `http://127.0.0.1:<port>/hub/v1`). Returns the hub's
/// port when this run is managed (HomeBase, the flag, a valid URL and a valid token all hold).
fn managed_hub_from_env(homebase: bool, token: Option<&str>) -> Option<u16> {
    update::managed_port(
        homebase,
        std::env::var("HOMEBASE_DESKTOP_UPDATE").ok().as_deref(),
        std::env::var("HOMEBASE_HUB_URL").ok().as_deref(),
        token,
    )
}

fn fail(message: &str) -> ! {
    rfd::MessageDialog::new()
        .set_level(rfd::MessageLevel::Error)
        .set_title("Project Illusion")
        .set_description(message)
        .set_buttons(rfd::MessageButtons::Ok)
        .show();
    std::process::exit(1);
}

/// The page's Fullscreen API only makes the element fill the WebView2 control. This also makes
/// the window fullscreen (and back), so a page sent fullscreen on a second monitor covers it.
#[cfg(windows)]
fn follow_page_fullscreen(window: &tauri::WebviewWindow) {
    use webview2_com::ContainsFullScreenElementChangedEventHandler;
    let target = window.clone();
    let _ = window.with_webview(move |webview| {
        // SAFETY: calls on the WebView2 objects of this window, from the thread that owns them.
        unsafe {
            let Ok(core) = webview.controller().CoreWebView2() else {
                return;
            };
            let handler =
                ContainsFullScreenElementChangedEventHandler::create(Box::new(move |sender, _| {
                    if let Some(sender) = sender {
                        let mut contains = Default::default();
                        sender.ContainsFullScreenElement(&mut contains)?;
                        let _ = target.set_fullscreen(contains.as_bool());
                    }
                    Ok(())
                }));
            let mut token = 0i64;
            let _ = core.add_ContainsFullScreenElementChanged(&handler, &mut token);
        }
    });
}

/// Holds the display awake while the window shows (visible and not minimised) and lets go when
/// it is minimised or hidden. Tauri has no minimise event, so focus, resize and move events
/// re-check the window, and one re-check a moment later catches a minimise whose animation had
/// not finished when the event came. At most one such re-check waits at a time.
#[cfg(target_os = "macos")]
fn keep_display_awake(
    window: &tauri::WebviewWindow,
    hold: &Arc<wake::WakeHold<wake::Platform>>,
    runtime: &tokio::runtime::Handle,
) {
    use std::sync::atomic::{AtomicBool, Ordering};
    use tauri::WindowEvent;

    fn showing(window: &tauri::WebviewWindow) -> bool {
        window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
    }

    hold.sync(showing(window));
    let pending = Arc::new(AtomicBool::new(false));
    let target = window.clone();
    let hold = Arc::clone(hold);
    let runtime = runtime.clone();
    window.on_window_event(move |event| {
        if !matches!(
            event,
            WindowEvent::Focused(_) | WindowEvent::Resized(_) | WindowEvent::Moved(_)
        ) {
            return;
        }
        hold.sync(showing(&target));
        if !pending.swap(true, Ordering::SeqCst) {
            let (target, hold, pending) = (target.clone(), Arc::clone(&hold), Arc::clone(&pending));
            runtime.spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
                pending.store(false, Ordering::SeqCst);
                hold.sync(showing(&target));
            });
        }
    });
}

/// Waits for SIGTERM or SIGINT, then exits so `RunEvent::Exit` disposes the server.
#[cfg(unix)]
async fn exit_on_signal(app: tauri::AppHandle) {
    use tokio::signal::unix::{signal, SignalKind};
    let (Ok(mut term), Ok(mut int)) = (
        signal(SignalKind::terminate()),
        signal(SignalKind::interrupt()),
    ) else {
        return;
    };
    tokio::select! {
        _ = term.recv() => {}
        _ = int.recv() => {}
    }
    app.exit(0);
}

/// What lives as long as the app: the server's runtime, its context and its stop signal.
struct Server {
    _runtime: tokio::runtime::Runtime,
    ctx: Arc<server::Ctx>,
    wake: Arc<wake::WakeHold<wake::Platform>>,
    stop: watch::Sender<bool>,
}

pub fn run() {
    // The HomeBase environment is read here, before the Tauri builder or any thread or runtime
    // exists. The token is removed from the environment at once so child processes never get it.
    let homebase = homebase_from(std::env::var("HOMEBASE").ok().as_deref());
    let token = server::take_token_from_env();
    let managed_port = managed_hub_from_env(homebase, token.as_deref());
    let args: Vec<String> = std::env::args().collect();

    let context = tauri::generate_context!();
    // Install mode (`--install-update`, run by HomeBase after it stopped the app) comes before any
    // Tauri app, window, server or port: it installs the saved update and exits with its code.
    if install::is_install_request(&args) {
        let pubkey = update::updater_pubkey(context.config().plugins.0.get("updater"));
        let code = install::run(homebase, &context.config().identifier, pubkey.as_deref());
        std::process::exit(code);
    }
    let port = parse_port(&args).unwrap_or_else(|e| fail(&e));
    // On a managed run the hub client gets the token; it is never logged.
    let hub: Option<Arc<dyn update::HubClient>> = managed_port
        .zip(token.clone())
        .map(|(hub_port, token)| Arc::new(update::LoopbackHub::new(hub_port, token)) as _);
    // The updater plugin refuses to start without a complete `plugins.updater` entry, which only
    // the release build overlay carries. Without one (or with the placeholder key) it is not
    // registered and the update routes report "not supported".
    let updater = update::updater_config_enabled(context.config().plugins.0.get("updater"));
    let launched_by_system = launched_by_autostart(&args);
    let mut builder = tauri::Builder::default()
        // Registered first: a second launch hands over to the running copy and exits.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(desktop) = app.try_state::<Arc<desktop::Desktop>>() {
                desktop.second_launch();
            }
        }))
        // Ctrl+Alt+I opens the settings window. Registered and handled here only: there is no
        // capability file, so the page cannot reach the plugin.
        .plugin(tauri_plugin_global_shortcut::Builder::new().build());
    // Start at sign-in: registered here and used in Rust only (no capability, so the page cannot
    // reach it). The Windows Run value is named like the product so the uninstaller removes it. On
    // macOS the plugin's default is the launch agent (a plist in ~/Library/LaunchAgents).
    #[cfg(any(windows, target_os = "macos"))]
    {
        builder = builder.plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name(AUTOSTART_NAME)
                .args([AUTOSTART_ARG])
                .build(),
        );
    }
    if updater {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    let app = builder
        .setup(move |app| {
            let listener = bind_with_retry(
                || std::net::TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))),
                std::thread::sleep,
            )
            .unwrap_or_else(|_| {
                    fail(&format!(
                        "Port {port} is already in use.\n\nClose the other program that uses it (another copy of Project Illusion, or the development server), or start this app with --port N."
                    ))
                });
            listener.set_nonblocking(true)?;
            let runtime = tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()?;
            let clock = util::system_clock();
            let held = wake::new_flag();
            let wake = Arc::new(wake::WakeHold::new(Arc::clone(&held)));
            // A deferred update and the what's-new marker live in `<app data>/update`.
            let data_dir = app.path().app_data_dir().ok();
            let update_dir = data_dir.as_ref().map(|d| d.join("update"));
            // The saved choices are read before any window exists. Where the app starts follows
            // `startIn`; without background support (Linux) it is always the window.
            let prefs = data_dir
                .as_deref()
                .map_or_else(appmode::Prefs::default, appmode::read_prefs);
            let start = appmode::decide_start(
                prefs.mode,
                prefs.start_in,
                prefs.start_hidden,
                launched_by_system,
                desktop::background_supported(),
            );
            let mode = start.mode;
            let app_service = appmode::AppService::with_storage(
                Arc::clone(&clock),
                desktop::background_supported(),
                mode,
                prefs,
                data_dir.clone(),
            );
            let backends = server::Backends::platform(
                &clock,
                held,
                Arc::clone(&wake) as Arc<dyn wake::WakeControl>,
                update::platform_backend(app.handle().clone(), updater),
                hub,
                update_dir,
                Arc::clone(&app_service),
            );
            let (stop, stopped) = watch::channel(false);
            let ctx = {
                let _guard = runtime.enter();
                server::Ctx::new(port, token.as_deref(), homebase, backends, clock)
            };
            // An update saved for this start is installed before any window exists (15 s at most
            // to look for it; offline starts normally). Only when updates are installable here.
            runtime.block_on(ctx.update().apply_pending());
            {
                let ctx = Arc::clone(&ctx);
                let _guard = runtime.enter();
                let listener = tokio::net::TcpListener::from_std(listener)?;
                runtime.spawn(server::serve(listener, ctx, stopped));
            }
            let handle = runtime.handle().clone();
            let update = Arc::clone(ctx.update());
            // One task waits for the stop signal HomeBase sends to the process group.
            #[cfg(unix)]
            runtime.spawn(exit_on_signal(app.handle().clone()));
            app.manage(Server {
                _runtime: runtime,
                ctx,
                wake: Arc::clone(&wake),
                stop,
            });

            let desktop = desktop::Desktop::new(
                app.handle().clone(),
                port,
                app_service,
                update,
                handle,
                Arc::clone(&wake),
                data_dir,
            );
            app.manage(Arc::clone(&desktop));
            desktop.build_main(mode, start.visible)?;
            desktop.sync_saver();
            // The tray and the shortcut are extras: the app runs without them.
            let _ = desktop.build_tray();
            desktop.register_shortcut();
            Ok(())
        })
        .build(context)
        .unwrap_or_else(|e| fail(&format!("Project Illusion could not start.\n\n{e}")));

    app.run(|handle, event| {
        // An exit request without a code means the last window went. Only a mode switch (it
        // destroys a window, then builds another) may hold it back; every other one is a normal
        // quit (Cmd+Q, Dock Quit). The hidden settings window keeps the app alive on its own, and
        // Quit and the window mode's close call `exit(0)`, which carries a code.
        if let RunEvent::ExitRequested { code, api, .. } = &event {
            let switching = handle
                .try_state::<Arc<desktop::Desktop>>()
                .is_some_and(|d| d.is_switching());
            if should_prevent_exit(*code, switching) {
                api.prevent_exit();
            }
        }
        if let RunEvent::Exit = event {
            if let Some(desktop) = handle.try_state::<Arc<desktop::Desktop>>() {
                desktop.dispose();
            }
            if let Some(server) = handle.try_state::<Server>() {
                let _ = server.stop.send(true);
                server.ctx.dispose();
                server.wake.dispose();
            }
        }
    });
}

/// Whether an exit request is held back: only one without a code, during a mode switch.
fn should_prevent_exit(code: Option<i32>, switching: bool) -> bool {
    code.is_none() && switching
}

/// Binds, retrying only while the address is in use (after an update the old process may still be
/// exiting): every 100 ms, at most 3 s in all. `sleep` is injected for tests.
fn bind_with_retry<T>(
    mut bind: impl FnMut() -> std::io::Result<T>,
    mut sleep: impl FnMut(std::time::Duration),
) -> std::io::Result<T> {
    const STEP: std::time::Duration = std::time::Duration::from_millis(100);
    const LIMIT: u32 = 30;
    let mut retries = 0;
    loop {
        match bind() {
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse && retries < LIMIT => {
                retries += 1;
                sleep(STEP);
            }
            other => return other,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Error, ErrorKind};

    #[test]
    fn exit_is_held_back_only_for_a_codeless_request_during_a_switch() {
        assert!(should_prevent_exit(None, true));
        assert!(!should_prevent_exit(None, false));
        assert!(!should_prevent_exit(Some(0), true));
        assert!(!should_prevent_exit(Some(0), false));
    }

    #[test]
    fn bind_retries_address_in_use_then_succeeds() {
        let mut left = 3;
        let mut slept = 0;
        let r = bind_with_retry(
            || {
                if left > 0 {
                    left -= 1;
                    Err(Error::from(ErrorKind::AddrInUse))
                } else {
                    Ok(7)
                }
            },
            |_| slept += 1,
        );
        assert_eq!(r.unwrap(), 7);
        assert_eq!(slept, 3);
    }

    #[test]
    fn bind_gives_up_after_the_limit() {
        let mut calls = 0;
        let mut total = std::time::Duration::ZERO;
        let r: std::io::Result<()> = bind_with_retry(
            || {
                calls += 1;
                Err(Error::from(ErrorKind::AddrInUse))
            },
            |d| total += d,
        );
        assert_eq!(r.unwrap_err().kind(), ErrorKind::AddrInUse);
        assert_eq!(calls, 31);
        assert_eq!(total, std::time::Duration::from_secs(3));
    }

    #[test]
    fn bind_does_not_retry_other_errors() {
        let mut calls = 0;
        let r: std::io::Result<()> = bind_with_retry(
            || {
                calls += 1;
                Err(Error::from(ErrorKind::PermissionDenied))
            },
            |_| panic!("must not sleep"),
        );
        assert_eq!(r.unwrap_err().kind(), ErrorKind::PermissionDenied);
        assert_eq!(calls, 1);
    }

    fn args(list: &[&str]) -> Vec<String> {
        std::iter::once("app")
            .chain(list.iter().copied())
            .map(str::to_owned)
            .collect()
    }

    #[test]
    fn homebase_is_on_only_for_exactly_one() {
        assert!(homebase_from(Some("1")));
        for off in [
            None,
            Some("0"),
            Some("true"),
            Some(""),
            Some("11"),
            Some(" 1"),
        ] {
            assert!(!homebase_from(off), "{off:?}");
        }
    }

    #[test]
    fn managed_needs_homebase_the_flag_a_valid_url_and_a_token() {
        const TOKEN: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";
        // The environment itself is read by `managed_hub_from_env`; here the decision.
        let hub = |homebase, flag, url, token| update::managed_port(homebase, flag, url, token);
        let url = Some("http://127.0.0.1:4300/hub/v1");
        assert_eq!(hub(true, Some("1"), url, Some(TOKEN)), Some(4300));
        assert_eq!(hub(false, Some("1"), url, Some(TOKEN)), None);
        assert_eq!(hub(true, None, url, Some(TOKEN)), None);
        assert_eq!(hub(true, Some("1"), None, Some(TOKEN)), None);
        assert_eq!(hub(true, Some("1"), url, None), None);
    }

    #[test]
    fn the_autostart_flag_is_read_from_the_arguments_after_the_program() {
        assert!(launched_by_autostart(&args(&["--autostart"])));
        assert!(launched_by_autostart(&args(&[
            "--port",
            "1",
            "--autostart"
        ])));
        assert!(!launched_by_autostart(&args(&[])));
        assert!(!launched_by_autostart(&args(&[
            "--Autostart",
            "--autostart=1"
        ])));
        assert!(
            !launched_by_autostart(&["--autostart".to_string()]),
            "the program name"
        );
    }

    #[test]
    fn the_autostart_name_is_the_product_name_the_uninstaller_removes() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["productName"], AUTOSTART_NAME);
    }

    #[test]
    fn port_argument() {
        assert_eq!(parse_port(&args(&[])), Ok(5173));
        assert_eq!(parse_port(&args(&["--port", "8080"])), Ok(8080));
        assert_eq!(parse_port(&args(&["--port=9000"])), Ok(9000));
        assert_eq!(parse_port(&args(&["--other", "--port", "1"])), Ok(1));
        for bad in [
            &["--port"][..],
            &["--port", "0"],
            &["--port", "70000"],
            &["--port", "x"],
            &["--port="],
        ] {
            assert!(parse_port(&args(bad)).is_err(), "{bad:?}");
        }
    }
}
