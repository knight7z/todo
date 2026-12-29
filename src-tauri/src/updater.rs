use crate::models::{UpdateCheckResult, UpdateProgressPayload};
use crate::storage;
use crate::window_mgr::AppRuntimeState;
use base64::Engine;
use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::UpdaterExt;

pub const UPDATE_MANIFEST_URL: &str =
    "https://github.com/knight7z/todo/releases/latest/download/latest.json";
pub const RELEASES_LATEST_URL: &str = "https://github.com/knight7z/todo/releases/latest";
pub const RELEASE_URL_PREFIX: &str = "https://github.com/knight7z/todo/";
pub const UPDATE_PROGRESS_EVENT: &str = "update:progress";

const MAX_PORTABLE_ZIP_BYTES: u64 = 250 * 1024 * 1024;
const MAX_PORTABLE_EXE_BYTES: u64 = 200 * 1024 * 1024;

static UPDATE_TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Deserialize)]
pub struct ManifestPlatformEntry {
    pub url: String,
    pub signature: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateManifest {
    pub version: String,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub pub_date: Option<String>,
    #[serde(default)]
    pub platforms: HashMap<String, ManifestPlatformEntry>,
    #[serde(default)]
    pub portable: Option<ManifestPlatformEntry>,
}

#[derive(Default)]
pub struct UpdateState {
    pub latest_manifest: Mutex<Option<UpdateManifest>>,
    pub latest_result: Mutex<Option<UpdateCheckResult>>,
    pub pending_installer_bytes: Mutex<Option<Vec<u8>>>,
    pub pending_installer_update: Mutex<Option<tauri_plugin_updater::Update>>,
    pub pending_portable_exe: Mutex<Option<PathBuf>>,
    pub downloaded_version: Mutex<Option<String>>,
}

fn emit_progress(
    app: &AppHandle,
    stage: &str,
    percent: f64,
    downloaded: u64,
    total: Option<u64>,
    message: Option<String>,
) {
    let payload = UpdateProgressPayload {
        stage: stage.to_string(),
        percent: percent.clamp(0.0, 100.0),
        downloaded,
        total,
        message,
    };
    let _ = app.emit(UPDATE_PROGRESS_EVENT, &payload);
}

pub fn normalize_version(ver: &str) -> String {
    ver.trim().trim_start_matches(['v', 'V']).to_string()
}

pub fn is_newer_version(current: &str, latest: &str) -> Result<bool, String> {
    let cur_str = normalize_version(current);
    let lat_str = normalize_version(latest);
    let cur = semver::Version::parse(&cur_str)
        .map_err(|e| format!("当前版本号格式无效 ({current}): {e}"))?;
    let lat = semver::Version::parse(&lat_str)
        .map_err(|e| format!("远程版本号格式无效 ({latest}): {e}"))?;
    Ok(lat > cur)
}

pub fn parse_manifest_str(raw: &str) -> Result<UpdateManifest, String> {
    serde_json::from_str::<UpdateManifest>(raw)
        .map_err(|e| format!("解析更新清单 latest.json 失败: {e}"))
}

pub fn parse_manifest_to_result(
    manifest: &UpdateManifest,
    current_version: &str,
    is_portable: bool,
    portable_writable: bool,
) -> Result<UpdateCheckResult, String> {
    let latest_clean = normalize_version(&manifest.version);
    let has_update = is_newer_version(current_version, &latest_clean)?;
    let download_url = if is_portable {
        manifest.portable.as_ref().map(|p| p.url.clone())
    } else {
        manifest
            .platforms
            .get("windows-x86_64")
            .or_else(|| manifest.platforms.get("windows-x86_64-nsis"))
            .map(|p| p.url.clone())
    };
    let release_url = if has_update {
        format!("{RELEASE_URL_PREFIX}releases/tag/v{latest_clean}")
    } else {
        RELEASES_LATEST_URL.to_string()
    };
    Ok(UpdateCheckResult {
        has_update,
        current_version: normalize_version(current_version),
        latest_version: Some(latest_clean),
        notes: manifest.notes.clone(),
        pub_date: manifest.pub_date.clone(),
        is_portable,
        portable_writable,
        release_url,
        download_url,
    })
}

pub fn is_allowed_release_url(url: &str) -> bool {
    if !url.starts_with(RELEASE_URL_PREFIX) {
        return false;
    }
    if url.chars().any(|c| {
        c.is_control()
            || c.is_whitespace()
            || matches!(
                c,
                '"' | '\'' | '\\' | '<' | '>' | '|' | '&' | ';' | '^' | '`' | '$'
            )
    }) {
        return false;
    }
    true
}

fn current_exe_path() -> Result<PathBuf, String> {
    std::env::current_exe().map_err(|e| format!("无法获取当前程序路径: {e}"))
}

fn current_exe_dir() -> Option<PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
}

