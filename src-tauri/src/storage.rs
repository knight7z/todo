use crate::models::{BootstrapConfig, ImportPreview, SettingsData, TodoItem, TodosData};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Manager};

const BOOTSTRAP_FILE: &str = "bootstrap.json";
const TODOS_FILE: &str = "todos.json";
const SETTINGS_FILE: &str = "settings.json";
const PORTABLE_FLAG: &str = "portable.flag";
const BACKUPS_DIR: &str = "backups";
const MAX_DAILY_BACKUPS: usize = 7;
const MAX_BEFORE_IMPORT_BACKUPS: usize = 5;
const MAX_BEFORE_UPDATE_BACKUPS: usize = 5;
pub const MAX_READ_TEXT_BYTES: u64 = 10 * 1024 * 1024;

pub const CURRENT_TODOS_SCHEMA_VERSION: u32 = 1;
pub const CURRENT_SETTINGS_SCHEMA_VERSION: u32 = 1;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);
static ARTIFACT_SEQ: AtomicU64 = AtomicU64::new(0);

pub struct StoragePaths {
    pub data_dir: PathBuf,
    pub is_portable: bool,
}

fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
}

fn bootstrap_path(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(dir) = exe_dir() {
        if dir.join(PORTABLE_FLAG).exists() {
            let data = dir.join("data");
            return Ok(data.join(BOOTSTRAP_FILE));
        }
    }
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
    Ok(app_dir.join(BOOTSTRAP_FILE))
}

pub fn resolve_data_dir(app: &AppHandle) -> Result<StoragePaths, String> {
    let portable_dir = exe_dir().and_then(|dir| {
        if dir.join(PORTABLE_FLAG).exists() {
            Some(dir.join("data"))
        } else {
            None
        }
    });

    if let Ok(bp) = bootstrap_path(app) {
        if bp.exists() {
            match fs::read_to_string(&bp) {
                Ok(raw) => match serde_json::from_str::<BootstrapConfig>(&raw) {
                    Ok(cfg) => {
                        if let Some(custom) = cfg.custom_data_dir {
                            let custom_path = PathBuf::from(&custom);
                            if !custom.trim().is_empty() {
                                return Ok(StoragePaths {
                                    data_dir: custom_path,
                                    is_portable: portable_dir.is_some(),
                                });
                            }
                        }
                    }
                    Err(e) => {
                        eprintln!("解析 bootstrap.json 失败，已回退默认目录: {e}");
                    }
                },
                Err(e) => {
                    eprintln!("读取 bootstrap.json 失败，已回退默认目录: {e}");
                }
            }
        }
    }

    if let Some(p_dir) = portable_dir {
        return Ok(StoragePaths {
            data_dir: p_dir,
            is_portable: true,
        });
    }

    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取默认数据目录: {e}"))?;
    Ok(StoragePaths {
        data_dir: app_dir,
        is_portable: false,
    })
}

#[cfg(windows)]
fn local_now_parts() -> (u16, u16, u16, u16, u16, u16) {
    #[repr(C)]
    struct SystemTimeWin {
        year: u16,
        month: u16,
        day_of_week: u16,
        day: u16,
        hour: u16,
        minute: u16,
        second: u16,
        milliseconds: u16,
    }

    extern "system" {
        fn GetLocalTime(lp_system_time: *mut SystemTimeWin);
    }

    let mut st = SystemTimeWin {
        year: 0,
        month: 0,
        day_of_week: 0,
        day: 0,
        hour: 0,
        minute: 0,
        second: 0,
        milliseconds: 0,
    };
    unsafe {
        GetLocalTime(&mut st);
    }
    (st.year, st.month, st.day, st.hour, st.minute, st.second)
}

#[cfg(not(windows))]
fn local_now_parts() -> (u16, u16, u16, u16, u16, u16) {
    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let days = (secs / 86_400) as i64;
    let tod = secs % 86_400;
    let hour = (tod / 3_600) as u16;
    let minute = ((tod % 3_600) / 60) as u16;
    let second = (tod % 60) as u16;

    // Howard Hinnant's civil_from_days algorithm (UTC fallback on non-Windows)
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = (y + if m <= 2 { 1 } else { 0 }) as u16;
    (year, m as u16, d as u16, hour, minute, second)
}

fn local_date_stamp() -> String {
    let (y, m, d, _, _, _) = local_now_parts();
    format!("{y:04}-{m:02}-{d:02}")
}

fn local_datetime_stamp() -> String {
    let (y, m, d, hh, mm, ss) = local_now_parts();
    format!("{y:04}{m:02}{d:02}-{hh:02}{mm:02}{ss:02}")
}

fn unique_temp_path(target: &Path) -> PathBuf {
    let pid = std::process::id();
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let parent = match target.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    parent.join(format!(".{file_name}.{pid}.{seq}.tmp"))
}

#[cfg(windows)]
fn replace_file_atomic(src: &Path, dst: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x8;

    extern "system" {
        fn MoveFileExW(
            lp_existing_file_name: *const u16,
            lp_new_file_name: *const u16,
            dw_flags: u32,
        ) -> i32;
    }

    let src_wide: Vec<u16> = src
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let dst_wide: Vec<u16> = dst
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let ok = unsafe {
        MoveFileExW(
            src_wide.as_ptr(),
            dst_wide.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if ok == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(not(windows))]
fn replace_file_atomic(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::rename(src, dst)
}

pub fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
        }
    }
    let tmp_path = unique_temp_path(path);
    let write_res = (|| -> std::io::Result<()> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        file.write_all(bytes)?;
        file.flush()?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("写入临时文件失败: {e}"));
    }

    if let Err(e) = replace_file_atomic(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("保存文件失败: {e}"));
    }
    Ok(())
}

pub fn atomic_write_text(path: &Path, content: &str) -> Result<(), String> {
    atomic_write_bytes(path, content.as_bytes())
}

pub fn atomic_write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let json = serde_json::to_string_pretty(value).map_err(|e| format!("序列化 JSON 失败: {e}"))?;
    atomic_write_bytes(path, json.as_bytes())
}

fn preserve_corrupt_copy(path: &Path, file_name: &str) -> Option<String> {
    let parent = match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    let stamp = local_datetime_stamp();
    let mut dest_name = format!("{file_name}.corrupt-{stamp}");
    let mut dest = parent.join(&dest_name);
    if dest.exists() {
        let seq = ARTIFACT_SEQ.fetch_add(1, Ordering::Relaxed);
        dest_name = format!("{file_name}.corrupt-{stamp}-{seq}");
        dest = parent.join(&dest_name);
    }
    match fs::copy(path, &dest) {
        Ok(_) => Some(dest_name),
        Err(e) => {
            eprintln!("留存损坏文件副本失败 ({}): {e}", dest.display());
            None
        }
    }
}

fn is_daily_backup_name(name: &str) -> bool {
    let b = name.as_bytes();
    if b.len() != 21 || !name.starts_with("todos-") || !name.ends_with(".json") {
        return false;
    }
    let d = &b[6..16];
    d[0].is_ascii_digit()
        && d[1].is_ascii_digit()
        && d[2].is_ascii_digit()
        && d[3].is_ascii_digit()
        && d[4] == b'-'
        && d[5].is_ascii_digit()
        && d[6].is_ascii_digit()
        && d[7] == b'-'
        && d[8].is_ascii_digit()
        && d[9].is_ascii_digit()
}

fn is_before_import_backup_name(name: &str) -> bool {
    name.starts_with("todos-before-import-") && name.ends_with(".json")
}

fn is_before_update_todos_backup_name(name: &str) -> bool {
    name.starts_with("todos-before-update-") && name.ends_with(".json")
}

