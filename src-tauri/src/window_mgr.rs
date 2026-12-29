use crate::models::{CardLayoutInfo, OrbPosition};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewWindow};

pub const ORB_WIN_SIZE: f64 = 96.0;
pub const ORB_GUIDE_EXTRA_W: f64 = 84.0;
pub const ORB_GUIDE_EXTRA_H: f64 = 34.0;
pub const ORB_SIZE: f64 = 48.0;
pub const ORB_PAD: f64 = 24.0;
pub const ORB_EDGE_OVERHANG: f64 = 16.0;
pub const SNAP_THRESHOLD: f64 = 96.0;

pub const CARD_WIDTH: f64 = 352.0;
pub const CARD_PAD_X: f64 = 24.0;
pub const CARD_PAD_TOP: f64 = 18.0;
pub const CARD_PAD_BOT: f64 = 30.0;
pub const CARD_MAX_BODY_H: f64 = 500.0;
pub const CARD_DEFAULT_H: f64 = 216.0;
pub const CARD_GAP: f64 = 12.0;

pub struct AppRuntimeState {
    pub data_dir: Mutex<std::path::PathBuf>,
    pub is_portable: Mutex<bool>,
    pub io_lock: Mutex<()>,
    pub todos: Mutex<crate::models::TodosData>,
    pub todos_load_error: Mutex<Option<String>>,
    pub settings: Mutex<crate::models::SettingsData>,
    pub settings_load_error: Mutex<Option<String>>,
    pub card_open: AtomicBool,
    pub card_pinned: AtomicBool,
    pub orb_visible: AtomicBool,
    pub orb_guide_expanded: AtomicBool,
    pub suppress_blur_depth: AtomicUsize,
    pub close_seq: AtomicU64,
    pub last_orb_toggle_ms: AtomicU64,
    pub last_card_h: Mutex<f64>,
    pub last_card_top_y: Mutex<Option<f64>>,
}

#[derive(Clone, Copy)]
pub struct PhysWorkArea {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    scale: f64,
}

impl PhysWorkArea {
    fn from_monitor(m: &Monitor) -> Self {
        let wa = m.work_area();
        let left = wa.position.x as f64;
        let top = wa.position.y as f64;
        let right = left + wa.size.width as f64;
        let bottom = top + wa.size.height as f64;
        Self {
            left,
            top,
            right,
            bottom,
            scale: m.scale_factor().max(1.0),
        }
    }

    fn height(&self) -> f64 {
        self.bottom - self.top
    }
}

fn find_monitor_for_point(app: &AppHandle, cx: f64, cy: f64) -> Option<PhysWorkArea> {
    let monitors = app.available_monitors().ok()?;
    if monitors.is_empty() {
        return app
            .primary_monitor()
            .ok()
            .flatten()
            .map(|m| PhysWorkArea::from_monitor(&m));
    }

    for m in &monitors {
        let pos = m.position();
        let size = m.size();
        let l = pos.x as f64;
        let t = pos.y as f64;
        let r = l + size.width as f64;
        let b = t + size.height as f64;
        if cx >= l && cx <= r && cy >= t && cy <= b {
            return Some(PhysWorkArea::from_monitor(m));
        }
    }

    // Nearest monitor fallback
    let mut best: Option<(f64, PhysWorkArea)> = None;
    for m in &monitors {
        let wa = PhysWorkArea::from_monitor(m);
        let nx = cx.clamp(wa.left, wa.right);
        let ny = cy.clamp(wa.top, wa.bottom);
        let dist = (cx - nx).powi(2) + (cy - ny).powi(2);
        if best.map(|(bd, _)| dist < bd).unwrap_or(true) {
            best = Some((dist, wa));
        }
    }
    best.map(|(_, wa)| wa)
}