pub fn is_portable_dir_writable() -> bool {
    current_exe_dir()
        .map(|d| storage::is_dir_writable(&d))
        .unwrap_or(false)
}

/// Quietly remove leftover `Todo.exe.bak` and `Todo.exe.new` next to the running exe on startup.
pub fn cleanup_old_exe_backup() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Some(file_name) = exe.file_name().and_then(|n| n.to_str()) else {
        return;
    };
    let Some(dir) = exe.parent() else {
        return;
    };
    for suffix in [".bak", ".new"] {
        let candidate = dir.join(format!("{file_name}{suffix}"));
        if candidate.exists() {
            let _ = fs::remove_file(&candidate);
        }
    }
}

fn read_updater_pubkey(app: &AppHandle) -> Result<String, String> {
    let updater_cfg = app
        .config()
        .plugins
        .0
        .get("updater")
        .ok_or_else(|| "未找到 plugins.updater 配置".to_string())?;
    let pubkey = updater_cfg
        .get("pubkey")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "未配置更新签名公钥 (plugins.updater.pubkey)".to_string())?;
    Ok(pubkey)
}

fn decode_minisign_text(raw: &str, label: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(format!("{label}为空"));
    }
    if trimmed.starts_with("untrusted comment:") {
        return Ok(trimmed.to_string());
    }
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(trimmed)
        .map_err(|e| format!("{label} Base64 解码失败: {e}"))?;
    String::from_utf8(decoded).map_err(|e| format!("{label}不是有效的 UTF-8 文本: {e}"))
}

pub fn verify_minisign_signature(
    data: &[u8],
    signature_b64_or_raw: &str,
    pubkey_b64_or_raw: &str,
) -> Result<(), String> {
    let pubkey_text = decode_minisign_text(pubkey_b64_or_raw, "更新公钥")?;
    let sig_text = decode_minisign_text(signature_b64_or_raw, "更新签名")?;
    let pk = minisign_verify::PublicKey::decode(&pubkey_text)
        .map_err(|e| format!("解析更新公钥失败: {e}"))?;
    let sig = minisign_verify::Signature::decode(&sig_text)
        .map_err(|e| format!("解析更新签名失败: {e}"))?;
    pk.verify(data, &sig, false)
        .map_err(|e| format!("更新包签名校验失败: {e}"))
}

/// Extract ONLY root-level `Todo.exe` from a portable update zip.
/// Rejects the entire archive if any entry contains unsafe path traversal components.
pub fn extract_todo_exe_from_zip(zip_path: &Path, dest_exe_path: &Path) -> Result<(), String> {
    let file = fs::File::open(zip_path).map_err(|e| format!("打开更新压缩包失败: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("解析更新压缩包失败: {e}"))?;

    let mut todo_entry_idx: Option<usize> = None;
    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| format!("读取压缩包条目失败: {e}"))?;
        let enclosed = entry
            .enclosed_name()
            .ok_or_else(|| "更新压缩包包含不安全路径（已拒绝解压）".to_string())?;
        if entry.is_dir() {
            continue;
        }
        let mut comps = enclosed.components();
        if let (Some(Component::Normal(first)), None) = (comps.next(), comps.next()) {
            if first.to_string_lossy().eq_ignore_ascii_case("Todo.exe") {
                if todo_entry_idx.is_some() {
                    return Err("更新压缩包包含多个 Todo.exe".to_string());
                }
                todo_entry_idx = Some(i);
            }
        }
    }

    let idx =
        todo_entry_idx.ok_or_else(|| "更新压缩包根目录未找到 Todo.exe".to_string())?;
    let mut entry = archive
        .by_index(idx)
        .map_err(|e| format!("读取 Todo.exe 条目失败: {e}"))?;

    let mut buf = Vec::new();
    entry
        .by_ref()
        .take(MAX_PORTABLE_EXE_BYTES + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("解压 Todo.exe 失败: {e}"))?;
    if buf.len() as u64 > MAX_PORTABLE_EXE_BYTES {
        return Err("解压后的 Todo.exe 超出大小上限".to_string());
    }
    if buf.is_empty() {
        return Err("解压后的 Todo.exe 为空".to_string());
    }
    storage::atomic_write_bytes(dest_exe_path, &buf)?;
    Ok(())
}