fn is_before_update_settings_backup_name(name: &str) -> bool {
    name.starts_with("settings-before-update-") && name.ends_with(".json")
}

fn sanitize_version_for_filename(ver: &str) -> String {
    let trimmed = ver.trim().trim_start_matches(['v', 'V']);
    let sanitized: String = trimmed
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let sanitized = sanitized.trim_matches(['_', '-']);
    if sanitized.is_empty() {
        "unknown".to_string()
    } else {
        sanitized.to_string()
    }
}

/// Extract trailing `YYYYMMDD-HHMMSS` (plus optional `-NN` collision suffix)
/// from `before-update` backup names so pruning orders chronologically even
/// across version jumps like `v1.9.0` -> `v1.10.0`.
fn before_update_sort_key(name: &str) -> String {
    let stem = name.strip_suffix(".json").unwrap_or(name);
    let parts: Vec<&str> = stem.split('-').collect();
    if parts.len() >= 3 {
        let last = parts[parts.len() - 1];
        let prev = parts[parts.len() - 2];
        let prev2 = parts[parts.len() - 3];
        if last.len() == 2
            && last.bytes().all(|b| b.is_ascii_digit())
            && prev.len() == 6
            && prev.bytes().all(|b| b.is_ascii_digit())
            && prev2.len() == 8
            && prev2.bytes().all(|b| b.is_ascii_digit())
        {
            return format!("{prev2}-{prev}-{last}");
        }
    }
    if parts.len() >= 2 {
        let last = parts[parts.len() - 1];
        let prev = parts[parts.len() - 2];
        if last.len() == 6
            && last.bytes().all(|b| b.is_ascii_digit())
            && prev.len() == 8
            && prev.bytes().all(|b| b.is_ascii_digit())
        {
            return format!("{prev}-{last}-00");
        }
    }
    name.to_string()
}

fn prune_backups_by_key(
    dir: &Path,
    predicate: impl Fn(&str) -> bool,
    key_fn: impl Fn(&str) -> String,
    keep: usize,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if predicate(&name) {
                Some(name)
            } else {
                None
            }
        })
        .collect();
    names.sort_by(|a, b| key_fn(a).cmp(&key_fn(b)).then_with(|| a.cmp(b)));
    if names.len() > keep {
        let remove_count = names.len() - keep;
        for name in names.into_iter().take(remove_count) {
            if let Err(e) = fs::remove_file(dir.join(&name)) {
                eprintln!("清理旧备份失败 ({name}): {e}");
            }
        }
    }
}

fn prune_backups(dir: &Path, predicate: impl Fn(&str) -> bool, keep: usize) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if predicate(&name) {
                Some(name)
            } else {
                None
            }
        })
        .collect();
    names.sort();
    if names.len() > keep {
        let remove_count = names.len() - keep;
        for name in names.into_iter().take(remove_count) {
            if let Err(e) = fs::remove_file(dir.join(&name)) {
                eprintln!("清理旧备份失败 ({name}): {e}");
            }
        }
    }
}

fn maybe_write_daily_backup_for_date(data_dir: &Path, todos: &TodosData, date_stamp: &str) {
    if todos.days.is_empty() && todos.plans.is_empty() {
        return;
    }
    let dir = data_dir.join(BACKUPS_DIR);
    let target = dir.join(format!("todos-{date_stamp}.json"));
    if !target.exists() {
        if let Err(e) = atomic_write_json(&target, todos) {
            eprintln!("写入每日自动备份失败: {e}");
            return;
        }
    }
    prune_backups(&dir, is_daily_backup_name, MAX_DAILY_BACKUPS);
}

pub fn maybe_write_daily_backup(data_dir: &Path, todos: &TodosData) {
    maybe_write_daily_backup_for_date(data_dir, todos, &local_date_stamp());
}

fn write_before_import_backup_with_stamp(data_dir: &Path, stamp: &str) {
    let todos_path = data_dir.join(TODOS_FILE);
    let bytes = match fs::read(&todos_path) {
        Ok(b) => b,
        Err(e) if e.kind() == ErrorKind::NotFound => return,
        Err(e) => {
            eprintln!("读取覆盖导入前原文件失败: {e}");
            return;
        }
    };
    if bytes.iter().all(|b| b.is_ascii_whitespace()) {
        return;
    }
    let dir = data_dir.join(BACKUPS_DIR);
    let mut name = format!("todos-before-import-{stamp}.json");
    let mut target = dir.join(&name);
    if target.exists() {
        let seq = ARTIFACT_SEQ.fetch_add(1, Ordering::Relaxed);
        name = format!("todos-before-import-{stamp}-{seq:02}.json");
        target = dir.join(&name);
    }
    if let Err(e) = atomic_write_bytes(&target, &bytes) {
        eprintln!("写入覆盖导入前备份失败: {e}");
        return;
    }
    prune_backups(&dir, is_before_import_backup_name, MAX_BEFORE_IMPORT_BACKUPS);
}

pub fn write_before_import_backup(data_dir: &Path) {
    write_before_import_backup_with_stamp(data_dir, &local_datetime_stamp());
}

fn write_single_before_update_backup(
    data_dir: &Path,
    backups_dir: &Path,
    source_file: &str,
    prefix: &str,
    old_ver: &str,
    new_ver: &str,
    stamp: &str,
) -> Result<bool, String> {
    let source_path = data_dir.join(source_file);
    let bytes = match fs::read(&source_path) {
        Ok(b) => b,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(format!("读取更新前原文件 {source_file} 失败: {e}")),
    };
    if bytes.iter().all(|b| b.is_ascii_whitespace()) {
        return Ok(false);
    }

    let mut name = format!("{prefix}-before-update-v{old_ver}-to-v{new_ver}-{stamp}.json");
    let mut target = backups_dir.join(&name);
    if target.exists() {
        let seq = ARTIFACT_SEQ.fetch_add(1, Ordering::Relaxed);
        name = format!("{prefix}-before-update-v{old_ver}-to-v{new_ver}-{stamp}-{seq:02}.json");
        target = backups_dir.join(&name);
    }
    atomic_write_bytes(&target, &bytes)?;
    Ok(true)
}

fn write_before_update_backup_with_stamp(
    data_dir: &Path,
    old_version: &str,
    new_version: &str,
    stamp: &str,
) -> Result<(), String> {
    let backups_dir = data_dir.join(BACKUPS_DIR);
    let old_ver = sanitize_version_for_filename(old_version);
    let new_ver = sanitize_version_for_filename(new_version);

    let wrote_todos = write_single_before_update_backup(
        data_dir,
        &backups_dir,
        TODOS_FILE,
        "todos",
        &old_ver,
        &new_ver,
        stamp,
    )?;
    let wrote_settings = write_single_before_update_backup(
        data_dir,
        &backups_dir,
        SETTINGS_FILE,
        "settings",
        &old_ver,
        &new_ver,
        stamp,
    )?;

    if wrote_todos {
        prune_backups_by_key(
            &backups_dir,
            is_before_update_todos_backup_name,
            before_update_sort_key,
            MAX_BEFORE_UPDATE_BACKUPS,
        );
    }
    if wrote_settings {
        prune_backups_by_key(
            &backups_dir,
            is_before_update_settings_backup_name,
            before_update_sort_key,
            MAX_BEFORE_UPDATE_BACKUPS,
        );
    }
    Ok(())
}

pub fn write_before_update_backup(
    data_dir: &Path,
    old_version: &str,
    new_version: &str,
) -> Result<(), String> {
    write_before_update_backup_with_stamp(
        data_dir,
        old_version,
        new_version,
        &local_datetime_stamp(),
    )
}

