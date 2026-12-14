//! Project Illusion desktop app. A Tauri shell around a loopback server that serves the built
//! web bundle and every helper route, in-process. The page is loaded from that server as an
//! external URL, so it stays same-origin with the API and every Host, Origin and Sec-Fetch-Site
//! check works unchanged. The page gets no Tauri IPC permission at all: it talks only HTTP.

mod assets;
// Capture and media control run on Windows and macOS. The shared maths, parsers and the macOS
// media logic are compiled everywhere and tested everywhere; Linux has neither.
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
mod audio;
mod guard;
mod http;
#[cfg(target_os = "macos")]
mod macos_exec;
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
mod media;
mod notify;
mod server;
mod system;
mod text;
mod util;

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::watch;

const DEFAULT_PORT: u16 = 5173;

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

/// What lives as long as the app: the server's runtime, its context and its stop signal.
struct Server {
    _runtime: tokio::runtime::Runtime,
    ctx: Arc<server::Ctx>,
    stop: watch::Sender<bool>,
}

pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let port = parse_port(&args).unwrap_or_else(|e| fail(&e));

    let app = tauri::Builder::default()
        // Registered first: a second launch hands over to the running copy and exits.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .setup(move |app| {
            let listener = std::net::TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port)))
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
            let token = server::token_from_env();
            let backends = server::Backends::platform(&clock);
            let (stop, stopped) = watch::channel(false);
            let ctx = {
                let _guard = runtime.enter();
                server::Ctx::new(port, token.as_deref(), backends, clock)
            };
            {
                let ctx = Arc::clone(&ctx);
                let _guard = runtime.enter();
                let listener = tokio::net::TcpListener::from_std(listener)?;
                runtime.spawn(server::serve(listener, ctx, stopped));
            }
            app.manage(Server { _runtime: runtime, ctx, stop });

            let url = format!("http://127.0.0.1:{port}/").parse()?;
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("Project Illusion")
                .inner_size(1280.0, 800.0)
                .resizable(true)
                // The page never leaves its own origin.
                .on_navigation(move |u| {
                    u.scheme() == "http" && u.host_str() == Some("127.0.0.1") && u.port() == Some(port)
                })
                .build()?;
            #[cfg(windows)]
            follow_page_fullscreen(&window);
            #[cfg(not(windows))]
            let _ = window;
            Ok(())
        })
        .build(tauri::generate_context!())
        .unwrap_or_else(|e| fail(&format!("Project Illusion could not start.\n\n{e}")));

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(server) = handle.try_state::<Server>() {
                let _ = server.stop.send(true);
                server.ctx.dispose();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        std::iter::once("app")
            .chain(list.iter().copied())
            .map(str::to_owned)
            .collect()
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