fn escape_batch_value(value: &str) -> Result<String, String> {
    if value.contains(['\r', '\n', '"', '\0']) {
        return Err("路径包含非法字符，无法生成更新脚本".to_string());
    }
    Ok(value.replace('%', "%%"))
}

fn build_portable_swap_cmd(
    target_exe: &Path,
    temp_new_exe: &Path,
    pid: u32,
) -> Result<String, String> {
    let exe_name = target_exe
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "无法解析目标可执行文件名".to_string())?;
    let exe_dir = target_exe
        .parent()
        .ok_or_else(|| "无法解析目标程序目录".to_string())?;
    let backup_exe = exe_dir.join(format!("{exe_name}.bak"));
    let staged_exe = exe_dir.join(format!("{exe_name}.new"));

    let target_s = escape_batch_value(&target_exe.to_string_lossy())?;
    let target_dir_s = escape_batch_value(&exe_dir.to_string_lossy())?;
    let backup_s = escape_batch_value(&backup_exe.to_string_lossy())?;
    let staged_s = escape_batch_value(&staged_exe.to_string_lossy())?;
    let temp_new_s = escape_batch_value(&temp_new_exe.to_string_lossy())?;

    Ok(format!(
        "@echo off\r\n\
chcp 65001 >nul\r\n\
set \"TARGET={target_s}\"\r\n\
set \"TARGET_DIR={target_dir_s}\"\r\n\
set \"BACKUP={backup_s}\"\r\n\
set \"STAGED={staged_s}\"\r\n\
set \"TEMP_NEW={temp_new_s}\"\r\n\
set \"OLDPID={pid}\"\r\n\
set /a TRIES=0\r\n\
:wait_loop\r\n\
tasklist /FI \"PID eq %OLDPID%\" /FO CSV /NH 2>nul | findstr /R /C:\"^\\\"[^\\\"]*\\\",\\\"%OLDPID%\\\",\" >nul\r\n\
if not errorlevel 1 (\r\n\
  set /a TRIES+=1\r\n\
  if %TRIES% GEQ 60 goto :fail_timeout\r\n\
  ping -n 2 127.0.0.1 >nul\r\n\
  goto :wait_loop\r\n\
)\r\n\
copy /y \"%TEMP_NEW%\" \"%STAGED%\" >nul 2>&1\r\n\
if errorlevel 1 goto :fail_stage\r\n\
if exist \"%BACKUP%\" del /f /q \"%BACKUP%\" >nul 2>&1\r\n\
move /y \"%TARGET%\" \"%BACKUP%\" >nul 2>&1\r\n\
if errorlevel 1 goto :fail_backup\r\n\
move /y \"%STAGED%\" \"%TARGET%\" >nul 2>&1\r\n\
if errorlevel 1 goto :rollback\r\n\
del /f /q \"%TEMP_NEW%\" >nul 2>&1\r\n\
start \"\" /D \"%TARGET_DIR%\" \"%TARGET%\"\r\n\
if errorlevel 1 goto :rollback\r\n\
goto :cleanup\r\n\
:rollback\r\n\
if exist \"%STAGED%\" del /f /q \"%STAGED%\" >nul 2>&1\r\n\
if exist \"%BACKUP%\" move /y \"%BACKUP%\" \"%TARGET%\" >nul 2>&1\r\n\
start \"\" /D \"%TARGET_DIR%\" \"%TARGET%\"\r\n\
goto :cleanup\r\n\
:fail_backup\r\n\
if exist \"%STAGED%\" del /f /q \"%STAGED%\" >nul 2>&1\r\n\
:fail_stage\r\n\
:fail_timeout\r\n\
:cleanup\r\n\
del \"%~f0\" >nul 2>&1\r\n"
    ))
}

