use base64::Engine;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc;

mod win_drag;

const HANDOFF_SUBDIR: &str = "open-music-workbench-handoff";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInfo {
    pub app_name: String,
    pub version: String,
    pub platform: String,
    pub handoff_dir: String,
    pub supports_native_drag: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DragFileOutcome {
    pub file_path: String,
    pub outcome: String,
}

/// Sanitizes an arbitrary filename from the webview so it can never escape the handoff directory.
pub fn sanitize_handoff_filename(raw: &str) -> String {
    let trimmed = raw.trim();
    // Keep only the final path segment if any separators were passed.
    let leaf = trimmed
        .rsplit(|c| c == '/' || c == '\\')
        .next()
        .unwrap_or("open-music-export.mid");

    let mut clean: String = leaf
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();

    // Prevent leading dots / traversal tokens
    while clean.starts_with('.') {
        clean.remove(0);
    }
    clean = clean.replace("..", "_");
    let clean = clean.trim().to_string();
    if clean.is_empty() {
        "open-music-export.mid".to_string()
    } else if clean.len() > 140 {
        // Preserve extension when truncating long names
        let path = Path::new(&clean);
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| format!(".{e}"))
            .unwrap_or_default();
        let stem_max = 140usize.saturating_sub(ext.len()).max(8);
        let stem: String = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("export")
            .chars()
            .take(stem_max)
            .collect();
        format!("{stem}{ext}")
    } else {
        clean
    }
}

pub fn ensure_handoff_dir() -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join(HANDOFF_SUBDIR);
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create DAW handoff folder: {e}"))?;
    Ok(dir)
}

pub fn write_handoff_bytes(file_name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    if bytes.is_empty() {
        return Err("Refused to export empty file for DAW handoff.".to_string());
    }
    let dir = ensure_handoff_dir()?;
    let safe_name = sanitize_handoff_filename(file_name);
    let target = dir.join(safe_name);
    fs::write(&target, bytes).map_err(|e| format!("Failed to write handoff file: {e}"))?;
    Ok(target)
}

#[tauri::command]
fn desktop_info() -> Result<DesktopInfo, String> {
    let dir = ensure_handoff_dir()?;
    Ok(DesktopInfo {
        app_name: "Open Music Workbench".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
        handoff_dir: dir.to_string_lossy().to_string(),
        supports_native_drag: true,
    })
}

#[tauri::command]
fn save_file_to_handoff(file_name: String, bytes_base64: String) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(bytes_base64.trim())
        .map_err(|e| format!("Invalid base64 payload: {e}"))?;
    let target = write_handoff_bytes(&file_name, &bytes)?;
    Ok(target.to_string_lossy().to_string())
}

fn dispatch_native_drag(
    window: tauri::WebviewWindow,
    target: PathBuf,
) -> Result<mpsc::Receiver<Result<String, String>>, String> {
    let (tx, rx) = mpsc::channel::<Result<String, String>>();

    window
        .run_on_main_thread(move || {
            let outcome = win_drag::platform::start_native_file_drag(&target);
            let _ = tx.send(outcome);
        })
        .map_err(|e| format!("Failed to dispatch drag onto UI thread: {e}"))?;

    Ok(rx)
}

#[tauri::command]
async fn start_daw_file_drag(
    window: tauri::WebviewWindow,
    file_name: String,
    bytes_base64: String,
) -> Result<DragFileOutcome, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(bytes_base64.trim())
        .map_err(|e| format!("Invalid base64 payload: {e}"))?;
    let target = write_handoff_bytes(&file_name, &bytes)?;
    let target_str = target.to_string_lossy().to_string();

    let rx = dispatch_native_drag(window, target)?;
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .map_err(|_| "Native drag channel closed unexpectedly".to_string())?
    })
    .await
    .map_err(|e| format!("Native drag task join error: {e}"))??;

    Ok(DragFileOutcome {
        file_path: target_str,
        outcome,
    })
}

/// Immediately drags a file already saved inside the DAW handoff folder (zero-latency for pre-rendered WAV).
#[tauri::command]
async fn start_daw_drag_by_name(
    window: tauri::WebviewWindow,
    file_name: String,
) -> Result<DragFileOutcome, String> {
    let dir = ensure_handoff_dir()?;
    let safe_name = sanitize_handoff_filename(&file_name);
    let target = dir.join(safe_name);
    if !target.is_file() {
        return Err(format!(
            "Prepared handoff file not found: {}",
            target.to_string_lossy()
        ));
    }
    let target_str = target.to_string_lossy().to_string();
    let rx = dispatch_native_drag(window, target)?;
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .map_err(|_| "Native drag channel closed unexpectedly".to_string())?
    })
    .await
    .map_err(|e| format!("Native drag task join error: {e}"))??;

    Ok(DragFileOutcome {
        file_path: target_str,
        outcome,
    })
}

#[tauri::command]
fn open_handoff_folder() -> Result<String, String> {
    let dir = ensure_handoff_dir()?;
    let dir_str = dir.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {e}"))?;
    }

    Ok(dir_str)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            desktop_info,
            save_file_to_handoff,
            start_daw_file_drag,
            start_daw_drag_by_name,
            open_handoff_folder
        ])
        .run(tauri::generate_context!())
        .expect("error while running Open Music Workbench desktop shell");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_traversal_and_invalid_windows_chars() {
        assert_eq!(
            sanitize_handoff_filename("../../secret:bad*file?.mid"),
            "secret_bad_file_.mid"
        );
        assert_eq!(
            sanitize_handoff_filename("C:\\Users\\test\\..\\demo_track.wav"),
            "demo_track.wav"
        );
        assert_eq!(
            sanitize_handoff_filename("...hidden.ustx"),
            "hidden.ustx"
        );
        assert_eq!(
            sanitize_handoff_filename("   "),
            "open-music-export.mid"
        );
    }

    #[test]
    fn preserves_chinese_titles_and_extensions() {
        assert_eq!(
            sanitize_handoff_filename("夜雨古镇_吉他_92bpm.mid"),
            "夜雨古镇_吉他_92bpm.mid"
        );
    }

    #[test]
    fn truncates_overlong_filename_keeping_extension() {
        let long = format!("{}.wav", "a".repeat(200));
        let clean = sanitize_handoff_filename(&long);
        assert!(clean.len() <= 140);
        assert!(clean.ends_with(".wav"));
    }

    #[test]
    fn writes_handoff_file_and_rejects_empty() {
        assert!(write_handoff_bytes("empty.mid", &[]).is_err());
        let path = write_handoff_bytes("unit-test-omp-handoff.mid", b"MThd\x00\x00\x00\x06")
            .expect("should write handoff file");
        assert!(path.exists());
        let read_back = fs::read(&path).expect("should read back");
        assert_eq!(read_back, b"MThd\x00\x00\x00\x06");
        let _ = fs::remove_file(&path);
    }
}
