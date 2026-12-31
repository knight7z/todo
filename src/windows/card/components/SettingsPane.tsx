import React, { useState } from "react";
import type {
  MotionSpeed,
  SettingsData,
  ThemeMode,
  UpdateCheckResult,
  UpdateProgress,
} from "../../../types/todo";

export type UpdateUiStatus =
  | "idle"
  | "checking"
  | "up_to_date"
  | "available"
  | "downloading"
  | "verifying"
  | "extracting"
  | "backing_up"
  | "ready"
  | "error";

interface SettingsPaneProps {
  settings: SettingsData;
  dataDir: string;
  isPortable: boolean;
  appVersion: string;
  updateStatus: UpdateUiStatus;
  updateInfo: UpdateCheckResult | null;
  updateProgress: UpdateProgress | null;
  updateError: string | null;
  onBack: () => void;
  onChangeTheme: (mode: ThemeMode) => void;
  onChangeSpeed: (speed: MotionSpeed) => void;
  onToggleAutostart: () => void;
  onToggleGuides: () => void;
  onToggleAutoCheckUpdate: () => void;
  onCheckUpdate: () => void;
  onDownloadUpdate: () => void;
  onInstallAndRestart: () => void;
  onOpenReleasePage: () => void;
  onResetOrb: () => void;
  onPickDataDir: () => void;
  onResetDataDir: () => void;
  onExportJson: () => void;
  onImportJson: () => void;
  onExportMarkdown: () => void;
  onImportMarkdown: () => void;
}

const SPEED_OPTIONS: MotionSpeed[] = [0.35, 0.45, 0.55, 1.0];