fn primary_work_area(app: &AppHandle) -> Option<PhysWorkArea> {
    if let Ok(Some(m)) = app.primary_monitor() {
        return Some(PhysWorkArea::from_monitor(&m));
    }
    app.available_monitors()
        .ok()
        .and_then(|v| v.into_iter().next())
        .map(|m| PhysWorkArea::from_monitor(&m))
}

pub fn default_orb_position(app: &AppHandle) -> OrbPosition {
    if let Some(wa) = primary_work_area(app) {
        let win_w = ORB_WIN_SIZE * wa.scale;
        let win_h = ORB_WIN_SIZE * wa.scale;
        let overhang = ORB_EDGE_OVERHANG * wa.scale;
        let x = wa.right - win_w + overhang;
        let y = (wa.top + wa.height() * 0.62 - win_h * 0.5)
            .clamp(wa.top, (wa.bottom - win_h).max(wa.top));
        OrbPosition {
            x,
            y,
            edge: Some("right".to_string()),
        }
    } else {
        OrbPosition {
            x: 1100.0,
            y: 480.0,
            edge: Some("right".to_string()),
        }
    }
}

pub fn clamp_orb_position(app: &AppHandle, pos: &OrbPosition) -> OrbPosition {
    let probe_wa = find_monitor_for_point(app, pos.x + 48.0, pos.y + 48.0)
        .or_else(|| primary_work_area(app));
    let Some(wa) = probe_wa else {
        return pos.clone();
    };

    let win_w = ORB_WIN_SIZE * wa.scale;
    let win_h = ORB_WIN_SIZE * wa.scale;
    let overhang = ORB_EDGE_OVERHANG * wa.scale;
    let min_x = wa.left - overhang;
    let max_x = (wa.right - win_w + overhang).max(min_x);
    let y = pos.y.clamp(wa.top, (wa.bottom - win_h).max(wa.top));

    let x = match pos.edge.as_deref() {
        Some("left") => min_x,
        Some("right") => max_x,
        _ => pos.x.clamp(min_x, max_x),
    };

    OrbPosition {
        x,
        y,
        edge: pos.edge.clone(),
    }
}

pub fn apply_orb_window_pos(
    orb: &WebviewWindow,
    pos: &OrbPosition,
    wa: &PhysWorkArea,
    guide_expanded: bool,
) {
    let s = wa.scale;
    let (win_w, win_h, win_x, win_y) = if guide_expanded {
        let extra_w = ORB_GUIDE_EXTRA_W * s;
        let extra_h = ORB_GUIDE_EXTRA_H * s;
        let w = ((ORB_WIN_SIZE + ORB_GUIDE_EXTRA_W) * s).round() as u32;
        let h = ((ORB_WIN_SIZE + ORB_GUIDE_EXTRA_H) * s).round() as u32;
        let x = if pos.edge.as_deref() == Some("left") {
            pos.x
        } else {
            pos.x - extra_w
        };
        let y = pos.y - extra_h;
        (w, h, x, y)
    } else {
        let win_size = (ORB_WIN_SIZE * s).round() as u32;
        (win_size, win_size, pos.x, pos.y)
    };
    let _ = orb.set_size(PhysicalSize::new(win_w, win_h));
    let _ = orb.set_position(PhysicalPosition::new(win_x.round() as i32, win_y.round() as i32));
}

pub fn raise_orb_above_card(app: &AppHandle) {
    if let Some(orb) = app.get_webview_window("orb") {
        let _ = orb.set_always_on_top(false);
        let _ = orb.set_always_on_top(true);
    }
}

pub fn set_orb_guide_expanded(app: &AppHandle, state: &AppRuntimeState, expanded: bool) {
    let prev = state.orb_guide_expanded.swap(expanded, Ordering::SeqCst);
    if prev != expanded {
        let _ = ensure_orb_positioned(app, state);
    }
    if expanded {
        raise_orb_above_card(app);
    }
}

