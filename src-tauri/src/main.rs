// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    rapport_sanger_lib::sanitize_gtk_environment();
    rapport_sanger_lib::run()
}
