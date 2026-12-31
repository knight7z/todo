mod models;
mod storage;
mod updater;
mod window_mgr;

use models::{AppSnapshot, ImportPreview, OrbPosition, SettingsData, TodosData};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;
use window_mgr::{
    default_orb_position, ensure_orb_positioned, open_card_window, position_card_window,
    raise_orb_above_card, request_close_card_window, set_orb_guide_expanded, snap_and_save_orb,
    AppRuntimeState, CARD_DEFAULT_H, ORB_GUIDE_EXTRA_H, ORB_GUIDE_EXTRA_W, ORB_WIN_SIZE,
};

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn build_snapshot(state: &AppRuntimeState) -> AppSnapshot {
    AppSnapshot {
        todos: state.todos.lock().unwrap().clone(),
        settings: state.settings.lock().unwrap().clone(),
        data_dir: state
            .data_dir
            .lock()
            .unwrap()
            .to_string_lossy()
            .to_string(),
        is_portable: *state.is_portable.lock().unwrap(),
        todos_load_error: state.todos_load_error.lock().unwrap().clone(),
        settings_load_error: state.settings_load_error.lock().unwrap().clone(),
    }
}

#[tauri::command]
fn get_snapshot(state: State<'_, AppRuntimeState>) -> AppSnapshot {
    build_snapshot(&state)
}

#[tauri::command]
fn retry_load_snapshot_cmd(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
) -> AppSnapshot {
    let snapshot = {
        let _io = state.io_lock.lock().unwrap();
        let dir = state.data_dir.lock().unwrap().clone();
        let (todos, todos_err) = storage::load_todos(&dir);
        if todos_err.is_none() {
            storage::maybe_write_daily_backup(&dir, &todos);
        }
        let (mut settings, settings_err) = storage::load_settings(&dir);

        if settings_err.is_none() {
            if let Ok(enabled) = app.autolaunch().is_enabled() {
                if settings.auto_start != enabled {
                    settings.auto_start = enabled;
                    if let Err(e) = storage::save_settings(&dir, &settings) {
                        eprintln!("校准开机自启设置失败: {e}");
                    }
                }
            }
        }

        *state.todos.lock().unwrap() = todos;
        *state.todos_load_error.lock().unwrap() = todos_err;
        *state.settings.lock().unwrap() = settings;
        *state.settings_load_error.lock().unwrap() = settings_err;

        build_snapshot(&state)
    };
    let _ = app.emit("app:snapshot-updated", &snapshot);
    snapshot
}

#[tauri::command]
fn save_todos_cmd(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    todos: TodosData,
) -> Result<(), String> {
    let saved = {
        let _io = state.io_lock.lock().unwrap();
        if state.todos_load_error.lock().unwrap().is_some() {
            return Err("数据加载异常，已暂停保存以防覆盖原有文件".to_string());
        }
        let dir = state.data_dir.lock().unwrap().clone();
        storage::save_todos(&dir, &todos)?;
        *state.todos.lock().unwrap() = todos.clone();
        todos
    };
    let _ = app.emit("app:todos-updated", &saved);
    Ok(())
}

#[tauri::command]
fn update_settings_cmd(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    settings: SettingsData,
) -> Result<SettingsData, String> {
    let saved = {
        let _io = state.io_lock.lock().unwrap();
        if state.settings_load_error.lock().unwrap().is_some() {
            return Err("设置加载异常，已暂停保存以防覆盖原有设置".to_string());
        }
        let prev_autostart = state.settings.lock().unwrap().auto_start;
        if settings.auto_start != prev_autostart {
            let al = app.autolaunch();
            if settings.auto_start {
                al.enable().map_err(|e| format!("开启开机自启失败: {e}"))?;
            } else {
                let _ = al.disable();
            }
        }

        let dir = state.data_dir.lock().unwrap().clone();
        storage::save_settings(&dir, &settings)?;
        *state.settings.lock().unwrap() = settings.clone();
        settings
    };
    let _ = app.emit("app:settings-updated", &saved);
    Ok(saved)
}

