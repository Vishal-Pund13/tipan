#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod notes;
use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{ipc::{InvokeBody, Request, Response}, AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

struct Root(Mutex<PathBuf>);
type Res<T> = Result<T, String>;
impl Root { fn get(&self) -> PathBuf { self.0.lock().unwrap().clone() } }

fn header(r: &Request, k: &str) -> Res<String> {
    let v = r.headers().get(k).and_then(|v| v.to_str().ok()).ok_or("missing header")?;
    Ok(percent_encoding::percent_decode_str(v).decode_utf8().map_err(|e| e.to_string())?.into_owned())
}
fn body<'a>(r: &'a Request) -> Res<&'a [u8]> { match r.body() { InvokeBody::Raw(b) => Ok(b), _ => Err("expected bytes".into()) } }
fn config(app: &AppHandle) -> Res<PathBuf> { Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("root.txt")) }

#[tauri::command(async)] fn list(r: State<Root>) -> Res<notes::Listing> { notes::list(&r.get()) }
#[tauri::command(async)] fn read(r: State<Root>, path: String) -> Res<String> { notes::read(&r.get(), &path) }
#[tauri::command(async)] fn write(r: State<Root>, path: String, text: String, expected: Option<u64>) -> Res<u64> { notes::write(&r.get(), &path, &text, expected) }
#[tauri::command(async)] fn move_note(r: State<Root>, from: String, to: String) -> Res<()> { notes::move_note(&r.get(), &from, &to) }
#[tauri::command(async)] fn remove(r: State<Root>, path: String) -> Res<()> { notes::remove(&r.get(), &path) }
#[tauri::command(async)] fn add_folder(r: State<Root>, path: String) -> Res<()> { notes::add_folder(&r.get(), &path) }
#[tauri::command(async)] fn remove_folder(r: State<Root>, path: String) -> Res<()> { notes::remove_folder(&r.get(), &path) }
#[tauri::command(async)] fn rename_folder(r: State<Root>, from: String, to: String) -> Res<()> { notes::rename_folder(&r.get(), &from, &to) }
#[tauri::command(async)] fn read_meta(r: State<Root>) -> String { notes::read_meta(&r.get()) }
#[tauri::command(async)] fn write_meta(r: State<Root>, text: String) -> Res<()> { notes::write_meta(&r.get(), &text) }
#[tauri::command(async)] fn read_image(r: State<Root>, path: String) -> Res<Response> { notes::read_image(&r.get(), &path).map(Response::new) }
#[tauri::command(async)] fn save_image(r: State<Root>, request: Request) -> Res<()> { notes::save_image(&r.get(), &header(&request, "name")?, body(&request)?) }
#[tauri::command(async)] fn export_file(request: Request) -> Res<()> {
    let p = PathBuf::from(header(&request, "path")?);
    if !p.extension().and_then(|e| e.to_str()).is_some_and(|e| ["md", "html", "zip"].contains(&e)) { return Err("unsupported file type".into()) }
    fs::write(p, body(&request)?).map_err(|e| e.to_string())
}
#[tauri::command] fn root(r: State<Root>) -> String { r.get().display().to_string() }
#[tauri::command] fn open_root(app: AppHandle, r: State<Root>) -> Res<()> { app.opener().open_path(r.get().display().to_string(), None::<&str>).map_err(|e| e.to_string()) }
#[tauri::command] fn set_root(app: AppHandle, r: State<Root>, path: String) -> Res<()> {
    let p = PathBuf::from(&path);
    if !p.is_dir() { return Err("not a folder".into()) }
    let c = config(&app)?;
    fs::create_dir_all(c.parent().unwrap()).and_then(|_| fs::write(c, &path)).map_err(|e| e.to_string())?;
    *r.0.lock().unwrap() = p;
    Ok(())
}

/// Tint the Windows title bar to match the page. Windows 10 ignores the colours, which is fine.
#[tauri::command] fn titlebar(window: tauri::WebviewWindow, bg: String, fg: String, dark: bool) {
    #[cfg(windows)]
    {
        #[link(name = "dwmapi")]
        extern "system" { fn DwmSetWindowAttribute(hwnd: isize, attr: u32, value: *const u32, size: u32) -> i32; }
        // "#RRGGBB" to the 0x00BBGGRR that Windows expects.
        let colour = |s: &str| u32::from_str_radix(s.trim_start_matches('#'), 16).ok().filter(|_| s.len() == 7).map(|c| (c & 0xff) << 16 | (c & 0xff00) | c >> 16);
        if let Ok(h) = window.hwnd() {
            let set = |attr: u32, v: u32| unsafe { DwmSetWindowAttribute(h.0 as isize, attr, &v, 4); };
            set(20, dark as u32);
            if let Some(c) = colour(&bg) { set(35, c); set(34, c) }
            if let Some(c) = colour(&fg) { set(36, c) }
        }
    }
    #[cfg(not(windows))]
    let _ = (window, bg, fg, dark);
}

fn main() {
    let b = tauri::Builder::default();
    #[cfg(windows)]
    let b = b.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.set_focus(); }
    }));
    b.plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let h = app.handle();
            let saved = config(h).ok().and_then(|c| fs::read_to_string(c).ok()).map(|s| PathBuf::from(s.trim()));
            let root = match saved { Some(p) => p, None => h.path().document_dir().or_else(|_| h.path().home_dir())?.join("Tipan") };
            app.manage(Root(Mutex::new(root)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![list, read, write, move_note, remove, add_folder, remove_folder, rename_folder, titlebar, read_meta, write_meta, read_image, save_image, export_file, root, open_root, set_root])
        .run(tauri::generate_context!())
        .expect("Tipan could not start");
}