fn spawn_portable_swap_script(target_exe: &Path, temp_new_exe: &Path) -> Result<(), String> {
    let pid = std::process::id();
    let script_content = build_portable_swap_cmd(target_exe, temp_new_exe, pid)?;
    let seq = UPDATE_TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let script_path = std::env::temp_dir().join(format!("todo-swap-{pid}-{seq}.cmd"));
    storage::atomic_write_text(&script_path, &script_content)?;

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = std::process::Command::new("cmd.exe");
        cmd.arg("/C")
            .arg(&script_path)
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        cmd.spawn()
            .map_err(|e| format!("启动更新替换脚本失败: {e}"))?;
        Ok(())
    }

    #[cfg(not(windows))]
    {
        let _ = script_path;
        Err("便携版自替换仅支持 Windows".to_string())
    }
}

fn build_http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent(format!("Todo-Updater/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))
}

async fn fetch_manifest() -> Result<UpdateManifest, String> {
    let client = build_http_client(20)?;
    let resp = client
        .get(UPDATE_MANIFEST_URL)
        .send()
        .await
        .map_err(|e| format!("检查更新失败（网络错误）: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("检查更新失败（HTTP {}）", resp.status()));
    }
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取更新信息失败: {e}"))?;
    parse_manifest_str(&text)
}

async fn download_portable_and_verify(
    app: &AppHandle,
    entry: &ManifestPlatformEntry,
    pubkey: &str,
) -> Result<PathBuf, String> {
    if !entry.url.starts_with("https://") {
        return Err("更新包地址不是安全的 HTTPS 链接".to_string());
    }
    let client = build_http_client(180)?;
    let mut resp = client
        .get(&entry.url)
        .send()
        .await
        .map_err(|e| format!("下载更新包失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载更新包失败（HTTP {}）", resp.status()));
    }

    let total = resp.content_length();
    if let Some(t) = total {
        if t > MAX_PORTABLE_ZIP_BYTES {
            return Err("更新包体积超出安全限制".to_string());
        }
    }

    let pid = std::process::id();
    let seq = UPDATE_TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let temp_zip = std::env::temp_dir().join(format!("todo-update-{pid}-{seq}.zip"));
    let temp_exe = std::env::temp_dir().join(format!("todo-update-{pid}-{seq}.exe"));

    let mut file =
        fs::File::create(&temp_zip).map_err(|e| format!("创建临时更新文件失败: {e}"))?;
    let mut downloaded: u64 = 0;
    let mut last_pct_emit: f64 = -1.0;

    emit_progress(app, "downloading", 0.0, 0, total, None);

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| {
            let _ = fs::remove_file(&temp_zip);
            format!("下载更新数据中断: {e}")
        })?
    {
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if downloaded > MAX_PORTABLE_ZIP_BYTES {
            drop(file);
            let _ = fs::remove_file(&temp_zip);
            return Err("更新包体积超出安全限制".to_string());
        }
        if let Err(e) = file.write_all(&chunk) {
            drop(file);
            let _ = fs::remove_file(&temp_zip);
            return Err(format!("写入临时更新文件失败: {e}"));
        }
        let pct = match total {
            Some(t) if t > 0 => (downloaded as f64 / t as f64) * 100.0,
            _ => 0.0,
        };
        if total.is_none() || (pct - last_pct_emit) >= 1.0 || Some(downloaded) == total {
            last_pct_emit = pct;
            emit_progress(app, "downloading", pct, downloaded, total, None);
        }
    }
    if let Err(e) = file.flush().and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&temp_zip);
        return Err(format!("刷新临时更新文件失败: {e}"));
    }
    drop(file);

    // Mandatory cryptographic signature verification BEFORE extracting or touching Todo.exe.
    emit_progress(app, "verifying", 100.0, downloaded, total, None);
    let zip_bytes = fs::read(&temp_zip).map_err(|e| {
        let _ = fs::remove_file(&temp_zip);
        format!("读取更新压缩包失败: {e}")
    })?;
    if let Err(e) = verify_minisign_signature(&zip_bytes, &entry.signature, pubkey) {
        let _ = fs::remove_file(&temp_zip);
        return Err(e);
    }
    drop(zip_bytes);

    // Extract ONLY root-level Todo.exe into %TEMP%.
    emit_progress(app, "extracting", 100.0, downloaded, total, None);
    let extract_res = extract_todo_exe_from_zip(&temp_zip, &temp_exe);
    let _ = fs::remove_file(&temp_zip);
    if let Err(e) = extract_res {
        let _ = fs::remove_file(&temp_exe);
        return Err(e);
    }

    Ok(temp_exe)
}