pub fn ensure_orb_positioned(app: &AppHandle, state: &AppRuntimeState) -> OrbPosition {
    let current_opt = state.settings.lock().unwrap().orb_position.clone();
    let raw = current_opt.unwrap_or_else(|| default_orb_position(app));
    let clamped = clamp_orb_position(app, &raw);
    let expanded = state.orb_guide_expanded.load(Ordering::SeqCst);
    if let Some(orb) = app.get_webview_window("orb") {
        if let Some(wa) = find_monitor_for_point(app, clamped.x + 48.0, clamped.y + 48.0)
            .or_else(|| primary_work_area(app))
        {
            apply_orb_window_pos(&orb, &clamped, &wa, expanded);
        }
    }
    let mut settings = state.settings.lock().unwrap();
    settings.orb_position = Some(clamped.clone());
    clamped
}

pub fn compute_card_layout(
    app: &AppHandle,
    orb_pos: &OrbPosition,
    content_h: f64,
    keep_top_y: Option<f64>,
) -> Option<(PhysWorkArea, f64, f64, f64, f64, f64, CardLayoutInfo)> {
    let wa = find_monitor_for_point(app, orb_pos.x + 48.0, orb_pos.y + 48.0)
        .or_else(|| primary_work_area(app))?;
    let s = wa.scale;

    let orb_win_w = ORB_WIN_SIZE * s;
    let orb_win_h = ORB_WIN_SIZE * s;
    let orb_center_x = orb_pos.x + orb_win_w * 0.5;
    let orb_center_y = orb_pos.y + orb_win_h * 0.5;
    let orb_visual_left = orb_pos.x + ORB_PAD * s;
    let orb_visual_right = orb_visual_left + ORB_SIZE * s;

    let card_visual_w = CARD_WIDTH * s;
    let pad_x = CARD_PAD_X * s;
    let pad_top = CARD_PAD_TOP * s;
    let pad_bot = CARD_PAD_BOT * s;
    let gap = CARD_GAP * s;

    let avail_logical_h = (wa.height() / s - 28.0).max(260.0);
    let max_logical_h = CARD_MAX_BODY_H.min(avail_logical_h);
    let actual_logical_h = content_h.clamp(180.0, max_logical_h);
    let card_visual_h = actual_logical_h * s;

    let open_left = orb_center_x > (wa.left + wa.right) * 0.5;
    let mut card_visual_x = if open_left {
        orb_visual_left - gap - card_visual_w
    } else {
        orb_visual_right + gap
    };
    let min_x = wa.left + 10.0 * s;
    let max_x = (wa.right - card_visual_w - 10.0 * s).max(min_x);
    card_visual_x = card_visual_x.clamp(min_x, max_x);

    let min_y = wa.top + 12.0 * s;
    let max_y = (wa.bottom - card_visual_h - 12.0 * s).max(min_y);
    let card_visual_y = match keep_top_y {
        Some(prev_y) => prev_y.clamp(min_y, max_y),
        None => (orb_center_y - card_visual_h * 0.45).clamp(min_y, max_y),
    };

    let win_x = card_visual_x - pad_x;
    let win_y = card_visual_y - pad_top;
    let win_w = card_visual_w + pad_x * 2.0;
    let win_h = card_visual_h + pad_top + pad_bot;

    let origin_x = if orb_center_x < card_visual_x {
        "-18px".to_string()
    } else if orb_center_x > card_visual_x + card_visual_w {
        "calc(100% + 18px)".to_string()
    } else {
        format!("{:.1}px", (orb_center_x - card_visual_x) / s)
    };

    let origin_y_val = ((orb_center_y - card_visual_y) / s).clamp(24.0, (actual_logical_h - 24.0).max(24.0));
    let origin_y = format!("{:.1}px", origin_y_val);

    let launch_dx = if orb_center_x < card_visual_x + card_visual_w * 0.5 {
        -20.0
    } else {
        20.0
    };
    let launch_dy = (((orb_center_y - (card_visual_y + card_visual_h * 0.5)) / s) * 0.14)
        .clamp(-18.0, 18.0);

    let layout = CardLayoutInfo {
        x: card_visual_x,
        y: card_visual_y,
        origin_x,
        origin_y,
        launch_dx,
        launch_dy,
        open_side: if open_left {
            "left".to_string()
        } else {
            "right".to_string()
        },
        max_height: max_logical_h,
    };

    Some((wa, win_x, win_y, win_w, win_h, card_visual_y, layout))
}