#[tauri::command]
fn set_custom_data_dir_cmd(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    new_dir: Option<String>,
) -> Result<AppSnapshot, String> {
    let snapshot = {
        let _io = state.io_lock.lock().unwrap();
        let cur_todos = state.todos.lock().unwrap().clone();
        let cur_settings = state.settings.lock().unwrap().clone();
        let cur_todos_err = state.todos_load_error.lock().unwrap().clone();
        let (paths, next_todos, next_todos_err, next_settings, next_settings_err) =
            storage::set_custom_data_dir(
                &app,
                new_dir,
                &cur_todos,
                &cur_settings,
                cur_todos_err.as_deref(),
            )?;

        *state.data_dir.lock().unwrap() = paths.data_dir.clone();
        *state.is_portable.lock().unwrap() = paths.is_portable;
        *state.todos.lock().unwrap() = next_todos.clone();
        *state.todos_load_error.lock().unwrap() = next_todos_err.clone();
        *state.settings.lock().unwrap() = next_settings.clone();
        *state.settings_load_error.lock().unwrap() = next_settings_err.clone();

        AppSnapshot {
            todos: next_todos,
            settings: next_settings,
            data_dir: paths.data_dir.to_string_lossy().to_string(),
            is_portable: paths.is_portable,
            todos_load_error: next_todos_err,
            settings_load_error: next_settings_err,
        }
    };
    let _ = app.emit("app:snapshot-updated", &snapshot);
    Ok(snapshot)
}

#[tauri::command]
fn preview_import_json_cmd(path: String) -> Result<ImportPreview, String> {
    storage::preview_import_file(&PathBuf::from(path))
}

#[tauri::command]
fn apply_import_json_cmd(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    path: String,
    mode: String,
) -> Result<TodosData, String> {
    let (saved, snapshot_after_clear) = {
        let _io = state.io_lock.lock().unwrap();
        let had_load_err = state.todos_load_error.lock().unwrap().is_some();
        if mode != "overwrite" && had_load_err {
            return Err("数据加载异常，已暂停合并导入以防覆盖原有文件".to_string());
        }
        let cur = state.todos.lock().unwrap().clone();
        let next = storage::import_todos_file(&PathBuf::from(path), &mode, &cur)?;
        let dir = state.data_dir.lock().unwrap().clone();
        if mode == "overwrite" {
            storage::write_before_import_backup(&dir);
        }
        storage::save_todos(&dir, &next)?;
        *state.todos.lock().unwrap() = next.clone();
        let snap = if mode == "overwrite" && had_load_err {
            *state.todos_load_error.lock().unwrap() = None;
            Some(build_snapshot(&state))
        } else {
            None
        };
        (next, snap)
    };
    let _ = app.emit("app:todos-updated", &saved);
    if let Some(snap) = snapshot_after_clear {
        let _ = app.emit("app:snapshot-updated", &snap);
    }
    Ok(saved)
}

#[tauri::command]
fn apply_import_todos_cmd(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    data: TodosData,
    mode: String,
    dedup_by_text: Option<bool>,
) -> Result<TodosData, String> {
    if mode != "overwrite" && mode != "merge" {
        return Err(format!("不支持的导入模式: {mode}"));
    }
    let (saved, snapshot_after_clear) = {
        let _io = state.io_lock.lock().unwrap();
        let had_load_err = state.todos_load_error.lock().unwrap().is_some();
        if mode != "overwrite" && had_load_err {
            return Err("数据加载异常，已暂停合并导入以防覆盖原有文件".to_string());
        }
        let next = if mode == "overwrite" {
            data
        } else {
            let cur = state.todos.lock().unwrap().clone();
            storage::merge_todos_data(&cur, &data, dedup_by_text.unwrap_or(false))
        };
        let dir = state.data_dir.lock().unwrap().clone();
        if mode == "overwrite" {
            storage::write_before_import_backup(&dir);
        }
        storage::save_todos(&dir, &next)?;
        *state.todos.lock().unwrap() = next.clone();
        let snap = if mode == "overwrite" && had_load_err {
            *state.todos_load_error.lock().unwrap() = None;
            Some(build_snapshot(&state))
        } else {
            None
        };
        (next, snap)
    };
    let _ = app.emit("app:todos-updated", &saved);
    if let Some(snap) = snapshot_after_clear {
        let _ = app.emit("app:snapshot-updated", &snap);
    }
    Ok(saved)
}

#[tauri::command]
fn read_text_file_cmd(path: String) -> Result<String, String> {
    storage::read_text_file(&PathBuf::from(&path))
}

#[tauri::command]
fn write_text_file_cmd(path: String, content: String) -> Result<(), String> {
    storage::atomic_write_text(&PathBuf::from(&path), &content)
}

#[tauri::command]
fn set_dialog_busy(state: State<'_, AppRuntimeState>, busy: bool) {
    if busy {
        state.suppress_blur_depth.fetch_add(1, Ordering::SeqCst);
    } else {
        let _ = state
            .suppress_blur_depth
            .try_update(Ordering::SeqCst, Ordering::SeqCst, |v| Some(v.saturating_sub(1)));
    }
}

