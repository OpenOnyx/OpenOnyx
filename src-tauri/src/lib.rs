mod desktop;
mod google_drive;
#[cfg(target_os = "linux")]
mod linux_rendering;
mod mcp;
mod native_vault;
mod network;
#[allow(dead_code)]
mod vault;
use tauri::Manager;

#[cfg(target_os = "macos")]
fn build_macos_menu(app: &tauri::App) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::Emitter;
    use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};

    let open_files = MenuItemBuilder::with_id("menu:import-files", "Open Files")
        .accelerator("CmdOrCtrl+O")
        .build(app)?;
    let open_vault = MenuItemBuilder::with_id("menu:open-vault", "Open Vault")
        .accelerator("CmdOrCtrl+Alt+O")
        .build(app)?;
    let new_note = MenuItemBuilder::with_id("menu:new-note", "New Note")
        .accelerator("CmdOrCtrl+N")
        .build(app)?;
    let save = MenuItemBuilder::with_id("menu:save", "Save")
        .accelerator("CmdOrCtrl+S")
        .build(app)?;

    let file_menu = SubmenuBuilder::new(app, "File")
        .item(&open_files)
        .item(&open_vault)
        .separator()
        .item(&new_note)
        .separator()
        .item(&save)
        .separator()
        .quit()
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    let toggle_graph = MenuItemBuilder::with_id("menu:toggle-graph", "Open Graph View")
        .accelerator("CmdOrCtrl+G")
        .build(app)?;
    let open_ai_graph = MenuItemBuilder::with_id("menu:open-ai-graph", "Open AI Knowledge Graph")
        .accelerator("CmdOrCtrl+Shift+G")
        .build(app)?;
    let command_palette = MenuItemBuilder::with_id("menu:command-palette", "Command Palette")
        .accelerator("CmdOrCtrl+P")
        .build(app)?;
    let toggle_sidebar = MenuItemBuilder::with_id("menu:toggle-sidebar", "Toggle Sidebar")
        .accelerator("CmdOrCtrl+Shift+B")
        .build(app)?;

    let view_menu = SubmenuBuilder::new(app, "View")
        .item(&toggle_graph)
        .item(&open_ai_graph)
        .item(&command_palette)
        .separator()
        .item(&toggle_sidebar)
        .build()?;

    let menu = MenuBuilder::new(app)
        .items(&[&file_menu, &edit_menu, &view_menu])
        .build()?;

    app.on_menu_event(|app_handle, event| {
        let id = event.id().as_ref();
        if id.starts_with("menu:") {
            let _ = app_handle.emit(id, ());
        }
    });

    Ok(menu)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .on_page_load(|webview, payload| {
            #[cfg(feature = "render-profiling")]
            if payload.event() == tauri::webview::PageLoadEvent::Finished {
                if let Ok(port) = std::env::var("OPENONYX_RENDER_PROFILE_PORT")
                    .unwrap_or_default()
                    .parse::<u16>()
                {
                    let script = format!("fetch('http://127.0.0.1:{port}/profile.js').then(r => r.text()).then(s => (0, eval)(s))");
                    let _ = webview.eval(script);
                }
            }
            #[cfg(not(feature = "render-profiling"))]
            let _ = (webview, payload);
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("vault", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let is_main = ctx.webview_label() == "main";
            let path = request.uri().path().to_owned();
            tauri::async_runtime::spawn_blocking(move || {
                let result = if is_main {
                    app.try_state::<native_vault::VaultState>()
                        .ok_or_else(|| "Vault unavailable".to_string())
                        .and_then(|state| native_vault::read_image_asset(&state, &path))
                } else {
                    Err("Invalid window".into())
                };
                let response = match result {
                    Ok((bytes, mime)) => tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", mime)
                        .header("X-Content-Type-Options", "nosniff")
                        .header(
                            "Content-Security-Policy",
                            "default-src 'none'; style-src 'unsafe-inline'",
                        )
                        .header("Cache-Control", "private, max-age=300")
                        .body(bytes)
                        .expect("valid asset response"),
                    Err(_) => tauri::http::Response::builder()
                        .status(404)
                        .body(Vec::new())
                        .expect("valid asset response"),
                };
                responder.respond(response);
            });
        })
        .invoke_handler(tauri::generate_handler![
            native_vault::select_vault,
            desktop::clipboard_read,
            desktop::clipboard_write,
            desktop::open_external,
            desktop::open_path,
            desktop::show_item_in_folder,
            desktop::show_save_dialog,
            desktop::start_file_drag,
            desktop::export_markdown_pdf,
            desktop::system_path,
            native_vault::select_import_files,
            native_vault::import_file_bytes,
            native_vault::import_selected_files,
            native_vault::set_vault,
            native_vault::read_note,
            native_vault::save_note,
            native_vault::save_note_bytes,
            native_vault::vault_tree,
            native_vault::create_note,
            native_vault::current_vault,
            native_vault::vault_history,
            native_vault::forget_vault,
            native_vault::watch_vault,
            native_vault::vault_metadata,
            native_vault::vault_exists,
            native_vault::vault_mutation,
            native_vault::rename_vault_entry,
            native_vault::trash_file,
            native_vault::rename_vault_path,
            native_vault::vault_data_read,
            native_vault::vault_data_write,
            native_vault::vault_data_list,
            native_vault::vault_data_delete,
            native_vault::model_cache_read,
            native_vault::model_cache_write,
            native_vault::save_attachment,
            network::data_fetch,
            network::network_request,
            network::ollama_request,
            network::thought_model_build,
            network::thought_model_status,
            network::thought_model_themes,
            network::thought_model_query,
            network::thought_model_clear,
            network::thought_model_health,
            google_drive::drive_status,
            google_drive::drive_cached_pdf,
            google_drive::drive_preview_pdf,
            google_drive::drive_cached_preview_file,
            google_drive::drive_preview_file,
            google_drive::drive_connect,
            google_drive::drive_cancel_connect,
            google_drive::drive_disconnect,
            google_drive::drive_search,
            google_drive::drive_get_resource,
            mcp::mcp_list,
            mcp::mcp_list_enabled_tools,
            mcp::mcp_list_activity,
            mcp::mcp_clear_activity,
            mcp::mcp_save,
            mcp::mcp_remove,
            mcp::mcp_set_enabled,
            mcp::mcp_connect,
            mcp::mcp_reconnect,
            mcp::mcp_revoke_trust,
            mcp::mcp_disconnect,
            mcp::mcp_run_tool,
        ])
        .setup(|app| {
            #[cfg(target_os = "linux")]
            if let Some(window) = app.get_webview_window("main") {
                window.with_webview(|webview| {
                    let view = webview.inner();
                    linux_rendering::configure_memory_cache(&view);
                    linux_rendering::follow_display_refresh_rate(&view);
                })?;
            }
            #[cfg(target_os = "macos")]
            {
                let menu = build_macos_menu(app)?;
                app.set_menu(menu)?;
            }
            let vault_state =
                native_vault::VaultState::load(app.handle()).map_err(std::io::Error::other)?;
            app.manage(vault_state);
            let drive_state =
                google_drive::GoogleDriveState::load(app.handle()).map_err(std::io::Error::other)?;
            app.manage(drive_state);
            let mcp_state =
                mcp::McpState::load(app.handle()).map_err(std::io::Error::other)?;
            app.manage(mcp_state);
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(drive) = app_handle.try_state::<google_drive::GoogleDriveState>() {
                tauri::async_runtime::block_on(drive.cancel_connect());
            }
            if let Some(mcp_state) = app_handle.try_state::<mcp::McpState>() {
                tauri::async_runtime::block_on(mcp_state.shutdown());
            }
        }
    });
}