export const SettingsPane: React.FC<SettingsPaneProps> = ({
  settings,
  dataDir,
  isPortable,
  appVersion,
  updateStatus,
  updateInfo,
  updateProgress,
  updateError,
  onBack,
  onChangeTheme,
  onChangeSpeed,
  onToggleAutostart,
  onToggleGuides,
  onToggleAutoCheckUpdate,
  onCheckUpdate,
  onDownloadUpdate,
  onInstallAndRestart,
  onOpenReleasePage,
  onResetOrb,
  onPickDataDir,
  onResetDataDir,
  onExportJson,
  onImportJson,
  onExportMarkdown,
  onImportMarkdown,
}) => {
  const [notesOpen, setNotesOpen] = useState(false);

  const effectiveIsPortable = updateInfo?.isPortable ?? isPortable;
  const hasUpdate = Boolean(updateInfo?.hasUpdate && updateInfo?.latestVersion);
  const readOnlyPortable = Boolean(updateInfo?.isPortable && !updateInfo?.portableWritable);
  const isBusy =
    updateStatus === "checking" ||
    updateStatus === "downloading" ||
    updateStatus === "verifying" ||
    updateStatus === "extracting" ||
    updateStatus === "backing_up";
  const isTransferring =
    updateStatus === "downloading" ||
    updateStatus === "verifying" ||
    updateStatus === "extracting" ||
    updateStatus === "backing_up";
  const progressPct = Math.max(0, Math.min(100, Math.round(updateProgress?.percent ?? 0)));

  const statusDesc = (() => {
    switch (updateStatus) {
      case "checking":
        return "检查中…";
      case "up_to_date":
        return "已是最新版本";
      case "available":
        return readOnlyPortable
          ? `发现新版本 v${updateInfo?.latestVersion}（目录只读，请前往下载页）`
          : `发现新版本 v${updateInfo?.latestVersion}`;
      case "downloading":
        return `下载中 ${progressPct}%`;
      case "verifying":
        return "校验签名…";
      case "extracting":
        return "解压中…";
      case "backing_up":
        return "备份数据…";
      case "ready":
        return "下载完成，等待重启";
      case "error":
        return updateError || "更新失败，请重试";
      default:
        return hasUpdate ? `发现新版本 v${updateInfo?.latestVersion}` : "点击下方按钮检查新版本";
    }
  })();

  const showPrimaryReleaseBtn = hasUpdate && readOnlyPortable && updateStatus !== "ready";
  const showSecondaryReleaseBtn =
    Boolean(updateInfo?.releaseUrl) &&
    !showPrimaryReleaseBtn &&
    (hasUpdate || updateStatus === "error");

  return (
    <div className="card-view-pane settings-pane">
      <header className="settings-header">
        <button
          type="button"
          className="icon-btn"
          title="返回待办"
          onClick={onBack}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <span className="settings-title">Todo 设置</span>
      </header>

      <div className="settings-body">
        <div className="settings-group">
          <div className="settings-group-label">外观与动效</div>

          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-title">主题模式</span>
              <span className="settings-row-desc">顶部手动切换会永久保存当前模式</span>
            </div>
            <div className="seg-control">
              {(
                [
                  { id: "light", label: "白天" },
                  { id: "dark", label: "黑夜" },
                  { id: "system", label: "系统" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`seg-btn ${settings.themeMode === opt.id ? "active" : ""}`}
                  onClick={() => onChangeTheme(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-title">卡片动画速度</span>
              <span className="settings-row-desc">默认 0.55x 优雅轻快节奏</span>
            </div>
            <div className="seg-control">
              {SPEED_OPTIONS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  className={`seg-btn ${Math.abs(settings.motionSpeed - sp) < 0.01 ? "active" : ""}`}
                  onClick={() => onChangeSpeed(sp)}
                >
                  {sp === 1.0 ? "1x" : `${sp}x`}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="settings-group">
          <div className="settings-group-label">Windows 桌面</div>

          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-title">开机自启动</span>
              <span className="settings-row-desc">登录 Windows 后静默显示悬浮球</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.autoStart}
              className={`switch-btn ${settings.autoStart ? "on" : ""}`}
              onClick={onToggleAutostart}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-title">新手引导气泡</span>
              <span className="settings-row-desc">启动与首次展开卡片时显示可关闭提示</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={!settings.seenStartGuide || !settings.seenCloseGuide}
              className={`switch-btn ${!settings.seenStartGuide || !settings.seenCloseGuide ? "on" : ""}`}
              onClick={onToggleGuides}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-title">悬浮球位置</span>
              <span className="settings-row-desc">恢复至主屏右侧默认贴边位置</span>
            </div>
            <button
              type="button"
              className="settings-action-btn"
              onClick={onResetOrb}
            >
              重置位置
            </button>
          </div>
        </div>

        <div className="settings-group">
          <div className="settings-group-head">
            <span className="settings-group-label">软件更新</span>
            <span className={`settings-update-tag ${effectiveIsPortable ? "portable" : "installer"}`}>
              {effectiveIsPortable ? "便携版" : "安装版"}
            </span>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-title">当前版本</span>
              <span
                className={`settings-row-desc ${
                  updateStatus === "error"
                    ? "is-error"
                    : updateStatus === "ready" || updateStatus === "available"
                    ? "is-accent"
                    : ""
                }`}
              >
                {statusDesc}
              </span>
            </div>
            <span className="settings-version-pill">v{appVersion || "1.0.0"}</span>
          </div>

          {isTransferring && (
            <div className="settings-update-progress" aria-label={statusDesc}>
              <div
                className={`settings-update-progress-fill ${
                  updateStatus === "downloading" ? "" : "is-indeterminate"
                }`}
                style={
                  updateStatus === "downloading"
                    ? { width: `${progressPct}%` }
                    : undefined
                }
              />
            </div>
          )}

          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-title">启动时自动检查更新</span>
              <span className="settings-row-desc">启动后静默检测并每 24 小时检查一次</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.autoCheckUpdate !== false}
              className={`switch-btn ${settings.autoCheckUpdate !== false ? "on" : ""}`}
              onClick={onToggleAutoCheckUpdate}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          <div className="settings-btn-row">
            <button
              type="button"
              className="settings-action-btn"
              disabled={isBusy}
              onClick={onCheckUpdate}
            >
              {updateStatus === "checking" ? "检查中…" : "检查更新"}
            </button>

            {updateStatus === "ready" && (
              <button
                type="button"
                className="settings-action-btn primary"
                onClick={onInstallAndRestart}
              >
                立即重启更新
              </button>
            )}

            {showPrimaryReleaseBtn && (
              <button
                type="button"
                className="settings-action-btn primary"
                onClick={onOpenReleasePage}
              >
                查看发布页
              </button>
            )}

            {hasUpdate && !readOnlyPortable && updateStatus !== "ready" && !isTransferring && (
              <button
                type="button"
                className="settings-action-btn primary"
                onClick={onDownloadUpdate}
              >
                下载更新
              </button>
            )}

            {showSecondaryReleaseBtn && (
              <button
                type="button"
                className="settings-action-btn"
                onClick={onOpenReleasePage}
              >
                查看发布页
              </button>
            )}
          </div>

          {hasUpdate && updateInfo?.notes && (
            <div className="settings-update-notes">
              <button
                type="button"
                className="settings-update-notes-toggle"
                onClick={() => setNotesOpen((v) => !v)}
              >
                <span>更新日志 (v{updateInfo.latestVersion})</span>
                <span>{notesOpen ? "▾" : "▸"}</span>
              </button>
              {notesOpen && (
                <pre className="settings-update-notes-body">{updateInfo.notes}</pre>
              )}
            </div>
          )}
        </div>

        <div className="settings-group">
          <div className="settings-group-label">
            数据存储{isPortable ? "（当前为绿色便携模式）" : ""}
          </div>
          <div className="settings-row-info">
            <span className="settings-row-title">当前目录（todos.json / settings.json）</span>
            <span className="settings-row-desc">{dataDir || "加载中..."}</span>
          </div>
          <div className="settings-btn-row">
            <button
              type="button"
              className="settings-action-btn primary"
              onClick={onPickDataDir}
            >
              更改存储目录...
            </button>
            {settings.customDataDir && (
              <button
                type="button"
                className="settings-action-btn"
                onClick={onResetDataDir}
              >
                恢复默认目录
              </button>
            )}
          </div>
        </div>

        <div className="settings-group">
          <div className="settings-group-label">备份与导出</div>
          <div className="settings-btn-grid">
            <button
              type="button"
              className="settings-action-btn"
              onClick={onExportJson}
            >
              导出 JSON 备份
            </button>
            <button
              type="button"
              className="settings-action-btn"
              onClick={onImportJson}
            >
              导入 JSON 备份...
            </button>
            <button
              type="button"
              className="settings-action-btn"
              onClick={onExportMarkdown}
            >
              导出 Markdown 复盘
            </button>
            <button
              type="button"
              className="settings-action-btn"
              onClick={onImportMarkdown}
            >
              导入 Markdown...
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
