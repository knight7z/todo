use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoItem {
    pub id: String,
    pub text: String,
    pub done: bool,
    #[serde(default)]
    pub done_at: Option<String>,
    #[serde(default)]
    pub starred: bool,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub from_date: Option<String>,
    #[serde(default)]
    pub moved_to_date: Option<String>,
    #[serde(default)]
    pub created_order: i64,
    #[serde(flatten, default)]
    pub extra: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanItem {
    pub id: String,
    pub kind: String, // "repeat" | "range"
    pub text: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub starred: bool,
    pub created_date: String, // YYYY-MM-DD
    #[serde(default)]
    pub created_order: i64,
    #[serde(default)]
    pub repeat_freq: Option<String>, // "daily" | "weekly" | "monthly"
    #[serde(default)]
    pub repeat_weekdays: Vec<u8>,    // 1=周一 .. 7=周日
    #[serde(default)]
    pub repeat_month_day: Option<u8>, // 1..=31
    #[serde(default)]
    pub start_date: Option<String>,   // YYYY-MM-DD
    #[serde(default)]
    pub end_date: Option<String>,     // YYYY-MM-DD
    #[serde(default)]
    pub done_dates: HashMap<String, String>, // dateKey -> doneAt ("HH:mm")
    #[serde(default)]
    pub skipped_dates: Vec<String>,
    #[serde(default)]
    pub range_done_date: Option<String>,
    #[serde(default)]
    pub range_done_at: Option<String>,
    #[serde(flatten, default)]
    pub extra: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodosData {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub dismissed_rollover_for: HashMap<String, bool>,
    #[serde(default)]
    pub days: HashMap<String, Vec<TodoItem>>,
    #[serde(default)]
    pub plans: Vec<PlanItem>,
    #[serde(flatten, default)]
    pub extra: HashMap<String, serde_json::Value>,
}

fn default_version() -> u32 {
    1
}

fn default_true() -> bool {
    true
}

impl Default for TodosData {
    fn default() -> Self {
        Self {
            version: 1,
            dismissed_rollover_for: HashMap::new(),
            days: HashMap::new(),
            plans: Vec::new(),
            extra: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrbPosition {
    pub x: f64,
    pub y: f64,
    pub edge: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsData {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default = "default_theme_mode")]
    pub theme_mode: String,
    #[serde(default = "default_motion_speed")]
    pub motion_speed: f64,
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default)]
    pub custom_data_dir: Option<String>,
    #[serde(default)]
    pub orb_position: Option<OrbPosition>,
    #[serde(default)]
    pub seen_start_guide: bool,
    #[serde(default)]
    pub seen_close_guide: bool,
    #[serde(default = "default_true")]
    pub auto_check_update: bool,
    #[serde(default)]
    pub ignored_update_version: Option<String>,
    #[serde(flatten, default)]
    pub extra: HashMap<String, serde_json::Value>,
}

fn default_theme_mode() -> String {
    "light".to_string()
}

fn default_motion_speed() -> f64 {
    0.55
}

impl Default for SettingsData {
    fn default() -> Self {
        Self {
            version: 1,
            theme_mode: default_theme_mode(),
            motion_speed: default_motion_speed(),
            auto_start: false,
            custom_data_dir: None,
            orb_position: None,
            seen_start_guide: false,
            seen_close_guide: false,
            auto_check_update: true,
            ignored_update_version: None,
            extra: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapConfig {
    pub custom_data_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardLayoutInfo {
    pub x: f64,
    pub y: f64,
    pub origin_x: String,
    pub origin_y: String,
    pub launch_dx: f64,
    pub launch_dy: f64,
    pub open_side: String,
    pub max_height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub total_days: usize,
    pub total_items: usize,
    #[serde(default)]
    pub total_plans: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSnapshot {
    pub todos: TodosData,
    pub settings: SettingsData,
    pub data_dir: String,
    pub is_portable: bool,
    #[serde(default)]
    pub todos_load_error: Option<String>,
    #[serde(default)]
    pub settings_load_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub has_update: bool,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub is_portable: bool,
    pub portable_writable: bool,
    pub release_url: String,
    pub download_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressPayload {
    /// "checking" | "downloading" | "verifying" | "extracting" | "backing_up" | "ready" | "error"
    pub stage: String,
    pub percent: f64,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub message: Option<String>,
}
