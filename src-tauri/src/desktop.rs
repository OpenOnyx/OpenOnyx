use crate::native_vault::{VaultState, resolve_inside_current_vault};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

fn validate_external_url(value: &str) -> Result<String, String> {
    let url = url::Url::parse(value).map_err(|_| "External URL must be absolute".to_string())?;
    if !matches!(url.scheme(), "http" | "https" | "mailto") {
        return Err("External URL protocol is not allowed".into());
    }
    Ok(url.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DialogFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDialogOptions {
    pub title: Option<String>,
    pub default_path: Option<String>,
    pub filters: Option<Vec<DialogFilter>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDialogResult {
    pub canceled: bool,
    pub file_path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPdfParams {
    pub html: String,
    pub paper_size: Option<String>,
    pub default_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPdfResult {
    pub canceled: bool,
    pub file_path: Option<String>,
}

#[tauri::command]
pub async fn system_path(app: AppHandle, name: String) -> Result<String, String> {
    let path = match name.as_str() {
        "home" => app.path().home_dir(),
        "userData" => app.path().app_data_dir(),
        "appData" => app.path().app_config_dir(),
        "temp" => app.path().temp_dir(),
        "documents" => app.path().document_dir(),
        "downloads" => app.path().download_dir(),
        "desktop" => app.path().desktop_dir(),
        _ => return Err("Unsupported system path".into()),
    }
    .map_err(|error| error.to_string())?;
    path.into_os_string()
        .into_string()
        .map_err(|_| "System path is not valid Unicode".into())
}

#[tauri::command]
pub async fn show_save_dialog(
    app: AppHandle,
    options: SaveDialogOptions,
) -> Result<SaveDialogResult, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app.dialog().file();
        if let Some(title) = options.title.as_deref().filter(|s| !s.is_empty()) {
            builder = builder.set_title(title);
        }
        if let Some(default_path) = options.default_path.as_deref().filter(|s| !s.is_empty()) {
            let p = PathBuf::from(default_path);
            if let Some(parent) = p.parent().filter(|parent| !parent.as_os_str().is_empty()) {
                if parent.is_dir() {
                    builder = builder.set_directory(parent);
                }
            }
            if let Some(file_name) = p.file_name().and_then(|s| s.to_str()) {
                builder = builder.set_file_name(file_name);
            }
        }
        if let Some(filters) = options.filters {
            for filter in filters {
                let ext_refs: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
                if !ext_refs.is_empty() {
                    builder = builder.add_filter(&filter.name, &ext_refs);
                }
            }
        }
        builder.blocking_save_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    match picked {
        Some(file) => {
            let path = file.into_path().map_err(|e| e.to_string())?;
            let path_str = path
                .into_os_string()
                .into_string()
                .map_err(|_| "Selected path is not valid Unicode".to_string())?;
            Ok(SaveDialogResult {
                canceled: false,
                file_path: Some(path_str),
            })
        }
        None => Ok(SaveDialogResult {
            canceled: true,
            file_path: None,
        }),
    }
}

#[tauri::command]
pub async fn open_path(
    app: AppHandle,
    target_path: String,
    state: State<'_, VaultState>,
) -> Result<String, String> {
    let resolved = resolve_inside_current_vault(&state, &target_path)?;
    match app
        .opener()
        .open_path(resolved.to_string_lossy().into_owned(), None::<&str>)
    {
        Ok(()) => Ok(String::new()),
        Err(err) => Ok(err.to_string()),
    }
}

#[tauri::command]
pub async fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    app.opener()
        .open_url(validate_external_url(&url)?, None::<&str>)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn show_item_in_folder(
    app: AppHandle,
    target_path: String,
    state: State<'_, VaultState>,
) -> Result<(), String> {
    let resolved = resolve_inside_current_vault(&state, &target_path)?;
    app.opener()
        .reveal_item_in_dir(resolved)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn start_file_drag(
    app: AppHandle,
    relative_path: String,
    state: State<'_, VaultState>,
) -> Result<(), String> {
    let lower = relative_path.to_ascii_lowercase();
    if !(lower.ends_with(".md") || lower.ends_with(".canvas") || lower.ends_with(".pdf")) {
        return Err("Unsupported file drag".into());
    }
    let resolved = resolve_inside_current_vault(&state, &relative_path)?;
    if !resolved.is_file() {
        return Err("Only files can be dragged out".into());
    }

    #[cfg(target_os = "linux")]
    {
        let file_uri = url::Url::from_file_path(&resolved)
            .map_err(|_| "Could not encode dragged file path".to_string())?
            .to_string();
        let app_for_main = app.clone();
        app.run_on_main_thread(move || {
            use gtk::prelude::*;
            use std::cell::RefCell;
            use std::rc::Rc;

            let Some(window) = app_for_main.get_webview_window("main") else {
                return;
            };
            let _ = window.with_webview(move |webview| {
                let widget: gtk::Widget = webview.inner().upcast();
                let uri = file_uri.clone();
                let get_id: Rc<RefCell<Option<gtk::glib::SignalHandlerId>>> =
                    Rc::new(RefCell::new(None));
                let end_id: Rc<RefCell<Option<gtk::glib::SignalHandlerId>>> =
                    Rc::new(RefCell::new(None));

                let handler_id = widget.connect_drag_data_get(move |_, _, selection, _, _| {
                    selection.set_uris(&[uri.as_str()]);
                });
                *get_id.borrow_mut() = Some(handler_id);

                let get_id_clone = get_id.clone();
                let end_id_clone = end_id.clone();
                let end_handler = widget.connect_drag_end(move |w, _| {
                    if let Some(id) = get_id_clone.borrow_mut().take() {
                        w.disconnect(id);
                    }
                    if let Some(id) = end_id_clone.borrow_mut().take() {
                        w.disconnect(id);
                    }
                });
                *end_id.borrow_mut() = Some(end_handler);

                let targets = gtk::TargetList::new(&[]);
                targets.add_uri_targets(0);
                let _ = widget.drag_begin_with_coordinates(
                    &targets,
                    gtk::gdk::DragAction::COPY,
                    1,
                    None,
                    -1,
                    -1,
                );
            });
        })
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, resolved);
        Err("Native file drag-out is only supported on Linux currently".into())
    }
}

#[tauri::command]
pub async fn clipboard_write(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard()
        .write_text(text)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn clipboard_read(app: AppHandle) -> Result<String, String> {
    app.clipboard()
        .read_text()
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn export_markdown_pdf(
    app: AppHandle,
    params: ExportPdfParams,
) -> Result<ExportPdfResult, String> {
    if params.html.is_empty() {
        return Err("No PDF HTML was provided.".into());
    }

    let save_result = show_save_dialog(
        app.clone(),
        SaveDialogOptions {
            title: Some("Export to PDF".into()),
            default_path: Some(params.default_path.unwrap_or_else(|| "Untitled.pdf".into())),
            filters: Some(vec![DialogFilter {
                name: "PDF".into(),
                extensions: vec!["pdf".into()],
            }]),
        },
    )
    .await?;

    let Some(output_path) = save_result.file_path else {
        return Ok(ExportPdfResult {
            canceled: true,
            file_path: None,
        });
    };

    let temp_html_path = std::env::temp_dir().join(format!(
        "openonyx-export-{}-{}.html",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    ));
    std::fs::write(&temp_html_path, params.html.as_bytes()).map_err(|e| e.to_string())?;

    let html_uri = url::Url::from_file_path(&temp_html_path)
        .map_err(|_| "Invalid temporary HTML path".to_string())?
        .to_string();
    let pdf_uri = url::Url::from_file_path(PathBuf::from(&output_path))
        .map_err(|_| "Invalid PDF output path".to_string())?
        .to_string();

    let export_result: Result<(), String> = {
        #[cfg(target_os = "linux")]
        {
            print_html_to_pdf_linux(&app, html_uri, pdf_uri, params.paper_size.as_deref() == Some("A4")).await
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = (&app, html_uri, pdf_uri);
            Err("PDF export is currently only supported on Linux WebKitGTK".into())
        }
    };

    let _ = std::fs::remove_file(&temp_html_path);
    export_result?;

    Ok(ExportPdfResult {
        canceled: false,
        file_path: Some(output_path),
    })
}

#[cfg(target_os = "linux")]
async fn print_html_to_pdf_linux(
    app: &AppHandle,
    html_uri: String,
    pdf_uri: String,
    a4: bool,
) -> Result<(), String> {
    use gtk::prelude::*;
    use std::cell::RefCell;
    use std::rc::Rc;
    use webkit2gtk::{LoadEvent, PrintOperation, PrintOperationExt, SettingsExt, WebView, WebViewExt};

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();

    app.run_on_main_thread(move || {
        let tx_slot = Rc::new(RefCell::new(Some(tx)));
        let offscreen = gtk::OffscreenWindow::new();
        let (width, height) = if a4 { (794, 1123) } else { (816, 1056) };
        offscreen.set_default_size(width, height);
        let webview = WebView::new();
        if let Some(settings) = WebViewExt::settings(&webview) {
            settings.set_allow_file_access_from_file_urls(true);
            settings.set_allow_universal_access_from_file_urls(true);
        }
        offscreen.add(&webview);
        offscreen.show_all();

        let holder: Rc<RefCell<Option<(gtk::OffscreenWindow, WebView)>>> =
            Rc::new(RefCell::new(Some((offscreen, webview.clone()))));
        let started = Rc::new(RefCell::new(false));
        let tx_load = tx_slot.clone();
        let holder_load = holder.clone();
        let pdf_uri_clone = pdf_uri.clone();

        webview.connect_load_changed(move |view, event| {
            if event != LoadEvent::Finished {
                return;
            }
            if *started.borrow() {
                return;
            }
            *started.borrow_mut() = true;

            let view_for_print = view.clone();
            let tx_js = tx_load.clone();
            let holder_js = holder_load.clone();
            let pdf_uri_js = pdf_uri_clone.clone();

            let script = r#"
                Promise.all([
                    document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve(),
                    Promise.all(Array.from(document.images).map((img) => {
                        if (img.complete) return Promise.resolve();
                        return new Promise((resolve) => {
                            img.onload = resolve;
                            img.onerror = resolve;
                        });
                    }))
                ])
            "#;

            view.evaluate_javascript(script, None, None, None::<&gtk::gio::Cancellable>, move |_| {
                let op = PrintOperation::new(&view_for_print);
                let settings = gtk::PrintSettings::new();
                settings.set_printer("Print to File");
                settings.set(
                    gtk::PRINT_SETTINGS_OUTPUT_FILE_FORMAT.as_str(),
                    Some("pdf"),
                );
                settings.set(
                    gtk::PRINT_SETTINGS_OUTPUT_URI.as_str(),
                    Some(pdf_uri_js.as_str()),
                );
                op.set_print_settings(&settings);

                let page_setup = gtk::PageSetup::new();
                let paper = if a4 { "iso_a4" } else { "na_letter" };
                page_setup.set_paper_size(&gtk::PaperSize::new(Some(paper)));
                op.set_page_setup(&page_setup);

                let tx_done = tx_js.clone();
                let holder_done = holder_js.clone();
                op.connect_finished(move |_| {
                    if let Some(tx) = tx_done.borrow_mut().take() {
                        let _ = tx.send(Ok(()));
                    }
                    let _ = holder_done.borrow_mut().take();
                });

                let tx_fail = tx_js.clone();
                let holder_fail = holder_js.clone();
                op.connect_failed(move |_, err| {
                    if let Some(tx) = tx_fail.borrow_mut().take() {
                        let _ = tx.send(Err(err.message().to_string()));
                    }
                    let _ = holder_fail.borrow_mut().take();
                });

                op.print();
            });
        });

        webview.load_uri(&html_uri);
    })
    .map_err(|e| e.to_string())?;

    tokio::time::timeout(std::time::Duration::from_secs(30), rx)
        .await
        .map_err(|_| "Timed out while exporting PDF".to_string())?
        .map_err(|_| "PDF export channel closed unexpectedly".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn external_urls_only_allow_safe_schemes() {
        assert!(validate_external_url("https://example.org/a").is_ok());
        assert!(validate_external_url("mailto:hello@example.org").is_ok());
        assert!(validate_external_url("file:///etc/passwd").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("/relative").is_err());
    }
}
