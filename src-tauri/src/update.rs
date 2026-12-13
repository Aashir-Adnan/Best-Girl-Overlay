//! Updates from GitHub releases. The app asks for latest.json on the releases
//! page, and installs a newer version only when you press Update. Downloads are
//! checked against the public key in tauri.conf.json, so only builds signed
//! with this project's key are installed.
//!
//! Installs itself on Windows and from the AppImage on Linux. A .deb or .rpm is
//! updated through the package manager instead, so there it offers the
//! releases page.

use serde::Serialize;
use std::time::Duration;
use tauri::menu::MenuItem;
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

const RELEASES: &str = "https://github.com/Aashir-Adnan/Best-Girl-Overlay/releases/latest";

#[derive(Serialize)]
pub struct Found {
    version: String,
    notes: Option<String>,
    /// False for .deb and .rpm installs: get it from the releases page.
    can_install: bool,
}

fn can_install() -> bool {
    cfg!(windows) || std::env::var_os("APPIMAGE").is_some()
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<Found>, String> {
    let found = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    Ok(found.map(|u| Found { version: u.version, notes: u.body, can_install: can_install() }))
}

#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    let Some(update) = update else { return Err("Already up to date.".into()) };
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    relaunch(&app);
    Ok(())
}

#[tauri::command]
pub fn open_releases(app: AppHandle) {
    let _ = app.opener().open_url(RELEASES, None::<&str>);
}

/// On Windows the installer has already closed us and starts the new version.
/// On Linux, start the new AppImage once this copy has gone (only one may run).
fn relaunch(app: &AppHandle) {
    #[cfg(target_os = "linux")]
    if let Some(image) = std::env::var_os("APPIMAGE") {
        let _ = std::process::Command::new("sh")
            .args(["-c", "sleep 2; exec \"$0\""])
            .arg(image)
            .env_remove("APPDIR")
            .env_remove("APPIMAGE")
            .env_remove("ARGV0")
            .env_remove("OWD")
            .spawn();
    }
    app.exit(0);
}

/// A while after start and then twice a day, if allowed: when there's a new
/// version, the tray item says so. Opening the app window shows the details.
pub fn watch(app: AppHandle, item: MenuItem<Wry>) {
    tauri::async_runtime::spawn(async move {
        tokio_sleep(Duration::from_secs(20)).await;
        loop {
            let allowed = app.state::<crate::settings::Current>().0.lock().unwrap().check_updates;
            if allowed {
                if let Ok(Some(found)) = check_update(app.clone()).await {
                    let _ = item.set_text(format!("Update to {}", found.version));
                }
            }
            tokio_sleep(Duration::from_secs(12 * 3600)).await;
        }
    });
}

async fn tokio_sleep(d: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
}
