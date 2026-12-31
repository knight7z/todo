import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AppSnapshot,
  CardLayoutInfo,
  ImportPreview,
  OrbPosition,
  SettingsData,
  TodosData,
  UpdateCheckResult,
} from "../types/todo";

export async function getSnapshot(): Promise<AppSnapshot> {
  return invoke<AppSnapshot>("get_snapshot");
}

export async function retryLoadSnapshot(): Promise<AppSnapshot> {
  return invoke<AppSnapshot>("retry_load_snapshot_cmd");
}

export async function saveTodos(todos: TodosData): Promise<void> {
  return invoke<void>("save_todos_cmd", { todos });
}

export async function updateSettings(settings: SettingsData): Promise<SettingsData> {
  return invoke<SettingsData>("update_settings_cmd", { settings });
}

export async function setCustomDataDir(newDir: string | null): Promise<AppSnapshot> {
  return invoke<AppSnapshot>("set_custom_data_dir_cmd", { newDir });
}

export async function previewImportJson(path: string): Promise<ImportPreview> {
  return invoke<ImportPreview>("preview_import_json_cmd", { path });
}

export async function applyImportJson(
  path: string,
  mode: "overwrite" | "merge"
): Promise<TodosData> {
  return invoke<TodosData>("apply_import_json_cmd", { path, mode });
}

export async function applyImportTodos(
  data: TodosData,
  mode: "overwrite" | "merge",
  dedupByText?: boolean
): Promise<TodosData> {
  return invoke<TodosData>("apply_import_todos_cmd", { data, mode, dedupByText });
}

export async function readTextFile(path: string): Promise<string> {
  return invoke<string>("read_text_file_cmd", { path });
}

export async function writeTextFile(path: string, content: string): Promise<void> {
  return invoke<void>("write_text_file_cmd", { path, content });
}

export async function toggleCardFromOrb(): Promise<void> {
  return invoke<void>("toggle_card_from_orb");
}

export async function openCard(openSettings = false): Promise<void> {
  return invoke<void>("open_card_cmd", { openSettings });
}

export async function requestCloseCard(): Promise<void> {
  return invoke<void>("request_close_card_cmd");
}

export async function finishHideCard(seq: number): Promise<void> {
  return invoke<void>("finish_hide_card_cmd", { seq });
}

export async function setCardPinned(pinned: boolean): Promise<void> {
  return invoke<void>("set_card_pinned_cmd", { pinned });
}

export async function resizeCardHeight(height: number): Promise<CardLayoutInfo | null> {
  return invoke<CardLayoutInfo | null>("resize_card_height_cmd", { height });
}

export async function getOrbPosition(): Promise<OrbPosition> {
  return invoke<OrbPosition>("get_orb_position_cmd");
}

export async function setOrbGuideExpanded(expanded: boolean): Promise<void> {
  return invoke<void>("set_orb_guide_expanded_cmd", { expanded });
}

export async function moveOrbLive(x: number, y: number): Promise<void> {
  return invoke<void>("move_orb_live_cmd", { x, y });
}

export async function finishOrbDrag(x: number, y: number): Promise<OrbPosition> {
  return invoke<OrbPosition>("finish_orb_drag_cmd", { x, y });
}

export async function resetOrbPosition(): Promise<OrbPosition> {
  return invoke<OrbPosition>("reset_orb_position_cmd");
}

export async function triggerOrbCelebrate(): Promise<void> {
  return invoke<void>("trigger_orb_celebrate_cmd");
}

export async function getAppVersion(): Promise<string> {
  return invoke<string>("get_app_version_cmd");
}

export async function checkUpdate(manual: boolean): Promise<UpdateCheckResult> {
  return invoke<UpdateCheckResult>("check_update_cmd", { manual });
}

export async function downloadUpdate(): Promise<UpdateCheckResult> {
  return invoke<UpdateCheckResult>("download_update_cmd");
}

export async function installAndRestartUpdate(): Promise<void> {
  return invoke<void>("install_and_restart_cmd");
}

export async function openReleasePage(url: string): Promise<void> {
  return invoke<void>("open_release_page_cmd", { url });
}

async function withDialogGuard<T>(fn: () => Promise<T>): Promise<T> {
  await invoke("set_dialog_busy", { busy: true });
  try {
    return await fn();
  } finally {
    setTimeout(() => {
      void invoke("set_dialog_busy", { busy: false });
    }, 150);
  }
}

export async function pickDirectoryDialog(defaultPath?: string): Promise<string | null> {
  return withDialogGuard(async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      defaultPath,
      title: "选择 Todo 数据存储目录",
    });
    return typeof selected === "string" ? selected : null;
  });
}

export async function pickJsonImportDialog(): Promise<string | null> {
  return withDialogGuard(async () => {
    const selected = await open({
      multiple: false,
      title: "选择要导入的 JSON 备份文件",
      filters: [{ name: "JSON 备份文件", extensions: ["json"] }],
    });
    return typeof selected === "string" ? selected : null;
  });
}

export async function pickMarkdownImportDialog(): Promise<string | null> {
  return withDialogGuard(async () => {
    const selected = await open({
      multiple: false,
      title: "选择要导入的 Markdown 文件",
      filters: [{ name: "Markdown 文件", extensions: ["md", "markdown", "txt"] }],
    });
    return typeof selected === "string" ? selected : null;
  });
}

export async function saveExportDialog(
  defaultFileName: string,
  filterName: string,
  extensions: string[]
): Promise<string | null> {
  return withDialogGuard(async () => {
    const selected = await save({
      defaultPath: defaultFileName,
      filters: [{ name: filterName, extensions }],
    });
    return selected || null;
  });
}