#[cfg(windows)]
fn open_url_in_browser(url: &str) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;

    extern "system" {
        fn ShellExecuteW(
            hwnd: *mut std::ffi::c_void,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> isize;
    }

    const SW_SHOWNORMAL: i32 = 1;
    let op: Vec<u16> = std::ffi::OsStr::new("open")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let target: Vec<u16> = std::ffi::OsStr::new(url)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let rc = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            op.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if rc <= 32 {
        Err(format!("无法打开浏览器（错误码 {rc}）"))
    } else {
        Ok(())
    }
}

#[cfg(not(windows))]
fn open_url_in_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(url).status();
    #[cfg(not(target_os = "macos"))]
    let status = std::process::Command::new("xdg-open").arg(url).status();
    match status {
        Ok(s) if s.success() => Ok(()),
        Ok(s) => Err(format!("打开浏览器失败（退出码 {s}）")),
        Err(e) => Err(format!("无法打开浏览器: {e}")),
    }
}

#[tauri::command]
pub fn get_app_version_cmd(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
pub async fn check_update_cmd(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    update_state: State<'_, UpdateState>,
    manual: bool,
) -> Result<UpdateCheckResult, String> {
    if manual {
        emit_progress(&app, "checking", 0.0, 0, None, None);
    }
    let current_version = app.package_info().version.to_string();
    let is_portable = *state.is_portable.lock().unwrap();
    let portable_writable = if is_portable {
        is_portable_dir_writable()
    } else {
        true
    };

    let manifest = match fetch_manifest().await {
        Ok(m) => m,
        Err(e) => {
            if manual {
                emit_progress(&app, "error", 0.0, 0, None, Some(e.clone()));
            }
            return Err(e);
        }
    };

    let result = parse_manifest_to_result(
        &manifest,
        &current_version,
        is_portable,
        portable_writable,
    )?;

    *update_state.latest_manifest.lock().unwrap() = Some(manifest);
    *update_state.latest_result.lock().unwrap() = Some(result.clone());
    Ok(result)
}

#[tauri::command]
pub async fn download_update_cmd(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    update_state: State<'_, UpdateState>,
) -> Result<UpdateCheckResult, String> {
    let is_portable = *state.is_portable.lock().unwrap();
    let current_version = app.package_info().version.to_string();

    // Ensure we have fresh check result / manifest.
    let mut cached_manifest = update_state.latest_manifest.lock().unwrap().clone();
    let mut cached_result = update_state.latest_result.lock().unwrap().clone();
    if cached_manifest.is_none() || cached_result.is_none() {
        let m = fetch_manifest().await.map_err(|e| {
            emit_progress(&app, "error", 0.0, 0, None, Some(e.clone()));
            e
        })?;
        let portable_writable = if is_portable {
            is_portable_dir_writable()
        } else {
            true
        };
        let r = parse_manifest_to_result(&m, &current_version, is_portable, portable_writable)?;
        *update_state.latest_manifest.lock().unwrap() = Some(m.clone());
        *update_state.latest_result.lock().unwrap() = Some(r.clone());
        cached_manifest = Some(m);
        cached_result = Some(r);
    }

    let manifest = cached_manifest.unwrap();
    let result = cached_result.unwrap();
    if !result.has_update {
        return Err("当前已是最新版本".to_string());
    }

    if is_portable {
        if !is_portable_dir_writable() {
            let msg = "便携版目录不可写，请前往发布页手动下载更新".to_string();
            emit_progress(&app, "error", 0.0, 0, None, Some(msg.clone()));
            return Err(msg);
        }
        let entry = manifest.portable.as_ref().ok_or_else(|| {
            let msg = "当前版本未提供便携版更新包，请前往发布页下载".to_string();
            emit_progress(&app, "error", 0.0, 0, None, Some(msg.clone()));
            msg
        })?;
        let pubkey = read_updater_pubkey(&app).map_err(|e| {
            emit_progress(&app, "error", 0.0, 0, None, Some(e.clone()));
            e
        })?;
        let temp_exe = match download_portable_and_verify(&app, entry, &pubkey).await {
            Ok(p) => p,
            Err(e) => {
                emit_progress(&app, "error", 0.0, 0, None, Some(e.clone()));
                return Err(e);
            }
        };

        // Clean up any previous staged temp exe.
        if let Some(old_temp) = update_state
            .pending_portable_exe
            .lock()
            .unwrap()
            .replace(temp_exe)
        {
            let _ = fs::remove_file(old_temp);
        }
        *update_state.downloaded_version.lock().unwrap() = result.latest_version.clone();
        emit_progress(&app, "ready", 100.0, 0, None, None);
        Ok(result)
    } else {
        let updater = app.updater().map_err(|e| {
            let msg = format!("初始化安装版更新器失败: {e}");
            emit_progress(&app, "error", 0.0, 0, None, Some(msg.clone()));
            msg
        })?;
        let update = updater
            .check()
            .await
            .map_err(|e| {
                let msg = format!("获取安装版更新信息失败: {e}");
                emit_progress(&app, "error", 0.0, 0, None, Some(msg.clone()));
                msg
            })?
            .ok_or_else(|| {
                let msg = "未检测到可用的安装版更新包".to_string();
                emit_progress(&app, "error", 0.0, 0, None, Some(msg.clone()));
                msg
            })?;

        let app_for_progress = app.clone();
        let downloaded_acc = std::sync::Arc::new(AtomicU64::new(0));
        let last_pct = std::sync::Arc::new(Mutex::new(-1.0_f64));
        let acc_clone = downloaded_acc.clone();
        let pct_clone = last_pct.clone();

        emit_progress(&app, "downloading", 0.0, 0, None, None);

        let bytes = update
            .download(
                move |chunk_len, content_len| {
                    let dl = acc_clone.fetch_add(chunk_len as u64, Ordering::Relaxed)
                        + chunk_len as u64;
                    let pct = match content_len {
                        Some(t) if t > 0 => (dl as f64 / t as f64) * 100.0,
                        _ => 0.0,
                    };
                    let mut guard = pct_clone.lock().unwrap();
                    if content_len.is_none() || (pct - *guard) >= 1.0 || Some(dl) == content_len {
                        *guard = pct;
                        emit_progress(&app_for_progress, "downloading", pct, dl, content_len, None);
                    }
                },
                || {},
            )
            .await
            .map_err(|e| {
                let msg = format!("下载安装版更新包失败: {e}");
                emit_progress(&app, "error", 0.0, 0, None, Some(msg.clone()));
                msg
            })?;

        let total_len = bytes.len() as u64;
        *update_state.pending_installer_bytes.lock().unwrap() = Some(bytes);
        *update_state.pending_installer_update.lock().unwrap() = Some(update);
        *update_state.downloaded_version.lock().unwrap() = result.latest_version.clone();
        emit_progress(&app, "ready", 100.0, total_len, Some(total_len), None);
        Ok(result)
    }
}

#[tauri::command]
pub async fn install_and_restart_cmd(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    update_state: State<'_, UpdateState>,
) -> Result<(), String> {
    let is_portable = *state.is_portable.lock().unwrap();
    let old_version = app.package_info().version.to_string();
    let new_version = update_state
        .downloaded_version
        .lock()
        .unwrap()
        .clone()
        .or_else(|| {
            update_state
                .latest_result
                .lock()
                .unwrap()
                .as_ref()
                .and_then(|r| r.latest_version.clone())
        })
        .unwrap_or_else(|| "next".to_string());

    // Step 1: backup raw todos.json & settings.json while holding io_lock briefly
    // (never overwrites live files even if load errors exist).
    emit_progress(&app, "backing_up", 100.0, 0, None, None);
    {
        let _io = state.io_lock.lock().unwrap();
        let data_dir = state.data_dir.lock().unwrap().clone();
        if let Err(e) = storage::write_before_update_backup(&data_dir, &old_version, &new_version) {
            let msg = format!("更新前备份用户数据失败，已取消更新: {e}");
            emit_progress(&app, "error", 0.0, 0, None, Some(msg.clone()));
            return Err(msg);
        }
    }

    // Step 2: perform mode-specific replacement & restart.
    if is_portable {
        if !is_portable_dir_writable() {
            let msg = "便携版目录不可写，请前往发布页手动更新".to_string();
            emit_progress(&app, "error", 0.0, 0, None, Some(msg.clone()));
            return Err(msg);
        }
        let temp_exe = update_state
            .pending_portable_exe
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| "未找到已下载的便携版更新文件，请重新下载".to_string())?;
        if !temp_exe.exists() {
            return Err("已下载的更新临时文件已失效，请重新下载".to_string());
        }
        let target_exe = current_exe_path()?;
        if let Err(e) = spawn_portable_swap_script(&target_exe, &temp_exe) {
            emit_progress(&app, "error", 0.0, 0, None, Some(e.clone()));
            return Err(e);
        }
        app.exit(0);
        Ok(())
    } else {
        let update = update_state
            .pending_installer_update
            .lock()
            .unwrap()
            .take()
            .ok_or_else(|| "未找到已下载的安装版更新，请重新下载".to_string())?;
        let bytes = update_state
            .pending_installer_bytes
            .lock()
            .unwrap()
            .take()
            .ok_or_else(|| "未找到已下载的安装包数据，请重新下载".to_string())?;

        if let Err(e) = update.install(bytes) {
            let msg = format!("安装更新失败: {e}");
            emit_progress(&app, "error", 0.0, 0, None, Some(msg.clone()));
            return Err(msg);
        }
        app.restart();
    }
}

