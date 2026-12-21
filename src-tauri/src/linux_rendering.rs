//! Follow the monitor's refresh rate instead of WebKit's default near-60fps
//! preference. Feature APIs appeared in 2.42; older supported systems skip it.
use std::ffi::{c_char, c_int, c_void};
use webkit2gtk::{glib::object::ObjectType, CacheModel, WebContextExt, WebViewExt};

pub fn configure_memory_cache(webview: &webkit2gtk::WebView) {
    if let Some(context) = webview.context() {
        // OpenOnyx updates one application document; it has no browser history
        // to keep warm. WebKit's default WebBrowser model retains a large
        // resource/page cache. DocumentViewer reduces that cache without
        // disabling acceleration, changing refresh rates or clearing storage.
        // Model files remain in our explicit vault cache. Images/remote embeds
        // may need to reload resources when revisited after their DOM is gone.
        context.set_cache_model(CacheModel::DocumentViewer);
    }
}

pub fn follow_display_refresh_rate(webview: &webkit2gtk::WebView) {
    let Some(settings) = webview.settings() else { return };
    // SAFETY: WebKitGTK is already loaded by Tauri. Resolve its public C APIs
    // dynamically so this does not introduce a WebKit >=2.42 loader dependency.
    // The signatures match WebKitFeature.h and WebKitSettings.h. This function
    // runs on the GTK thread via with_webview; borrowed feature pointers are
    // used only while their owning list is alive.
    unsafe {
        let all = libc::dlsym(libc::RTLD_DEFAULT, c"webkit_settings_get_all_features".as_ptr());
        let find = libc::dlsym(libc::RTLD_DEFAULT, c"webkit_feature_list_find".as_ptr());
        let set = libc::dlsym(libc::RTLD_DEFAULT, c"webkit_settings_set_feature_enabled".as_ptr());
        let unref = libc::dlsym(libc::RTLD_DEFAULT, c"webkit_feature_list_unref".as_ptr());
        if [all, find, set, unref].iter().any(|symbol| symbol.is_null()) { return; }
        let all: unsafe extern "C" fn() -> *mut c_void = std::mem::transmute(all);
        let find: unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_void = std::mem::transmute(find);
        let set: unsafe extern "C" fn(*mut c_void, *mut c_void, c_int) = std::mem::transmute(set);
        let unref: unsafe extern "C" fn(*mut c_void) = std::mem::transmute(unref);
        let list = all();
        if list.is_null() { return; }
        let feature = find(list, c"PreferPageRenderingUpdatesNear60FPS".as_ptr());
        if !feature.is_null() { set(settings.as_ptr().cast(), feature, 0); }
        unref(list);
    }
}