pub fn position_card_window(
    app: &AppHandle,
    state: &AppRuntimeState,
    orb_pos: &OrbPosition,
    content_h: Option<f64>,
    preserve_top: bool,
) -> Option<CardLayoutInfo> {
    let target_h = content_h.unwrap_or_else(|| *state.last_card_h.lock().unwrap());
    let keep_top = if preserve_top {
        *state.last_card_top_y.lock().unwrap()
    } else {
        None
    };
    let (_wa, win_x, win_y, win_w, win_h, visual_y, layout) =
        compute_card_layout(app, orb_pos, target_h, keep_top)?;
    *state.last_card_h.lock().unwrap() = target_h.clamp(180.0, layout.max_height);
    *state.last_card_top_y.lock().unwrap() = Some(visual_y);
    if let Some(card) = app.get_webview_window("card") {
        let _ = card.set_size(PhysicalSize::new(win_w.round() as u32, win_h.round() as u32));
        let _ = card.set_position(PhysicalPosition::new(win_x.round() as i32, win_y.round() as i32));
    }
    Some(layout)
}

pub fn open_card_window(app: &AppHandle, state: &AppRuntimeState, open_settings: bool) {
    // Make sure orb is visible first
    if !state.orb_visible.load(Ordering::SeqCst) {
        if let Some(orb) = app.get_webview_window("orb") {
            let _ = orb.show();
            let _ = orb.set_always_on_top(true);
        }
        state.orb_visible.store(true, Ordering::SeqCst);
        let _ = app.emit("orb:visibility", serde_json::json!({ "visible": true }));
    }

    let needs_close_guide = !state.settings.lock().unwrap().seen_close_guide;
    if needs_close_guide {
        state.orb_guide_expanded.store(true, Ordering::SeqCst);
    }

    let orb_pos = ensure_orb_positioned(app, state);
    state.close_seq.fetch_add(1, Ordering::SeqCst);
    state.card_open.store(true, Ordering::SeqCst);

    let initial_h = if open_settings {
        Some(460.0)
    } else {
        None
    };

    if let Some(layout) = position_card_window(app, state, &orb_pos, initial_h, false) {
        if let Some(card) = app.get_webview_window("card") {
            let _ = card.show();
            let _ = card.set_always_on_top(true);
            let _ = card.set_focus();
        }
        if needs_close_guide {
            raise_orb_above_card(app);
            let app_clone = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(45));
                let st = app_clone.state::<AppRuntimeState>();
                if st.card_open.load(Ordering::SeqCst)
                    && st.orb_guide_expanded.load(Ordering::SeqCst)
                {
                    raise_orb_above_card(&app_clone);
                }
            });
        }
        let _ = app.emit(
            "card:open",
            serde_json::json!({
                "layout": layout,
                "openSettings": open_settings
            }),
        );
        let _ = app.emit("orb:card-state", serde_json::json!({ "isOpen": true }));
    }
}

pub fn request_close_card_window(app: &AppHandle, state: &AppRuntimeState) {
    if !state.card_open.load(Ordering::SeqCst) {
        return;
    }
    let seq = state.close_seq.fetch_add(1, Ordering::SeqCst) + 1;
    state.card_open.store(false, Ordering::SeqCst);
    let _ = app.emit("card:close", serde_json::json!({ "seq": seq }));
    let _ = app.emit("orb:card-state", serde_json::json!({ "isOpen": false }));

    // Safety fallback timer in case frontend transitionend doesn't fire
    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(900));
        let st = app_handle.state::<AppRuntimeState>();
        if st.close_seq.load(Ordering::SeqCst) == seq && !st.card_open.load(Ordering::SeqCst) {
            if let Some(card) = app_handle.get_webview_window("card") {
                let _ = card.hide();
            }
        }
    });
}