#[tauri::command]
pub fn open_release_page_cmd(url: String) -> Result<(), String> {
    if !is_allowed_release_url(&url) {
        return Err("拒绝打开非受信任的发布页链接".to_string());
    }
    open_url_in_browser(&url)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_test_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("todo_updater_test_{name}_{nanos}"))
    }

    #[test]
    fn manifest_parsing_and_semver_comparison() {
        let sample = r#"{
            "version": "v1.2.0",
            "notes": "支持自动更新与无损升级",
            "pub_date": "2026-12-29T06:00:00Z",
            "platforms": {
                "windows-x86_64": {
                    "url": "https://github.com/knight7z/todo/releases/download/v1.2.0/Todo_1.2.0_x64-setup.exe",
                    "signature": "SIG_INSTALLER"
                }
            },
            "portable": {
                "url": "https://github.com/knight7z/todo/releases/download/v1.2.0/Todo-Portable-v1.2.0.zip",
                "signature": "SIG_PORTABLE"
            }
        }"#;
        let manifest = parse_manifest_str(sample).unwrap();
        assert_eq!(manifest.version, "v1.2.0");

        let res_inst = parse_manifest_to_result(&manifest, "1.0.0", false, true).unwrap();
        assert!(res_inst.has_update);
        assert_eq!(res_inst.current_version, "1.0.0");
        assert_eq!(res_inst.latest_version.as_deref(), Some("1.2.0"));
        assert!(!res_inst.is_portable);
        assert!(res_inst.portable_writable);
        assert_eq!(
            res_inst.release_url,
            "https://github.com/knight7z/todo/releases/tag/v1.2.0"
        );
        assert!(res_inst
            .download_url
            .as_deref()
            .unwrap()
            .ends_with("Todo_1.2.0_x64-setup.exe"));

        let res_port = parse_manifest_to_result(&manifest, "1.2.0", true, false).unwrap();
        assert!(!res_port.has_update);
        assert!(res_port.is_portable);
        assert!(!res_port.portable_writable);
        assert!(res_port
            .download_url
            .as_deref()
            .unwrap()
            .ends_with("Todo-Portable-v1.2.0.zip"));

        assert!(is_newer_version("1.0.0", "1.0.1").unwrap());
        assert!(is_newer_version("1.9.0", "v1.10.0").unwrap());
        assert!(!is_newer_version("1.2.0", "1.2.0").unwrap());
        assert!(!is_newer_version("2.0.0", "1.9.9").unwrap());
    }

    #[test]
    fn release_url_allowlist_blocks_untrusted_and_injection() {
        assert!(is_allowed_release_url(
            "https://github.com/knight7z/todo/releases/latest"
        ));
        assert!(is_allowed_release_url(
            "https://github.com/knight7z/todo/releases/tag/v1.2.0"
        ));
        assert!(!is_allowed_release_url("http://github.com/knight7z/todo/releases"));
        assert!(!is_allowed_release_url("https://evil.com/knight7z/todo/releases"));
        assert!(!is_allowed_release_url(
            "https://github.com/knight7z/todo-evil/releases"
        ));
        assert!(!is_allowed_release_url(
            "https://github.com/knight7z/todo/releases?a=1&calc.exe"
        ));
        assert!(!is_allowed_release_url(
            "https://github.com/knight7z/todo/releases\" & calc"
        ));
        assert!(!is_allowed_release_url(
            "https://github.com/knight7z/todo/releases\r\n"
        ));
    }

    #[test]
    fn extract_portable_zip_extracts_only_root_todo_exe() {
        let dir = temp_test_dir("zip_safe");
        fs::create_dir_all(&dir).unwrap();
        let zip_path = dir.join("portable.zip");
        let dest_exe = dir.join("Todo.exe");

        {
            let f = fs::File::create(&zip_path).unwrap();
            let mut writer = zip::ZipWriter::new(f);
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            writer.start_file("Todo.exe", opts).unwrap();
            writer.write_all(b"MZ-FAKE-EXE-CONTENT").unwrap();
            writer.start_file("data/todos.json", opts).unwrap();
            writer.write_all(b"{\"should\":\"never-extract\"}").unwrap();
            writer.start_file("portable.flag", opts).unwrap();
            writer.write_all(b"1").unwrap();
            writer.finish().unwrap();
        }

        extract_todo_exe_from_zip(&zip_path, &dest_exe).unwrap();
        assert_eq!(fs::read(&dest_exe).unwrap(), b"MZ-FAKE-EXE-CONTENT");
        assert!(!dir.join("data").exists());
        assert!(!dir.join("portable.flag").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn extract_portable_zip_rejects_path_traversal() {
        let dir = temp_test_dir("zip_slip");
        fs::create_dir_all(&dir).unwrap();
        let zip_path = dir.join("evil.zip");
        let dest_exe = dir.join("Todo.exe");

        {
            let f = fs::File::create(&zip_path).unwrap();
            let mut writer = zip::ZipWriter::new(f);
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            writer.start_file("Todo.exe", opts).unwrap();
            writer.write_all(b"MZ").unwrap();
            writer.start_file("../evil.txt", opts).unwrap();
            writer.write_all(b"pwned").unwrap();
            writer.finish().unwrap();
        }

        let err = extract_todo_exe_from_zip(&zip_path, &dest_exe).unwrap_err();
        assert!(err.contains("不安全路径"));
        assert!(!dest_exe.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn swap_script_contains_backup_and_rollback_without_touching_data() {
        let target = PathBuf::from(r"C:\Apps\Todo-Portable\Todo.exe");
        let temp_new = PathBuf::from(r"C:\Temp\todo-update-123.exe");
        let script = build_portable_swap_cmd(&target, &temp_new, 4242).unwrap();
        assert!(script.contains("Todo.exe.bak"));
        assert!(script.contains("Todo.exe.new"));
        assert!(script.contains(":rollback"));
        assert!(script.contains("ping -n 2 127.0.0.1"));
        assert!(!script.contains("data\\"));
        assert!(!script.contains("portable.flag"));
        assert!(!script.contains("bootstrap.json"));
    }

    #[test]
    fn verify_minisign_signature_decodes_tauri_pubkey_and_rejects_invalid_sigs() {
        let valid_pub_b64 = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDk2ODRFNDlBNEZBOUIyM0QKUldROXNxbFBtdVNFbGpMUHhFa1ZUSGRVUnA2UjVxTlJDVUNnSHlUMkMwM0J6R1cvOHdJRDVvQ20K";
        let pub_text = decode_minisign_text(valid_pub_b64, "更新公钥").unwrap();
        assert!(minisign_verify::PublicKey::decode(&pub_text).is_ok());
        assert!(verify_minisign_signature(b"payload", "", valid_pub_b64).is_err());
        assert!(verify_minisign_signature(b"payload", "not-valid-base64!!!", valid_pub_b64).is_err());
        let bogus_sig_b64 = base64::engine::general_purpose::STANDARD.encode(
            "untrusted comment: sig\nRWT/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\ntrusted comment: t\nAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n",
        );
        assert!(verify_minisign_signature(b"payload", &bogus_sig_b64, valid_pub_b64).is_err());
    }
}