#[tauri::command]
fn toggle_card_from_orb(app: AppHandle, state: State<'_, AppRuntimeState>) {
    state
        .last_orb_toggle_ms
        .store(now_epoch_ms(), Ordering::SeqCst);
    if state.card_open.load(Ordering::SeqCst) {
        request_close_card_window(&app, &state);
    } else {
        open_card_window(&app, &state, false);
    }
}

#[tauri::command]
fn open_card_cmd(app: AppHandle, state: State<'_, AppRuntimeState>, open_settings: bool) {
    open_card_window(&app, &state, open_settings);
}

#[tauri::command]
fn request_close_card_cmd(app: AppHandle, state: State<'_, AppRuntimeState>) {
    request_close_card_window(&app, &state);
}

#[tauri::command]
fn finish_hide_card_cmd(app: AppHandle, state: State<'_, AppRuntimeState>, seq: u64) {
    if state.close_seq.load(Ordering::SeqCst) == seq && !state.card_open.load(Ordering::SeqCst) {
        if let Some(card) = app.get_webview_window("card") {
            let _ = card.hide();
        }
    }
}

#[tauri::command]
fn set_card_pinned_cmd(state: State<'_, AppRuntimeState>, pinned: bool) {
    state.card_pinned.store(pinned, Ordering::SeqCst);
}

#[tauri::command]
fn resize_card_height_cmd(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    height: f64,
) -> Option<models::CardLayoutInfo> {
    let orb_pos = ensure_orb_positioned(&app, &state);
    position_card_window(&app, &state, &orb_pos, Some(height), true)
}

#[tauri::command]
fn get_orb_position_cmd(app: AppHandle, state: State<'_, AppRuntimeState>) -> OrbPosition {
    ensure_orb_positioned(&app, &state)
}

#[tauri::command]
fn set_orb_guide_expanded_cmd(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    expanded: bool,
) {
    set_orb_guide_expanded(&app, &state, expanded);
}

#[tauri::command]
fn move_orb_live_cmd(app: AppHandle, state: State<'_, AppRuntimeState>, x: f64, y: f64) {
    let pos = OrbPosition { x, y, edge: None };
    let expanded = state.orb_guide_expanded.load(Ordering::SeqCst);
    if let Some(orb) = app.get_webview_window("orb") {
        let scale = app
            .available_monitors()
            .ok()
            .and_then(|monitors| {
                monitors
                    .iter()
                    .find(|m| {
                        let p = m.position();
                        let s = m.size();
                        let cx = x + 48.0;
                        let cy = y + 48.0;
                        cx >= p.x as f64
                            && cx <= (p.x + s.width as i32) as f64
                            && cy >= p.y as f64
                            && cy <= (p.y + s.height as i32) as f64
                    })
                    .map(|m| m.scale_factor().max(1.0))
            })
            .unwrap_or(1.0);
        if expanded {
            let is_left = state
                .settings
                .lock()
                .unwrap()
                .orb_position
                .as_ref()
                .and_then(|p| p.edge.as_deref())
                == Some("left");
            let win_w = ((ORB_WIN_SIZE + ORB_GUIDE_EXTRA_W) * scale).round() as u32;
            let win_h = ((ORB_WIN_SIZE + ORB_GUIDE_EXTRA_H) * scale).round() as u32;
            let actual_x = if is_left {
                x
            } else {
                x - ORB_GUIDE_EXTRA_W * scale
            };
            let _ = orb.set_size(tauri::PhysicalSize::new(win_w, win_h));
            let _ = orb.set_position(tauri::PhysicalPosition::new(
                actual_x.round() as i32,
                (y - ORB_GUIDE_EXTRA_H * scale).round() as i32,
            ));
        } else {
            let win_size = (ORB_WIN_SIZE * scale).round() as u32;
            let _ = orb.set_size(tauri::PhysicalSize::new(win_size, win_size));
            let _ = orb.set_position(tauri::PhysicalPosition::new(x.round() as i32, y.round() as i32));
        }
    }
    if state.card_open.load(Ordering::SeqCst) {
        if let Some(layout) = position_card_window(&app, &state, &pos, None, false) {
            let _ = app.emit("card:reposition", serde_json::json!({ "layout": layout }));
        }
    }
}

#[tauri::command]
fn finish_orb_drag_cmd(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    x: f64,
    y: f64,
) -> OrbPosition {
    snap_and_save_orb(&app, &state, x, y)
}