/// Migrate `TodosData` forward to `CURRENT_TODOS_SCHEMA_VERSION`.
/// Returns `true` if any migration modified the struct.
/// Never downgrades data whose `version` is newer than the current build.
pub fn migrate_todos_data(todos: &mut TodosData) -> bool {
    let mut changed = false;
    while todos.version < CURRENT_TODOS_SCHEMA_VERSION {
        match todos.version {
            0 => {
                todos.version = 1;
                changed = true;
            }
            // Future migrations:
            // 1 => { ...; todos.version = 2; changed = true; }
            _ => break,
        }
    }
    changed
}

/// Migrate `SettingsData` forward to `CURRENT_SETTINGS_SCHEMA_VERSION`.
/// Returns `true` if any migration modified the struct.
/// Never downgrades data whose `version` is newer than the current build.
pub fn migrate_settings_data(settings: &mut SettingsData) -> bool {
    let mut changed = false;
    while settings.version < CURRENT_SETTINGS_SCHEMA_VERSION {
        match settings.version {
            0 => {
                settings.version = 1;
                changed = true;
            }
            // Future migrations:
            // 1 => { ...; settings.version = 2; changed = true; }
            _ => break,
        }
    }
    changed
}

pub fn load_todos(data_dir: &Path) -> (TodosData, Option<String>) {
    let path = data_dir.join(TODOS_FILE);
    let raw = match fs::read_to_string(&path) {
        Ok(s) => s,
        Err(e) if e.kind() == ErrorKind::NotFound => return (TodosData::default(), None),
        Err(e) => {
            let copied = preserve_corrupt_copy(&path, TODOS_FILE);
            let suffix = copied
                .map(|n| format!("（已留存副本 {n}）"))
                .unwrap_or_default();
            let msg = format!("读取 {TODOS_FILE} 失败: {e}{suffix}");
            eprintln!("{msg}");
            return (TodosData::default(), Some(msg));
        }
    };
    match serde_json::from_str::<TodosData>(&raw) {
        Ok(mut todos) => {
            let old_schema = todos.version;
            if migrate_todos_data(&mut todos) {
                match write_before_update_backup(
                    data_dir,
                    &format!("schema{old_schema}"),
                    &format!("schema{}", todos.version),
                ) {
                    Ok(()) => {
                        if let Err(e) = atomic_write_json(&path, &todos) {
                            eprintln!("保存迁移后的 {TODOS_FILE} 失败: {e}");
                        }
                    }
                    Err(e) => {
                        eprintln!("迁移前备份 {TODOS_FILE} 失败，跳过覆盖写入: {e}");
                    }
                }
            }
            (todos, None)
        }
        Err(e) => {
            let copied = preserve_corrupt_copy(&path, TODOS_FILE);
            let suffix = copied
                .map(|n| format!("（已留存副本 {n}）"))
                .unwrap_or_default();
            let msg = format!("{TODOS_FILE} 内容损坏，无法解析: {e}{suffix}");
            eprintln!("{msg}");
            (TodosData::default(), Some(msg))
        }
    }
}

pub fn save_todos(data_dir: &Path, todos: &TodosData) -> Result<(), String> {
    atomic_write_json(&data_dir.join(TODOS_FILE), todos)?;
    maybe_write_daily_backup(data_dir, todos);
    Ok(())
}

pub fn load_settings(data_dir: &Path) -> (SettingsData, Option<String>) {
    let path = data_dir.join(SETTINGS_FILE);
    let raw = match fs::read_to_string(&path) {
        Ok(s) => s,
        Err(e) if e.kind() == ErrorKind::NotFound => return (SettingsData::default(), None),
        Err(e) => {
            let copied = preserve_corrupt_copy(&path, SETTINGS_FILE);
            let suffix = copied
                .map(|n| format!("（已留存副本 {n}）"))
                .unwrap_or_default();
            let msg = format!("读取 {SETTINGS_FILE} 失败: {e}{suffix}");
            eprintln!("{msg}");
            return (SettingsData::default(), Some(msg));
        }
    };
    match serde_json::from_str::<SettingsData>(&raw) {
        Ok(mut settings) => {
            let old_schema = settings.version;
            if migrate_settings_data(&mut settings) {
                match write_before_update_backup(
                    data_dir,
                    &format!("schema{old_schema}"),
                    &format!("schema{}", settings.version),
                ) {
                    Ok(()) => {
                        if let Err(e) = atomic_write_json(&path, &settings) {
                            eprintln!("保存迁移后的 {SETTINGS_FILE} 失败: {e}");
                        }
                    }
                    Err(e) => {
                        eprintln!("迁移前备份 {SETTINGS_FILE} 失败，跳过覆盖写入: {e}");
                    }
                }
            }
            (settings, None)
        }
        Err(e) => {
            let copied = preserve_corrupt_copy(&path, SETTINGS_FILE);
            let suffix = copied
                .map(|n| format!("（已留存副本 {n}）"))
                .unwrap_or_default();
            let msg = format!("{SETTINGS_FILE} 内容损坏，无法解析: {e}{suffix}");
            eprintln!("{msg}");
            (SettingsData::default(), Some(msg))
        }
    }
}

pub fn save_settings(data_dir: &Path, settings: &SettingsData) -> Result<(), String> {
    atomic_write_json(&data_dir.join(SETTINGS_FILE), settings)
}

/// Probe whether an existing directory is writable by creating and deleting a temp file.
pub fn is_dir_writable(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let probe = unique_temp_path(&dir.join(".write-probe"));
    let Ok(mut file) = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    else {
        return false;
    };
    let ok = file.write_all(b"ok").and_then(|_| file.flush()).is_ok();
    drop(file);
    let _ = fs::remove_file(&probe);
    ok
}

fn ensure_dir_writable(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("无法创建目标目录: {e}"))?;
    let probe = unique_temp_path(&dir.join(".write-probe"));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
        .map_err(|e| format!("目标目录不可写: {e}"))?;
    let res = file.write_all(b"ok").and_then(|_| file.flush());
    drop(file);
    let _ = fs::remove_file(&probe);
    res.map_err(|e| format!("目标目录不可写: {e}"))
}

pub fn set_custom_data_dir(
    app: &AppHandle,
    new_dir: Option<String>,
    current_todos: &TodosData,
    current_settings: &SettingsData,
    current_todos_err: Option<&str>,
) -> Result<(StoragePaths, TodosData, Option<String>, SettingsData, Option<String>), String> {
    if let Some(ref custom) = new_dir {
        if !custom.trim().is_empty() {
            ensure_dir_writable(&PathBuf::from(custom))?;
        }
    }

    let bp = bootstrap_path(app)?;
    let cfg = BootstrapConfig {
        custom_data_dir: new_dir.clone(),
    };
    atomic_write_json(&bp, &cfg)?;

    let resolved = resolve_data_dir(app)?;
    fs::create_dir_all(&resolved.data_dir).map_err(|e| format!("无法创建目标目录: {e}"))?;

    let target_todos_path = resolved.data_dir.join(TODOS_FILE);
    let (next_todos, next_todos_err) = if target_todos_path.exists() {
        let (loaded, err) = load_todos(&resolved.data_dir);
        if err.is_none() {
            maybe_write_daily_backup(&resolved.data_dir, &loaded);
        }
        (loaded, err)
    } else if current_todos_err.is_none() {
        save_todos(&resolved.data_dir, current_todos)?;
        (current_todos.clone(), None)
    } else {
        (TodosData::default(), None)
    };

    let target_settings_path = resolved.data_dir.join(SETTINGS_FILE);
    let (mut next_settings, next_settings_err) = if target_settings_path.exists() {
        load_settings(&resolved.data_dir)
    } else {
        (current_settings.clone(), None)
    };
    if next_settings_err.is_none() {
        next_settings.custom_data_dir = new_dir;
        save_settings(&resolved.data_dir, &next_settings)?;
    }

    Ok((
        resolved,
        next_todos,
        next_todos_err,
        next_settings,
        next_settings_err,
    ))
}

