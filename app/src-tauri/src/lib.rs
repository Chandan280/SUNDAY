mod mic;

use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    ActivationPolicy, AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
#[cfg(target_os = "macos")]
use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial, NSVisualEffectState};

/// The local core token lives in ~/Library/Application Support/Sunday/token (0600).
#[tauri::command]
fn core_token() -> Result<String, String> {
    let p = dirs::home_dir()
        .ok_or("no home")?
        .join("Library/Application Support/Sunday/token");
    std::fs::read_to_string(p).map(|s| s.trim().to_string()).map_err(|e| e.to_string())
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn open_settings_pane(pane: String) -> Result<(), String> {
    // only System Settings privacy URLs are allowed
    if !pane.starts_with("x-apple.systempreferences:") {
        return Err("not allowed".into());
    }
    std::process::Command::new("/usr/bin/open").arg(pane).spawn().map(|_| ()).map_err(|e| e.to_string())
}

fn toggle(w: &WebviewWindow) {
    if w.is_visible().unwrap_or(false) {
        let _ = w.hide();
    } else {
        let _ = w.show();
        let _ = w.set_focus();
        let _ = w.emit("shown", ());
    }
}

fn show_dashboard(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("dashboard") {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, sc, ev| {
                    if ev.state() != ShortcutState::Pressed {
                        return;
                    }
                    if sc.matches(Modifiers::ALT, Code::Space) {
                        if let Some(w) = app.get_webview_window("quickbar") {
                            toggle(&w);
                        }
                    } else if sc.matches(Modifiers::SUPER | Modifiers::SHIFT, Code::KeyD) {
                        show_dashboard(app);
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![core_token, open_settings_pane, quit])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(ActivationPolicy::Accessory);

            mic::start();

            let gs = app.global_shortcut();
            let _ = gs.register(Shortcut::new(Some(Modifiers::ALT), Code::Space));
            let _ = gs.register(Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Code::KeyD));

            #[cfg(target_os = "macos")]
            for label in ["quickbar", "panel"] {
                if let Some(w) = app.get_webview_window(label) {
                    let _ = apply_vibrancy(&w, NSVisualEffectMaterial::HudWindow, Some(NSVisualEffectState::Active), Some(16.0));
                }
            }
            #[cfg(target_os = "macos")]
            if let Some(w) = app.get_webview_window("dashboard") {
                let _ = apply_vibrancy(&w, NSVisualEffectMaterial::Sidebar, Some(NSVisualEffectState::FollowsWindowActiveState), None);
            }

            // hide (not close) windows, so state survives and reopen is instant
            for label in ["quickbar", "panel", "dashboard"] {
                if let Some(w) = app.get_webview_window(label) {
                    let w2 = w.clone();
                    w.on_window_event(move |e| match e {
                        tauri::WindowEvent::CloseRequested { api, .. } => {
                            api.prevent_close();
                            let _ = w2.hide();
                        }
                        tauri::WindowEvent::Focused(false) if w2.label() == "panel" => {
                            let _ = w2.hide();
                        }
                        _ => {}
                    });
                }
            }

            let quit = MenuItem::with_id(app, "quit", "Quit Sunday", true, None::<&str>)?;
            let dash = MenuItem::with_id(app, "dash", "Open Dashboard", true, Some("Cmd+D"))?;
            let menu = Menu::with_items(app, &[&dash, &quit])?;
            let icon = Image::from_bytes(include_bytes!("../icons/tray.png"))?;
            TrayIconBuilder::with_id("orb")
                .icon(icon)
                .icon_as_template(false)
                .tooltip("Sunday")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "quit" => app.exit(0),
                    "dash" => show_dashboard(app),
                    _ => {}
                })
                .on_tray_icon_event(|tray, ev| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = ev {
                        let app = tray.app_handle();
                        if let Some(w) = app.get_webview_window("panel") {
                            let scale = w.scale_factor().unwrap_or(2.0);
                            let pos = rect.position.to_physical::<f64>(scale);
                            let size = rect.size.to_physical::<f64>(scale);
                            let width = 340.0 * scale;
                            let x = pos.x + size.width / 2.0 - width / 2.0;
                            let y = pos.y + size.height + 6.0;
                            let _ = w.set_position(PhysicalPosition::new(x, y));
                            toggle(&w);
                        }
                    }
                })
                .build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Sunday");
}