pub fn snap_and_save_orb(app: &AppHandle, state: &AppRuntimeState, raw_x: f64, raw_y: f64) -> OrbPosition {
    let probe_wa = find_monitor_for_point(app, raw_x + 48.0, raw_y + 48.0)
        .or_else(|| primary_work_area(app));
    let Some(wa) = probe_wa else {
        return OrbPosition {
            x: raw_x,
            y: raw_y,
            edge: None,
        };
    };

    let win_w = ORB_WIN_SIZE * wa.scale;
    let win_h = ORB_WIN_SIZE * wa.scale;
    let overhang = ORB_EDGE_OVERHANG * wa.scale;
    let min_x = wa.left - overhang;
    let max_x = (wa.right - win_w + overhang).max(min_x);
    let snap_dist = SNAP_THRESHOLD * wa.scale;

    let dist_left = (raw_x - min_x).abs();
    let dist_right = (max_x - raw_x).abs();

    let (target_x, edge) = if dist_left <= snap_dist && dist_left <= dist_right {
        (min_x, Some("left".to_string()))
    } else if dist_right <= snap_dist {
        (max_x, Some("right".to_string()))
    } else {
        (raw_x.clamp(min_x, max_x), None)
    };

    let target_y = raw_y.clamp(wa.top, (wa.bottom - win_h).max(wa.top));

    // Smooth ease-out snap animation if snapping to edge
    let expanded = state.orb_guide_expanded.load(Ordering::SeqCst);
    if edge.is_some() && (target_x - raw_x).abs() > 2.0 {
        if let Some(orb) = app.get_webview_window("orb") {
            let steps = 16;
            for i in 1..=steps {
                let t = i as f64 / steps as f64;
                // Cubic ease-out with slight spring settle
                let ease = 1.0 - (1.0 - t).powi(3);
                let cx = raw_x + (target_x - raw_x) * ease;
                let cy = raw_y + (target_y - raw_y) * ease;
                let cur_pos = OrbPosition {
                    x: cx,
                    y: cy,
                    edge: edge.clone(),
                };
                apply_orb_window_pos(&orb, &cur_pos, &wa, expanded);
                if state.card_open.load(Ordering::SeqCst) {
                    if let Some(layout) = position_card_window(app, state, &cur_pos, None, false) {
                        let _ = app.emit("card:reposition", serde_json::json!({ "layout": layout }));
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(14));
            }
        }
    }

    let final_pos = OrbPosition {
        x: target_x,
        y: target_y,
        edge: edge.clone(),
    };

    if let Some(orb) = app.get_webview_window("orb") {
        apply_orb_window_pos(&orb, &final_pos, &wa, expanded);
    }
    if state.card_open.load(Ordering::SeqCst) {
        if let Some(layout) = position_card_window(app, state, &final_pos, None, false) {
            let _ = app.emit("card:reposition", serde_json::json!({ "layout": layout }));
        }
    }

    {
        let _io = state.io_lock.lock().unwrap();
        let mut settings = state.settings.lock().unwrap();
        settings.orb_position = Some(final_pos.clone());
        if state.settings_load_error.lock().unwrap().is_none() {
            let data_dir = state.data_dir.lock().unwrap().clone();
            if let Err(e) = crate::storage::save_settings(&data_dir, &settings) {
                eprintln!("保存悬浮球位置失败: {e}");
            }
        }
    }

    let _ = app.emit("orb:position-updated", &final_pos);
    final_pos
}