pub fn preview_import_file(file_path: &Path) -> Result<ImportPreview, String> {
    let raw = fs::read_to_string(file_path).map_err(|e| format!("读取备份文件失败: {e}"))?;
    let parsed =
        serde_json::from_str::<TodosData>(&raw).map_err(|e| format!("备份文件格式无效: {e}"))?;
    let total_days = parsed.days.values().filter(|v| !v.is_empty()).count();
    let total_items: usize = parsed.days.values().map(|v| v.len()).sum();
    let total_plans = parsed.plans.len();
    Ok(ImportPreview {
        total_days,
        total_items,
        total_plans,
    })
}

pub fn read_text_file(path: &Path) -> Result<String, String> {
    let meta = fs::metadata(path).map_err(|e| match e.kind() {
        ErrorKind::NotFound => "文件不存在".to_string(),
        _ => format!("无法访问文件: {e}"),
    })?;
    if meta.is_dir() {
        return Err("所选路径是目录，请选择文本文件".to_string());
    }
    if meta.len() > MAX_READ_TEXT_BYTES {
        return Err("文件过大（超过 10 MiB 上限），已取消读取".to_string());
    }
    let file = fs::File::open(path).map_err(|e| match e.kind() {
        ErrorKind::NotFound => "文件不存在".to_string(),
        _ => format!("打开文件失败: {e}"),
    })?;
    let mut bytes = Vec::new();
    file.take(MAX_READ_TEXT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("读取文件失败: {e}"))?;
    if bytes.len() as u64 > MAX_READ_TEXT_BYTES {
        return Err("文件过大（超过 10 MiB 上限），已取消读取".to_string());
    }
    String::from_utf8(bytes).map_err(|e| format!("文件不是有效的 UTF-8 文本: {e}"))
}

type PlanSignature = (
    String,
    String,
    String,
    Option<String>,
    Option<String>,
    Option<String>,
);

fn plan_signature(plan: &crate::models::PlanItem) -> PlanSignature {
    (
        plan.kind.clone(),
        plan.text.trim().to_string(),
        plan.created_date.clone(),
        plan.repeat_freq.clone(),
        plan.start_date.clone(),
        plan.end_date.clone(),
    )
}

pub fn merge_todos_data(
    current: &TodosData,
    incoming: &TodosData,
    dedup_by_text: bool,
) -> TodosData {
    let mut merged = current.clone();
    for (day, &dismissed) in &incoming.dismissed_rollover_for {
        if dismissed {
            merged.dismissed_rollover_for.insert(day.clone(), true);
        }
    }

    for (day, items) in &incoming.days {
        let entry = merged.days.entry(day.clone()).or_default();
        let mut index_by_id: HashMap<String, usize> = entry
            .iter()
            .enumerate()
            .map(|(idx, t)| (t.id.clone(), idx))
            .collect();
        let mut seen_sigs: HashSet<(String, Option<String>)> = entry
            .iter()
            .map(|t| (t.text.trim().to_string(), t.from_date.clone()))
            .collect();
        let mut index_by_text: HashMap<String, usize> = if dedup_by_text {
            entry
                .iter()
                .enumerate()
                .map(|(idx, t)| (t.text.trim().to_string(), idx))
                .collect()
        } else {
            HashMap::new()
        };
        let mut max_order = entry.iter().map(|t| t.created_order).max().unwrap_or(0);

        for item in items {
            let trimmed_text = item.text.trim().to_string();
            let sig = (trimmed_text.clone(), item.from_date.clone());

            if dedup_by_text {
                let matched_idx = index_by_id
                    .get(&item.id)
                    .copied()
                    .or_else(|| index_by_text.get(&trimmed_text).copied());
                if let Some(idx) = matched_idx {
                    // Preserve existing local item progress; only fill missing metadata.
                    let existing = &mut entry[idx];
                    if existing.note.trim().is_empty() && !item.note.trim().is_empty() {
                        existing.note = item.note.clone();
                    }
                    if !existing.starred && item.starred {
                        existing.starred = true;
                    }
                    continue;
                }
            } else if index_by_id.contains_key(&item.id) || seen_sigs.contains(&sig) {
                continue;
            }

            let mut cloned = item.clone();
            if cloned.created_order <= 0 {
                max_order += 1;
                cloned.created_order = max_order;
            } else {
                max_order = max_order.max(cloned.created_order);
            }
            let new_idx = entry.len();
            index_by_id.insert(cloned.id.clone(), new_idx);
            seen_sigs.insert(sig);
            if dedup_by_text {
                index_by_text.insert(trimmed_text, new_idx);
            }
            entry.push(cloned);
        }
    }

    // Merge plans by id (and normalized signature when dedup_by_text is true).
    let mut plan_index_by_id: HashMap<String, usize> = merged
        .plans
        .iter()
        .enumerate()
        .map(|(idx, p)| (p.id.clone(), idx))
        .collect();
    let mut plan_index_by_sig: HashMap<PlanSignature, usize> = if dedup_by_text {
        merged
            .plans
            .iter()
            .enumerate()
            .map(|(idx, p)| (plan_signature(p), idx))
            .collect()
    } else {
        HashMap::new()
    };
    let mut max_plan_order = merged
        .plans
        .iter()
        .map(|p| p.created_order)
        .max()
        .unwrap_or(0);

    for imp_plan in &incoming.plans {
        let sig = plan_signature(imp_plan);
        let matched_idx = plan_index_by_id.get(&imp_plan.id).copied().or_else(|| {
            if dedup_by_text {
                plan_index_by_sig.get(&sig).copied()
            } else {
                None
            }
        });

        if let Some(idx) = matched_idx {
            let existing = &mut merged.plans[idx];
            for (k, v) in &imp_plan.done_dates {
                existing.done_dates.entry(k.clone()).or_insert_with(|| v.clone());
            }
            let mut seen_skipped: HashSet<String> =
                existing.skipped_dates.iter().cloned().collect();
            for d in &imp_plan.skipped_dates {
                if seen_skipped.insert(d.clone()) {
                    existing.skipped_dates.push(d.clone());
                }
            }
            if existing.range_done_date.is_none() && imp_plan.range_done_date.is_some() {
                existing.range_done_date = imp_plan.range_done_date.clone();
                existing.range_done_at = imp_plan.range_done_at.clone();
            }
            if dedup_by_text {
                if existing.note.trim().is_empty() && !imp_plan.note.trim().is_empty() {
                    existing.note = imp_plan.note.clone();
                }
                if !existing.starred && imp_plan.starred {
                    existing.starred = true;
                }
            }
        } else {
            let mut cloned = imp_plan.clone();
            if cloned.created_order <= 0 {
                max_plan_order += 1;
                cloned.created_order = max_plan_order;
            } else {
                max_plan_order = max_plan_order.max(cloned.created_order);
            }
            let idx = merged.plans.len();
            plan_index_by_id.insert(cloned.id.clone(), idx);
            if dedup_by_text {
                plan_index_by_sig.insert(sig, idx);
            }
            merged.plans.push(cloned);
        }
    }

    merged
}