#[tauri::command]
fn reset_orb_position_cmd(app: AppHandle, state: State<'_, AppRuntimeState>) -> OrbPosition {
    reset_orb_inner(&app, &state)
}

fn reset_orb_inner(app: &AppHandle, state: &AppRuntimeState) -> OrbPosition {
    let pos = default_orb_position(app);
    let updated_settings = {
        let _io = state.io_lock.lock().unwrap();
        let mut settings = state.settings.lock().unwrap();
        settings.orb_position = Some(pos.clone());
        if state.settings_load_error.lock().unwrap().is_none() {
            let dir = state.data_dir.lock().unwrap().clone();
            if let Err(e) = storage::save_settings(&dir, &settings) {
                eprintln!("保存重置悬浮球位置失败: {e}");
            }
        }
        settings.clone()
    };
    let _ = app.emit("app:settings-updated", &updated_settings);
    let final_pos = ensure_orb_positioned(app, state);
    if let Some(orb) = app.get_webview_window("orb") {
        let _ = orb.show();
        let _ = orb.set_always_on_top(true);
    }
    state.orb_visible.store(true, Ordering::SeqCst);
    if state.card_open.load(Ordering::SeqCst) {
        if let Some(layout) = position_card_window(app, state, &final_pos, None, false) {
            let _ = app.emit("card:reposition", serde_json::json!({ "layout": layout }));
        }
    }
    let _ = app.emit("orb:visibility", serde_json::json!({ "visible": true }));
    let _ = app.emit("orb:position-updated", &final_pos);
    final_pos
}

