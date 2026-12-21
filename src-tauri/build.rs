fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux") {
        // Resources are copied beside Cargo binaries and to /usr/lib/OpenOnyx
        // in packages. Use the private GDK before the system library. No global
        // LD_LIBRARY_PATH change or system installation is needed.
        // AppImage launchers also set LD_LIBRARY_PATH. Keep the app-private
        // library ahead of a generic GTK copy supplied by that launcher.
        println!("cargo:rustc-link-arg=-Wl,--disable-new-dtags,-rpath,$ORIGIN/native/linux:$ORIGIN/../native/linux:$ORIGIN/../lib/OpenOnyx/native/linux");
    }
    tauri_build::build()
}