pub fn import_todos_file(
    file_path: &Path,
    mode: &str,
    current: &TodosData,
) -> Result<TodosData, String> {
    let raw = fs::read_to_string(file_path).map_err(|e| format!("读取备份文件失败: {e}"))?;
    let imported =
        serde_json::from_str::<TodosData>(&raw).map_err(|e| format!("备份文件格式无效: {e}"))?;

    if mode == "overwrite" {
        return Ok(imported);
    }

    Ok(merge_todos_data(current, &imported, false))
}

#[allow(dead_code)]
fn _dedup_helper(_items: &[TodoItem]) {}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_test_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("todo_test_{name}_{nanos}"))
    }

    fn sample_item(id: &str, text: &str, order: i64) -> TodoItem {
        TodoItem {
            id: id.to_string(),
            text: text.to_string(),
            done: false,
            done_at: None,
            starred: false,
            note: String::new(),
            from_date: None,
            moved_to_date: None,
            created_order: order,
            extra: HashMap::new(),
        }
    }

    #[test]
    fn default_todos_is_empty() {
        let todos = TodosData::default();
        assert_eq!(todos.version, 1);
        assert!(todos.days.is_empty());
        assert!(todos.dismissed_rollover_for.is_empty());
        assert!(todos.plans.is_empty());
    }

    #[test]
    fn legacy_json_without_plans_loads_cleanly() {
        let dir = temp_test_dir("legacy_no_plans");
        fs::create_dir_all(&dir).unwrap();
        let legacy_json = r#"{
            "version": 1,
            "dismissedRolloverFor": {},
            "days": {
                "2026-12-20": [
                    {
                        "id": "old_1",
                        "text": "老数据待办",
                        "done": false,
                        "doneAt": null,
                        "starred": true,
                        "note": "兼容检查",
                        "createdOrder": 1
                    }
                ]
            }
        }"#;
        fs::write(dir.join(TODOS_FILE), legacy_json).unwrap();
        let (loaded, err) = load_todos(&dir);
        assert!(err.is_none());
        assert!(loaded.plans.is_empty());
        assert_eq!(loaded.days["2026-12-20"][0].text, "老数据待办");
        let corrupt_files: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".corrupt-"))
            .collect();
        assert!(corrupt_files.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn plans_roundtrip_and_daily_backup_with_only_plans() {
        use crate::models::PlanItem;

        let dir = temp_test_dir("plans_roundtrip");
        let mut repeat_done = HashMap::new();
        repeat_done.insert("2026-12-22".to_string(), "09:30".to_string());

        let repeat_plan = PlanItem {
            id: "p_repeat_1".to_string(),
            kind: "repeat".to_string(),
            text: "每周一写周报".to_string(),
            note: "发给组长".to_string(),
            starred: true,
            created_date: "2026-12-20".to_string(),
            created_order: 1,
            repeat_freq: Some("weekly".to_string()),
            repeat_weekdays: vec![1, 3],
            repeat_month_day: None,
            start_date: None,
            end_date: None,
            done_dates: repeat_done,
            skipped_dates: vec!["2026-12-24".to_string()],
            range_done_date: None,
            range_done_at: None,
            extra: HashMap::new(),
        };

        let range_plan = PlanItem {
            id: "p_range_1".to_string(),
            kind: "range".to_string(),
            text: "完成季度总结".to_string(),
            note: String::new(),
            starred: false,
            created_date: "2026-12-25".to_string(),
            created_order: 2,
            repeat_freq: None,
            repeat_weekdays: vec![],
            repeat_month_day: None,
            start_date: Some("2026-12-25".to_string()),
            end_date: Some("2026-12-31".to_string()),
            done_dates: HashMap::new(),
            skipped_dates: vec![],
            range_done_date: Some("2026-12-28".to_string()),
            range_done_at: Some("18:05".to_string()),
            extra: HashMap::new(),
        };

        let mut todos = TodosData::default();
        todos.plans = vec![repeat_plan, range_plan];
        assert!(todos.days.is_empty());

        save_todos(&dir, &todos).unwrap();
        let (loaded, err) = load_todos(&dir);
        assert!(err.is_none());
        assert_eq!(loaded.plans.len(), 2);
        assert_eq!(loaded.plans[0].kind, "repeat");
        assert_eq!(loaded.plans[0].repeat_freq.as_deref(), Some("weekly"));
        assert_eq!(loaded.plans[0].repeat_weekdays, vec![1, 3]);
        assert_eq!(
            loaded.plans[0].done_dates.get("2026-12-22").map(String::as_str),
            Some("09:30")
        );
        assert_eq!(loaded.plans[0].skipped_dates, vec!["2026-12-24"]);
        assert_eq!(loaded.plans[1].kind, "range");
        assert_eq!(loaded.plans[1].start_date.as_deref(), Some("2026-12-25"));
        assert_eq!(loaded.plans[1].end_date.as_deref(), Some("2026-12-31"));
        assert_eq!(loaded.plans[1].range_done_date.as_deref(), Some("2026-12-28"));
        assert_eq!(loaded.plans[1].range_done_at.as_deref(), Some("18:05"));

        // Verify daily backup was written even though days is empty
        let backup_file = dir.join(BACKUPS_DIR).join(format!("todos-{}.json", local_date_stamp()));
        assert!(backup_file.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn import_merge_combines_plans_and_preview_counts_plans() {
        use crate::models::PlanItem;

        let dir = temp_test_dir("merge_plans");
        let import_path = dir.join("backup_plans.json");

        let mut local_done = HashMap::new();
        local_done.insert("2026-12-22".to_string(), "09:00".to_string());
        let mut current = TodosData::default();
        current.plans.push(PlanItem {
            id: "p_1".to_string(),
            kind: "repeat".to_string(),
            text: "每日复盘".to_string(),
            note: String::new(),
            starred: false,
            created_date: "2026-12-20".to_string(),
            created_order: 1,
            repeat_freq: Some("daily".to_string()),
            repeat_weekdays: vec![],
            repeat_month_day: None,
            start_date: None,
            end_date: None,
            done_dates: local_done,
            skipped_dates: vec!["2026-12-23".to_string()],
            range_done_date: None,
            range_done_at: None,
            extra: HashMap::new(),
        });
        current.plans.push(PlanItem {
            id: "p_range_local".to_string(),
            kind: "range".to_string(),
            text: "区间目标".to_string(),
            note: String::new(),
            starred: false,
            created_date: "2026-12-20".to_string(),
            created_order: 2,
            repeat_freq: None,
            repeat_weekdays: vec![],
            repeat_month_day: None,
            start_date: Some("2026-12-20".to_string()),
            end_date: Some("2026-12-26".to_string()),
            done_dates: HashMap::new(),
            skipped_dates: vec![],
            range_done_date: None,
            range_done_at: None,
            extra: HashMap::new(),
        });

        let mut imp_done = HashMap::new();
        imp_done.insert("2026-12-22".to_string(), "10:00".to_string()); // should keep local 09:00
        imp_done.insert("2026-12-24".to_string(), "21:15".to_string()); // should merge in
        let mut backup = TodosData::default();
        backup.plans.push(PlanItem {
            id: "p_1".to_string(),
            kind: "repeat".to_string(),
            text: "每日复盘".to_string(),
            note: String::new(),
            starred: false,
            created_date: "2026-12-20".to_string(),
            created_order: 1,
            repeat_freq: Some("daily".to_string()),
            repeat_weekdays: vec![],
            repeat_month_day: None,
            start_date: None,
            end_date: None,
            done_dates: imp_done,
            skipped_dates: vec!["2026-12-23".to_string(), "2026-12-25".to_string()],
            range_done_date: None,
            range_done_at: None,
            extra: HashMap::new(),
        });
        backup.plans.push(PlanItem {
            id: "p_range_local".to_string(),
            kind: "range".to_string(),
            text: "区间目标".to_string(),
            note: String::new(),
            starred: false,
            created_date: "2026-12-20".to_string(),
            created_order: 2,
            repeat_freq: None,
            repeat_weekdays: vec![],
            repeat_month_day: None,
            start_date: Some("2026-12-20".to_string()),
            end_date: Some("2026-12-26".to_string()),
            done_dates: HashMap::new(),
            skipped_dates: vec![],
            range_done_date: Some("2026-12-25".to_string()),
            range_done_at: Some("16:40".to_string()),
            extra: HashMap::new(),
        });
        backup.plans.push(PlanItem {
            id: "p_new".to_string(),
            kind: "repeat".to_string(),
            text: "每月缴房租".to_string(),
            note: String::new(),
            starred: true,
            created_date: "2026-12-25".to_string(),
            created_order: 0,
            repeat_freq: Some("monthly".to_string()),
            repeat_weekdays: vec![],
            repeat_month_day: Some(15),
            start_date: None,
            end_date: None,
            done_dates: HashMap::new(),
            skipped_dates: vec![],
            range_done_date: None,
            range_done_at: None,
            extra: HashMap::new(),
        });

        atomic_write_json(&import_path, &backup).unwrap();

        let preview = preview_import_file(&import_path).unwrap();
        assert_eq!(preview.total_plans, 3);

        let merged = import_todos_file(&import_path, "merge", &current).unwrap();
        assert_eq!(merged.plans.len(), 3);
        let p1 = merged.plans.iter().find(|p| p.id == "p_1").unwrap();
        assert_eq!(p1.done_dates.len(), 2);
        assert_eq!(p1.done_dates.get("2026-12-22").map(String::as_str), Some("09:00"));
        assert_eq!(p1.done_dates.get("2026-12-24").map(String::as_str), Some("21:15"));
        assert_eq!(p1.skipped_dates, vec!["2026-12-23", "2026-12-25"]);

        let pr = merged.plans.iter().find(|p| p.id == "p_range_local").unwrap();
        assert_eq!(pr.range_done_date.as_deref(), Some("2026-12-25"));
        assert_eq!(pr.range_done_at.as_deref(), Some("16:40"));

        let pnew = merged.plans.iter().find(|p| p.id == "p_new").unwrap();
        assert_eq!(pnew.created_order, 3);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn atomic_save_and_load_roundtrip() {
        let dir = temp_test_dir("roundtrip");
        let mut todos = TodosData::default();
        todos.days.insert(
            "2026-12-15".to_string(),
            vec![sample_item("t_1", "写文档", 1)],
        );
        save_todos(&dir, &todos).unwrap();
        let (loaded, err) = load_todos(&dir);
        assert!(err.is_none());
        assert_eq!(loaded.days["2026-12-15"].len(), 1);
        assert_eq!(loaded.days["2026-12-15"][0].text, "写文档");

        // Verify atomic overwrite updates content and leaves no temp files
        todos.days.insert(
            "2026-12-16".to_string(),
            vec![sample_item("t_2", "覆盖写入验证", 1)],
        );
        save_todos(&dir, &todos).unwrap();
        let (loaded2, err2) = load_todos(&dir);
        assert!(err2.is_none());
        assert_eq!(loaded2.days["2026-12-16"][0].text, "覆盖写入验证");
        let leftover_tmps: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftover_tmps.is_empty());

        let mut settings = SettingsData::default();
        settings.theme_mode = "dark".to_string();
        settings.motion_speed = 0.55;
        save_settings(&dir, &settings).unwrap();
        let (loaded_s, s_err) = load_settings(&dir);
        assert!(s_err.is_none());
        assert_eq!(loaded_s.theme_mode, "dark");
        assert!((loaded_s.motion_speed - 0.55).abs() < 1e-6);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_files_preserve_copy_and_return_error() {
        let dir = temp_test_dir("corrupt");
        fs::create_dir_all(&dir).unwrap();

        let todos_path = dir.join(TODOS_FILE);
        fs::write(&todos_path, "{ broken json").unwrap();
        let (todos, err) = load_todos(&dir);
        assert!(todos.days.is_empty());
        assert!(err.is_some());
        assert!(err.unwrap().contains("损坏"));

        let settings_path = dir.join(SETTINGS_FILE);
        fs::write(&settings_path, "not-json").unwrap();
        let (_settings, s_err) = load_settings(&dir);
        assert!(s_err.is_some());
        assert!(s_err.unwrap().contains("损坏"));

        let corrupt_files: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.contains(".corrupt-"))
            .collect();
        assert!(corrupt_files.iter().any(|n| n.starts_with("todos.json.corrupt-")));
        assert!(corrupt_files.iter().any(|n| n.starts_with("settings.json.corrupt-")));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn daily_backups_are_created_and_pruned_to_seven() {
        let dir = temp_test_dir("daily_backups");
        let mut todos = TodosData::default();
        todos.days.insert(
            "2026-12-15".to_string(),
            vec![sample_item("t_1", "备份测试", 1)],
        );

        for day in 1..=9 {
            let stamp = format!("2026-12-{day:02}");
            maybe_write_daily_backup_for_date(&dir, &todos, &stamp);
        }

        let bdir = dir.join(BACKUPS_DIR);
        let mut names: Vec<String> = fs::read_dir(&bdir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| is_daily_backup_name(n))
            .collect();
        names.sort();
        assert_eq!(names.len(), MAX_DAILY_BACKUPS);
        assert_eq!(names.first().unwrap(), "todos-2026-12-03.json");
        assert_eq!(names.last().unwrap(), "todos-2026-12-09.json");

        // Empty todos should not create a new backup
        let empty = TodosData::default();
        maybe_write_daily_backup_for_date(&dir, &empty, "2026-12-10");
        assert!(!bdir.join("todos-2026-12-10.json").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn before_import_backup_is_created_and_pruned_to_five() {
        let dir = temp_test_dir("before_import");
        let mut todos = TodosData::default();
        todos.days.insert(
            "2026-12-15".to_string(),
            vec![sample_item("t_1", "覆盖前待办", 1)],
        );
        atomic_write_json(&dir.join(TODOS_FILE), &todos).unwrap();

        for i in 1..=7 {
            let stamp = format!("20261215-1200{i:02}");
            write_before_import_backup_with_stamp(&dir, &stamp);
        }

        let bdir = dir.join(BACKUPS_DIR);
        let mut names: Vec<String> = fs::read_dir(&bdir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| is_before_import_backup_name(n))
            .collect();
        names.sort();
        assert_eq!(names.len(), MAX_BEFORE_IMPORT_BACKUPS);
        assert_eq!(names.first().unwrap(), "todos-before-import-20261215-120003.json");
        assert_eq!(names.last().unwrap(), "todos-before-import-20261215-120007.json");

        let raw = fs::read_to_string(bdir.join(names.last().unwrap())).unwrap();
        let parsed: TodosData = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed.days["2026-12-15"][0].text, "覆盖前待办");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn import_merge_dedups_and_overwrite_replaces() {
        let dir = temp_test_dir("import");
        let import_path = dir.join("backup.json");

        let mut current = TodosData::default();
        current.days.insert(
            "2026-12-15".to_string(),
            vec![sample_item("t_1", "原有待办", 1)],
        );

        let mut backup = TodosData::default();
        backup.days.insert(
            "2026-12-15".to_string(),
            vec![
                sample_item("t_1", "原有待办", 1),
                sample_item("t_dup_text", "  原有待办  ", 2),
                sample_item("t_2", "新增合并待办", 3),
            ],
        );
        backup.days.insert(
            "2026-12-14".to_string(),
            vec![sample_item("t_3", "昨日记录", 1)],
        );
        atomic_write_json(&import_path, &backup).unwrap();

        let preview = preview_import_file(&import_path).unwrap();
        assert_eq!(preview.total_days, 2);
        assert_eq!(preview.total_items, 4);

        let merged = import_todos_file(&import_path, "merge", &current).unwrap();
        assert_eq!(merged.days["2026-12-15"].len(), 2);
        assert_eq!(merged.days["2026-12-14"].len(), 1);

        let overwritten = import_todos_file(&import_path, "overwrite", &current).unwrap();
        assert_eq!(overwritten.days["2026-12-15"].len(), 3);
        assert_eq!(overwritten.days["2026-12-14"].len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unknown_extra_fields_survive_roundtrip_on_all_models() {
        let dir = temp_test_dir("extra_fields");
        fs::create_dir_all(&dir).unwrap();

        let future_todos_json = r##"{
            "version": 9,
            "futureTopLevel": { "nested": true },
            "dismissedRolloverFor": {},
            "days": {
                "2026-12-29": [
                    {
                        "id": "t_future",
                        "text": "未来版本待办",
                        "done": false,
                        "starred": false,
                        "note": "",
                        "createdOrder": 1,
                        "futurePriority": "high",
                        "futureTags": ["work", "urgent"]
                    }
                ]
            },
            "plans": [
                {
                    "id": "p_future",
                    "kind": "repeat",
                    "text": "未来计划",
                    "createdDate": "2026-12-29",
                    "createdOrder": 1,
                    "futureColor": "#ff5500"
                }
            ]
        }"##;
        fs::write(dir.join(TODOS_FILE), future_todos_json).unwrap();
        let (loaded_todos, err) = load_todos(&dir);
        assert!(err.is_none());
        // Never downgrade future schema version
        assert_eq!(loaded_todos.version, 9);
        assert!(loaded_todos.extra.contains_key("futureTopLevel"));

        save_todos(&dir, &loaded_todos).unwrap();
        let saved_todos_val: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join(TODOS_FILE)).unwrap()).unwrap();
        assert_eq!(saved_todos_val["version"], 9);
        assert_eq!(saved_todos_val["futureTopLevel"]["nested"], true);
        assert_eq!(saved_todos_val["days"]["2026-12-29"][0]["futurePriority"], "high");
        assert_eq!(saved_todos_val["days"]["2026-12-29"][0]["futureTags"][1], "urgent");
        assert_eq!(saved_todos_val["plans"][0]["futureColor"], "#ff5500");

        let future_settings_json = r#"{
            "version": 5,
            "themeMode": "dark",
            "motionSpeed": 0.7,
            "autoStart": false,
            "autoCheckUpdate": false,
            "ignoredUpdateVersion": "2.0.0",
            "futureHotkey": "Ctrl+Alt+T"
        }"#;
        fs::write(dir.join(SETTINGS_FILE), future_settings_json).unwrap();
        let (loaded_settings, s_err) = load_settings(&dir);
        assert!(s_err.is_none());
        assert_eq!(loaded_settings.version, 5);
        assert!(!loaded_settings.auto_check_update);
        assert_eq!(loaded_settings.ignored_update_version.as_deref(), Some("2.0.0"));

        save_settings(&dir, &loaded_settings).unwrap();
        let saved_settings_val: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join(SETTINGS_FILE)).unwrap()).unwrap();
        assert_eq!(saved_settings_val["version"], 5);
        assert_eq!(saved_settings_val["autoCheckUpdate"], false);
        assert_eq!(saved_settings_val["ignoredUpdateVersion"], "2.0.0");
        assert_eq!(saved_settings_val["futureHotkey"], "Ctrl+Alt+T");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn before_update_backup_prunes_independently_from_daily_and_import() {
        let dir = temp_test_dir("before_update_backups");
        let mut todos = TodosData::default();
        todos.days.insert(
            "2026-12-29".to_string(),
            vec![sample_item("t_1", "更新前待办", 1)],
        );
        atomic_write_json(&dir.join(TODOS_FILE), &todos).unwrap();
        let mut settings = SettingsData::default();
        settings.theme_mode = "dark".to_string();
        atomic_write_json(&dir.join(SETTINGS_FILE), &settings).unwrap();

        // Seed 7 daily backups and 5 before-import backups
        for day in 1..=7 {
            maybe_write_daily_backup_for_date(&dir, &todos, &format!("2026-12-{day:02}"));
        }
        for i in 1..=5 {
            write_before_import_backup_with_stamp(&dir, &format!("20261229-1000{i:02}"));
        }

        // Write 7 before-update backups including a v1.9.0 -> v1.10.0 jump
        let transitions = [
            ("1.0.0", "1.1.0", "20261229-110001"),
            ("1.1.0", "1.2.0", "20261229-110002"),
            ("1.2.0", "1.8.0", "20261229-110003"),
            ("1.8.0", "1.9.0", "20261229-110004"),
            ("1.9.0", "1.10.0", "20261229-110005"),
            ("1.10.0", "1.11.0", "20261229-110006"),
            ("1.11.0", "2.0.0", "20261229-110007"),
        ];
        for (old_v, new_v, stamp) in transitions {
            write_before_update_backup_with_stamp(&dir, old_v, new_v, stamp).unwrap();
        }

        let bdir = dir.join(BACKUPS_DIR);
        let all_names: Vec<String> = fs::read_dir(&bdir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();

        let daily_count = all_names.iter().filter(|n| is_daily_backup_name(n)).count();
        let import_count = all_names.iter().filter(|n| is_before_import_backup_name(n)).count();
        let mut update_todos: Vec<String> = all_names
            .iter()
            .filter(|n| is_before_update_todos_backup_name(n))
            .cloned()
            .collect();
        let mut update_settings: Vec<String> = all_names
            .iter()
            .filter(|n| is_before_update_settings_backup_name(n))
            .cloned()
            .collect();

        update_todos.sort_by_key(|n| before_update_sort_key(n));
        update_settings.sort_by_key(|n| before_update_sort_key(n));

        assert_eq!(daily_count, MAX_DAILY_BACKUPS);
        assert_eq!(import_count, MAX_BEFORE_IMPORT_BACKUPS);
        assert_eq!(update_todos.len(), MAX_BEFORE_UPDATE_BACKUPS);
        assert_eq!(update_settings.len(), MAX_BEFORE_UPDATE_BACKUPS);
        assert_eq!(
            update_todos.first().unwrap(),
            "todos-before-update-v1.2.0-to-v1.8.0-20261229-110003.json"
        );
        assert_eq!(
            update_todos.last().unwrap(),
            "todos-before-update-v1.11.0-to-v2.0.0-20261229-110007.json"
        );
        assert_eq!(
            update_settings.first().unwrap(),
            "settings-before-update-v1.2.0-to-v1.8.0-20261229-110003.json"
        );
        assert_eq!(
            update_settings.last().unwrap(),
            "settings-before-update-v1.11.0-to-v2.0.0-20261229-110007.json"
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn migrate_helpers_handle_noop_bump_and_future_versions() {
        let mut todos = TodosData::default();
        assert!(!migrate_todos_data(&mut todos));
        assert_eq!(todos.version, CURRENT_TODOS_SCHEMA_VERSION);

        todos.version = 0;
        assert!(migrate_todos_data(&mut todos));
        assert_eq!(todos.version, CURRENT_TODOS_SCHEMA_VERSION);

        todos.version = 99;
        assert!(!migrate_todos_data(&mut todos));
        assert_eq!(todos.version, 99);

        let mut settings = SettingsData::default();
        assert!(!migrate_settings_data(&mut settings));
        assert_eq!(settings.version, CURRENT_SETTINGS_SCHEMA_VERSION);

        settings.version = 0;
        assert!(migrate_settings_data(&mut settings));
        assert_eq!(settings.version, CURRENT_SETTINGS_SCHEMA_VERSION);

        settings.version = 42;
        assert!(!migrate_settings_data(&mut settings));
        assert_eq!(settings.version, 42);
    }

    #[test]
    fn load_migrates_v0_with_before_update_backup_and_skips_corrupt() {
        let dir = temp_test_dir("load_migrate_v0");
        fs::create_dir_all(&dir).unwrap();
        let v0_todos = r#"{ "version": 0, "dismissedRolloverFor": {}, "days": {}, "plans": [] }"#;
        fs::write(dir.join(TODOS_FILE), v0_todos).unwrap();
        let (loaded, err) = load_todos(&dir);
        assert!(err.is_none());
        assert_eq!(loaded.version, CURRENT_TODOS_SCHEMA_VERSION);

        let bdir = dir.join(BACKUPS_DIR);
        let has_backup = fs::read_dir(&bdir)
            .unwrap()
            .filter_map(|e| e.ok())
            .any(|e| is_before_update_todos_backup_name(&e.file_name().to_string_lossy()));
        assert!(has_backup);

        // Persisted file should now be version 1
        let persisted: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join(TODOS_FILE)).unwrap()).unwrap();
        assert_eq!(persisted["version"], 1);

        // Corrupt settings should NOT trigger migration or overwrite
        let corrupt = "{ bad";
        fs::write(dir.join(SETTINGS_FILE), corrupt).unwrap();
        let (_s, s_err) = load_settings(&dir);
        assert!(s_err.is_some());
        assert_eq!(fs::read_to_string(dir.join(SETTINGS_FILE)).unwrap(), corrupt);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn is_dir_writable_reports_existing_dir_accurately() {
        let dir = temp_test_dir("writable_probe");
        assert!(!is_dir_writable(&dir));
        fs::create_dir_all(&dir).unwrap();
        assert!(is_dir_writable(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_text_file_validates_utf8_dir_missing_and_size_cap() {
        let dir = temp_test_dir("read_text_file");
        fs::create_dir_all(&dir).unwrap();

        let valid = dir.join("note.md");
        fs::write(&valid, "# 复盘\n- [ ] 完成测试\n").unwrap();
        assert_eq!(read_text_file(&valid).unwrap(), "# 复盘\n- [ ] 完成测试\n");

        let missing = dir.join("missing.md");
        assert!(read_text_file(&missing).unwrap_err().contains("不存在"));

        assert!(read_text_file(&dir).unwrap_err().contains("目录"));

        let bad_utf8 = dir.join("bad.md");
        fs::write(&bad_utf8, [0xff, 0xfe, 0x00]).unwrap();
        assert!(read_text_file(&bad_utf8).unwrap_err().contains("UTF-8"));

        let oversized = dir.join("big.md");
        let f = fs::File::create(&oversized).unwrap();
        f.set_len(MAX_READ_TEXT_BYTES + 1).unwrap();
        assert!(read_text_file(&oversized).unwrap_err().contains("过大"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn merge_todos_data_dedup_by_text_preserves_progress_fills_note_and_dedups_plans() {
        use crate::models::PlanItem;

        let mut current = TodosData::default();
        let mut local_item = sample_item("local_1", "整理周报", 1);
        local_item.done = true;
        local_item.done_at = Some("10:30".to_string());
        local_item.note = String::new();
        let mut local_with_note = sample_item("local_2", "提交报销", 2);
        local_with_note.note = "已有本地备注".to_string();
        current.days.insert(
            "2026-12-29".to_string(),
            vec![local_item, local_with_note],
        );

        let mut local_plan_done = HashMap::new();
        local_plan_done.insert("2026-12-28".to_string(), "09:00".to_string());
        current.plans.push(PlanItem {
            id: "plan_local".to_string(),
            kind: "repeat".to_string(),
            text: "每日复盘".to_string(),
            note: String::new(),
            starred: false,
            created_date: "2026-12-20".to_string(),
            created_order: 1,
            repeat_freq: Some("daily".to_string()),
            repeat_weekdays: vec![],
            repeat_month_day: None,
            start_date: None,
            end_date: None,
            done_dates: local_plan_done,
            skipped_dates: vec!["2026-12-27".to_string()],
            range_done_date: None,
            range_done_at: None,
            extra: HashMap::new(),
        });

        let mut incoming = TodosData::default();
        let mut md_dup_1 = sample_item("md_1", "  整理周报  ", 1);
        md_dup_1.done = false; // must NOT clobber local done=true
        md_dup_1.starred = true;
        md_dup_1.note = "补充的备注".to_string();
        md_dup_1.from_date = Some("2026-12-28".to_string());

        let mut md_dup_2 = sample_item("md_2", "提交报销", 2);
        md_dup_2.note = "不应覆盖已有备注".to_string();

        let md_new = sample_item("md_3", "新增任务", 0);
        let md_new_dup = sample_item("md_4", " 新增任务 ", 0); // dup inside incoming itself
        incoming.days.insert(
            "2026-12-29".to_string(),
            vec![md_dup_1, md_dup_2, md_new, md_new_dup],
        );

        let mut inc_plan_done = HashMap::new();
        inc_plan_done.insert("2026-12-28".to_string(), "11:00".to_string()); // keep local 09:00
        inc_plan_done.insert("2026-12-29".to_string(), "21:00".to_string()); // merge in
        incoming.plans.push(PlanItem {
            id: "plan_md_new_id".to_string(), // different ID, same signature
            kind: "repeat".to_string(),
            text: " 每日复盘 ".to_string(),
            note: "计划备注".to_string(),
            starred: true,
            created_date: "2026-12-20".to_string(),
            created_order: 1,
            repeat_freq: Some("daily".to_string()),
            repeat_weekdays: vec![],
            repeat_month_day: None,
            start_date: None,
            end_date: None,
            done_dates: inc_plan_done,
            skipped_dates: vec!["2026-12-27".to_string(), "2026-12-26".to_string()],
            range_done_date: None,
            range_done_at: None,
            extra: HashMap::new(),
        });

        let merged = merge_todos_data(&current, &incoming, true);
        let items = &merged.days["2026-12-29"];
        assert_eq!(items.len(), 3);
        assert!(items[0].done);
        assert_eq!(items[0].done_at.as_deref(), Some("10:30"));
        assert_eq!(items[0].note, "补充的备注");
        assert!(items[0].starred);
        assert_eq!(items[1].note, "已有本地备注");
        assert_eq!(items[2].text, "新增任务");
        assert_eq!(items[2].created_order, 3);

        // Repeating the exact same merge should produce zero duplicates
        let merged_twice = merge_todos_data(&merged, &incoming, true);
        assert_eq!(merged_twice.days["2026-12-29"].len(), 3);
        assert_eq!(merged_twice.plans.len(), 1);

        let plan = &merged.plans[0];
        assert_eq!(plan.id, "plan_local");
        assert_eq!(plan.done_dates.get("2026-12-28").map(String::as_str), Some("09:00"));
        assert_eq!(plan.done_dates.get("2026-12-29").map(String::as_str), Some("21:00"));
        assert_eq!(plan.skipped_dates, vec!["2026-12-27", "2026-12-26"]);
        assert_eq!(plan.note, "计划备注");
        assert!(plan.starred);
    }
}
