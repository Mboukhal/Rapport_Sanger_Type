fn main() {
    // Frontend assets are embedded at compile time: rebuild when they change.
    println!("cargo:rerun-if-changed=../src");
    println!("cargo:rerun-if-changed=../resources/Rapport Sanger Type.pdf");
    tauri_build::build()
}
