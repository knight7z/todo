import React from "react";
import type { MotionSpeed, SettingsData, ThemeMode } from "../../../types/todo";

interface SettingsPaneProps {
  settings: SettingsData;
  dataDir: string;
  isPortable: boolean;
  onBack: () => void;
  onChangeTheme: (mode: ThemeMode) => void;
  onChangeSpeed: (speed: MotionSpeed) => void;
  onToggleAutostart: () => void;
  onToggleGuides: () => void;
  onResetOrb: () => void;
  onPickDataDir: () => void;
  onResetDataDir: () => void;
  onExportJson: () => void;
  onImportJson: () => void;
  onExportMarkdown: () => void;
}

const SPEED_OPTIONS: MotionSpeed[] = [0.35, 0.45, 0.55, 1.0];

export const SettingsPane: React.FC<SettingsPaneProps> = ({
  settings,
  dataDir,
  isPortable,
  onBack,
  onChangeTheme,
  onChangeSpeed,
  onToggleAutostart,
  onToggleGuides,
  onResetOrb,
  onPickDataDir,
  onResetDataDir,
  onExportJson,
  onImportJson,
  onExportMarkdown,
}) => {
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
          <div className="settings-btn-row">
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
          </div>
        </div>
      </div>
    </div>
  );
};
