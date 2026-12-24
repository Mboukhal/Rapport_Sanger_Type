//! Rapport Sanger — application logic.
//!
//! The template `resources/Rapport Sanger Type.pdf` is embedded in the binary.
//! `load_template` exposes its blanks as editable fields; `generate_report`
//! writes a filled PDF from the values validated in the interface.

pub mod model;
pub mod sanger;

use std::path::{Path, PathBuf};

use model::{Field, FieldValue};

/// The Sanger report template is embedded so the application never depends on
/// its working directory or on files shipped next to the binary.
const TEMPLATE: &[u8] = include_bytes!("../../resources/Rapport Sanger Type.pdf");
const TEMPLATE_NAME: &str = "Rapport Sanger Type.pdf";

#[derive(serde::Serialize)]
pub struct TemplateData {
    pub name: String,
    /// Editable values in display order.
    pub fields: Vec<Field>,
}

#[derive(serde::Deserialize)]
pub struct GenerateArgs {
    /// Values edited in the interface. `fields` is accepted as an alias so a
    /// frontend rename cannot silently break the command.
    #[serde(alias = "fields")]
    pub values: Vec<FieldValue>,
}

#[derive(serde::Serialize)]
pub struct GeneratedReport {
    pub output: String,
    pub name: String,
}

#[tauri::command]
fn load_template() -> TemplateData {
    TemplateData {
        name: TEMPLATE_NAME.to_string(),
        fields: sanger::template_fields(),
    }
}

/// Builds the filled PDF in memory (testable without a Tauri runtime).
pub fn build_report(values: &[FieldValue]) -> Result<Vec<u8>, String> {
    sanger::build(TEMPLATE, values)
}

/// Writes the filled PDF to `output`.
pub fn write_report(output: &Path, values: &[FieldValue]) -> Result<GeneratedReport, String> {
    let document = build_report(values)?;
    std::fs::write(output, document).map_err(|error| format!("écriture impossible: {error}"))?;
    Ok(GeneratedReport {
        name: output
            .file_name()
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or_default(),
        output: output.to_string_lossy().into_owned(),
    })
}

fn value<'a>(values: &'a [FieldValue], id: &str) -> &'a str {
    values
        .iter()
        .rev()
        .find(|value| value.id == id)
        .map(|value| value.value.trim())
        .unwrap_or("")
}

fn suggested_name(values: &[FieldValue]) -> String {
    let raw = if !value(values, "patient_name").is_empty() {
        value(values, "patient_name")
    } else if !value(values, "patient_id").is_empty() {
        value(values, "patient_id")
    } else {
        ""
    };
    let cleaned: String = raw
        .chars()
        .map(|ch| {
            if matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || ch.is_control() {
                ' '
            } else {
                ch
            }
        })
        .collect();
    let cleaned = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.is_empty() {
        "Rapport Sanger.pdf".to_string()
    } else {
        format!("Rapport Sanger - {cleaned}.pdf")
    }
}

#[tauri::command]
async fn generate_report(
    app: tauri::AppHandle,
    args: GenerateArgs,
) -> Result<Option<GeneratedReport>, String> {
    use tauri_plugin_dialog::DialogExt;

    let suggested = suggested_name(&args.values);
    let path = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("PDF", &["pdf"])
            .set_file_name(&suggested)
            .blocking_save_file()
    })
    .await
    .map_err(|error| error.to_string())?;
    let Some(path) = path else {
        return Ok(None);
    };
    let path: PathBuf = path.into_path().map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || write_report(&path, &args.values))
        .await
        .map_err(|error| error.to_string())?
        .map(Some)
}

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let first = chunk[0] as u32;
        let second = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let third = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let combined = (first << 16) | (second << 8) | third;
        out.push(TABLE[((combined >> 18) & 63) as usize] as char);
        out.push(TABLE[((combined >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((combined >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(combined & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// Returns a PNG/JPEG image as a `data:` URL for the interface preview.
pub fn preview_data_url(path: &str) -> Result<String, String> {
    let data =
        std::fs::read(path).map_err(|error| format!("image introuvable ({path}): {error}"))?;
    let mime = if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if data.starts_with(&[0xff, 0xd8]) {
        "image/jpeg"
    } else {
        return Err(format!(
            "format d'image non reconnu ({path}) : PNG ou JPEG attendu"
        ));
    };
    Ok(format!("data:{mime};base64,{}", base64_encode(&data)))
}

#[tauri::command]
fn preview_image(path: String) -> Result<String, String> {
    preview_data_url(&path)
}

/// Native image picker; returns the chosen image path.
#[tauri::command]
async fn pick_image(app: tauri::AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;

    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Images", &["png", "jpg", "jpeg"])
            .blocking_pick_file()
    })
    .await
    .ok()
    .flatten()
    .and_then(|file| file.into_path().ok())
    .map(|path| path.to_string_lossy().into_owned())
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|error| error.to_string())
}

/// Snap-packaged editors (VS Code, …) export GTK/GIO paths pointing inside
/// their own runtime. GTK then aborts at startup with
///   Settings schema 'org.gnome.settings-daemon.plugins.xsettings'
///   does not contain a key named 'antialiasing'
/// or loads snap libraries incompatible with the system glibc. Only snap
/// entries are dropped; everything else in the environment is kept.
#[cfg(target_os = "linux")]
pub fn sanitize_gtk_environment() {
    const PATH_VARIABLES: [&str; 6] = [
        "GSETTINGS_SCHEMA_DIR",
        "GIO_MODULE_DIR",
        "GTK_EXE_PREFIX",
        "GTK_IM_MODULE_FILE",
        "GTK_PATH",
        "LOCPATH",
    ];
    for variable in PATH_VARIABLES {
        if let Ok(value) = std::env::var(variable) {
            if value.split(':').any(is_snap_path) {
                std::env::remove_var(variable);
            }
        }
    }
    if let Ok(value) = std::env::var("XDG_DATA_DIRS") {
        let entries: Vec<&str> = value.split(':').collect();
        let kept: Vec<&str> = entries
            .iter()
            .copied()
            .filter(|entry| !is_snap_path(entry))
            .collect();
        if kept.len() != entries.len() {
            if kept.is_empty() {
                std::env::remove_var("XDG_DATA_DIRS");
            } else {
                std::env::set_var("XDG_DATA_DIRS", kept.join(":"));
            }
        }
    }
}

#[cfg(target_os = "linux")]
fn is_snap_path(path: &str) -> bool {
    path.starts_with("/snap/") || path.contains("/snap/")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            load_template,
            generate_report,
            pick_image,
            preview_image,
            open_path
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