#[tauri::command]
fn trigger_orb_celebrate_cmd(app: AppHandle) {
    let _ = app.emit("orb:celebrate", ());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let state = app.state::<AppRuntimeState>();
            open_card_window(app, &state, false);
        }))
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name("Todo")
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            updater::cleanup_old_exe_backup();
            let paths = storage::resolve_data_dir(app.handle())?;
            if let Err(e) = std::fs::create_dir_all(&paths.data_dir) {
                eprintln!("创建数据目录失败 ({}): {e}", paths.data_dir.display());
            }
            let (todos, todos_load_error) = storage::load_todos(&paths.data_dir);
            if todos_load_error.is_none() {
                storage::maybe_write_daily_backup(&paths.data_dir, &todos);
            }
            let (settings, settings_load_error) = storage::load_settings(&paths.data_dir);

            let initial_guide_expanded = !settings.seen_start_guide;
            let runtime = AppRuntimeState {
                data_dir: Mutex::new(paths.data_dir.clone()),
                is_portable: Mutex::new(paths.is_portable),
                io_lock: Mutex::new(()),
                todos: Mutex::new(todos),
                todos_load_error: Mutex::new(todos_load_error),
                settings: Mutex::new(settings),
                settings_load_error: Mutex::new(settings_load_error),
                card_open: AtomicBool::new(false),
                card_pinned: AtomicBool::new(false),
                orb_visible: AtomicBool::new(true),
                orb_guide_expanded: AtomicBool::new(initial_guide_expanded),
                suppress_blur_depth: AtomicUsize::new(0),
                close_seq: AtomicU64::new(0),
                last_orb_toggle_ms: AtomicU64::new(0),
                last_card_h: Mutex::new(CARD_DEFAULT_H),
                last_card_top_y: Mutex::new(None),
            };
            // Register managed state as early as possible so early WebView2 IPC calls never miss it
            app.manage(runtime);
            app.manage(updater::UpdateState::default());

            let state = app.state::<AppRuntimeState>();
            {
                let _io = state.io_lock.lock().unwrap();
                if state.settings_load_error.lock().unwrap().is_none() {
                    if let Ok(enabled) = app.autolaunch().is_enabled() {
                        let mut settings_guard = state.settings.lock().unwrap();
                        if settings_guard.auto_start != enabled {
                            settings_guard.auto_start = enabled;
                            if let Err(e) = storage::save_settings(&paths.data_dir, &settings_guard)
                            {
                                eprintln!("校准开机自启设置失败: {e}");
                            }
                        }
                    }
                }
            }

            // Position orb silently on startup (do not auto-open card)
            let pos = ensure_orb_positioned(app.handle(), &state);
            let initial_snapshot = build_snapshot(&state);
            let _ = app.emit("app:snapshot-updated", &initial_snapshot);
            let _ = app.emit("orb:position-updated", &pos);

            // Ensure card stays hidden on startup
            if let Some(card) = app.get_webview_window("card") {
                let _ = card.hide();
            }

            // Build system tray
            let toggle_orb_item =
                MenuItemBuilder::with_id("toggle_orb", "显示 / 隐藏悬浮球").build(app)?;
            let open_card_item =
                MenuItemBuilder::with_id("open_card", "展开待办卡片").build(app)?;
            let reset_orb_item =
                MenuItemBuilder::with_id("reset_orb", "重置悬浮球位置").build(app)?;
            let settings_item = MenuItemBuilder::with_id("settings", "设置").build(app)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "退出 Todo").build(app)?;

            let tray_menu = MenuBuilder::new(app)
                .items(&[
                    &open_card_item,
                    &toggle_orb_item,
                    &reset_orb_item,
                    &settings_item,
                    &sep,
                    &quit_item,
                ])
                .build()?;

            let mut tray_builder = TrayIconBuilder::with_id("todo-tray")
                .tooltip("Todo")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| {
                    let state = app.state::<AppRuntimeState>();
                    match event.id().as_ref() {
                        "open_card" => {
                            open_card_window(app, &state, false);
                        }
                        "toggle_orb" => {
                            let currently_visible = state.orb_visible.load(Ordering::SeqCst);
                            if currently_visible {
                                if state.card_open.load(Ordering::SeqCst) {
                                    request_close_card_window(app, &state);
                                }
                                if let Some(orb) = app.get_webview_window("orb") {
                                    let _ = orb.hide();
                                }
                                state.orb_visible.store(false, Ordering::SeqCst);
                                let _ = app.emit(
                                    "orb:visibility",
                                    serde_json::json!({ "visible": false }),
                                );
                            } else {
                                let _ = ensure_orb_positioned(app, &state);
                                if let Some(orb) = app.get_webview_window("orb") {
                                    let _ = orb.show();
                                    let _ = orb.set_always_on_top(true);
                                }
                                state.orb_visible.store(true, Ordering::SeqCst);
                                let _ = app.emit(
                                    "orb:visibility",
                                    serde_json::json!({ "visible": true }),
                                );
                            }
                        }
                        "reset_orb" => {
                            reset_orb_inner(app, &state);
                        }
                        "settings" => {
                            open_card_window(app, &state, true);
                        }
                        "quit" => {
                            app.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        let state = app.state::<AppRuntimeState>();
                        open_card_window(app, &state, false);
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "card" {
                if let WindowEvent::Focused(true) = event {
                    let app = window.app_handle().clone();
                    let state = app.state::<AppRuntimeState>();
                    if state.orb_guide_expanded.load(Ordering::SeqCst) {
                        raise_orb_above_card(&app);
                    }
                } else if let WindowEvent::Focused(false) = event {
                    let app = window.app_handle().clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(80));
                        let state = app.state::<AppRuntimeState>();
                        if !state.card_open.load(Ordering::SeqCst)
                            || state.card_pinned.load(Ordering::SeqCst)
                            || state.suppress_blur_depth.load(Ordering::SeqCst) > 0
                        {
                            return;
                        }
                        let recent_orb_click = now_epoch_ms()
                            .saturating_sub(state.last_orb_toggle_ms.load(Ordering::SeqCst))
                            < 220;
                        if recent_orb_click {
                            return;
                        }
                        let card_focused = app
                            .get_webview_window("card")
                            .and_then(|w| w.is_focused().ok())
                            .unwrap_or(false);
                        let orb_focused = app
                            .get_webview_window("orb")
                            .and_then(|w| w.is_focused().ok())
                            .unwrap_or(false);
                        if !card_focused && !orb_focused {
                            request_close_card_window(&app, &state);
                        }
                    });
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_snapshot,
            retry_load_snapshot_cmd,
            save_todos_cmd,
            update_settings_cmd,
            set_custom_data_dir_cmd,
            preview_import_json_cmd,
            apply_import_json_cmd,
            apply_import_todos_cmd,
            read_text_file_cmd,
            write_text_file_cmd,
            set_dialog_busy,
            toggle_card_from_orb,
            open_card_cmd,
            request_close_card_cmd,
            finish_hide_card_cmd,
            set_card_pinned_cmd,
            resize_card_height_cmd,
            get_orb_position_cmd,
            set_orb_guide_expanded_cmd,
            move_orb_live_cmd,
            finish_orb_drag_cmd,
            reset_orb_position_cmd,
            trigger_orb_celebrate_cmd,
            updater::get_app_version_cmd,
            updater::check_update_cmd,
            updater::download_update_cmd,
            updater::install_and_restart_cmd,
            updater::open_release_page_cmd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Todo application");
}
