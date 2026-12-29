<div align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="Todo 图标" width="76" height="76" />
  <h1>Todo</h1>
  <p><strong>常驻 Windows 屏幕边缘的轻量桌面悬浮待办小工具</strong><br />点击即记 · 浅/深双主题 · 本地保存 · 开箱即用</p>

  <p>
    <a href="https://github.com/knight7z/todo/releases/latest">
      <img alt="Release" src="https://img.shields.io/badge/release-v1.1.0-0067c0?style=flat-square" />
    </a>
    <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0ea5e9?style=flat-square" />
    <img alt="Tauri" src="https://img.shields.io/badge/Tauri-2.x-24c8db?style=flat-square" />
    <img alt="React" src="https://img.shields.io/badge/React-19-61dafb?style=flat-square" />
  </p>

  <p>
    <a href="https://github.com/knight7z/todo/releases/latest"><strong>下载最新版</strong></a> ·
    <a href="#功能导览">功能导览</a> ·
    <a href="#自动更新与数据安全">自动更新与数据安全</a> ·
    <a href="#常见问题">常见问题</a>
  </p>
</div>

<p align="center">
  <img src="docs/images/hero-overview.png" alt="Todo 桌面悬浮球与白天/黑夜双主题卡片总览" width="100%" />
</p>

---

## 这是什么软件？

**Todo** 是一款专为 Windows 桌面设计的极简待办工具。它采用 **「桌面悬浮球 + 自适应高度卡片」** 双窗口设计，平时化作一枚小巧的云朵悬浮球静默贴靠在屏幕边缘，不占任务栏也不遮挡工作区；需要记录或查看时，点击即可展开卡片，用完失焦自动收起。

- **零门槛，开箱即用**：无需注册账号、无需联网，所有待办与设置均保存在本地 JSON 文件中。
- **轻巧好看**：提供 **白天（浅色磨砂玻璃）** 与 **黑夜（暗黑极光紫）** 双主题，以及多档丝滑动画速度。
- **不止是“今日清单”**：除日常待办外，内置 **周期重复** 与 **日期区间（阶段目标）** 计划管理、迷你月历与 Markdown 复盘导出。
- **安心升级**：支持 **安装版 & 绿色便携版双模式自动更新**，更新前自动备份数据，升级不丢记录。

---

## 快速下载与开始

前往 **[GitHub Releases 最新版页面](https://github.com/knight7z/todo/releases/latest)** 下载适合你的版本：

| 安装包 | 形态 | 数据存放位置 | 适用场景 |
| :--- | :--- | :--- | :--- |
| **`Todo_1.1.0_x64-setup.exe`** | 安装版（NSIS） | `%APPDATA%\com.vibe.todo\` | **推荐日常使用**，支持应用内自动更新 |
| **`Todo_1.1.0_x64_en-US.msi`** | 安装版（MSI） | `%APPDATA%\com.vibe.todo\` | 偏好标准 MSI 安装包的用户 |
| **`Todo_1.1.0_x64-portable.zip`** | 绿色便携版 | 同级 `data\` 目录（含 `portable.flag`） | U 盘/免安装使用，支持验签替换升级 |

> 提示：程序运行依赖 **WebView2 Runtime**，Windows 10/11 系统通常已自带。使用绿色便携版时，请先完整解压到有读写权限的普通目录，不要直接在压缩软件内双击运行。

### 三步上手
1. **启动软件**：屏幕右侧会出现一只发光云朵悬浮球，左键点击即可展开/收起待办卡片；在系统托盘点击图标也能随时呼出。
2. **随手记录**：在顶部输入框敲字后直接按 `Enter` 添加（自动避让中文输入法选词）。
3. **自由停靠**：按住悬浮球可拖拽至屏幕任意边缘并自动贴靠；点击卡片右上角图钉可固定卡片防止失焦收起。

---

## 功能导览

### 1. 会表达情绪的桌面悬浮球
悬浮球会随今日待办状态实时变化，不用点开卡片就能一眼掌握进度：

| 状态 | 表现 | 含义 |
| :--- | :--- | :--- |
| **待办角标** | 蓝色漫画气泡数字 | 今日剩余未完成待办数量（未逾期区间目标不计入） |
| **全完成笑脸** | 笑眼 + 四角星光 | 今日待办全部清空 |
| **贴边小憩** | 闭眼打盹 + `Z` 气泡 | 闲置贴靠屏幕边缘时自动进入休息态 |
| **逾期红标** | 红色警告气泡 | 存在逾期未完成的阶段目标（区间计划） |
| **展开托腮** | 双爪托腮 | 待办卡片展开时的陪伴姿态 |

此外支持 **单实例运行**（重复启动会自动唤起已有窗口）、**多显示器 / 高 DPI 坐标适配** 以及 **开机自启动**。系统托盘右键菜单提供「展开待办卡片」「显示/隐藏悬浮球」「重置悬浮球位置」「设置」「退出 Todo」。

---

### 2. 日常待办闭环

<p align="center">
  <img src="docs/images/daily-workflow.png" alt="Todo 日常待办：跨日顺延、多行备注、全完成庆祝与 5 秒撤销" width="100%" />
</p>

- **快捷录入与行内编辑**：回车即记，双击标题即可原地修改，标星置顶、拖拽自由排序（带流畅位移动画）。
- **可折叠多行备注**：每条待办都可展开多行备注，输入后自动保存，不让卡片显得拥挤。
- **跨日温和顺延**：昨日或历史日期还有未完成的普通待办时，顶部会温和提示 **「一键全迁 / 挑选迁入 / 暂不」**，迁入后保留来源日期标记。
- **全完成庆祝反馈**：清空当日待办后会弹出庆祝横幅，同时悬浮球切换为笑脸闪烁状态。
- **5 秒内嵌撤销**：删除待办、跳过周期项或停用计划后，底部状态栏会滑出带倒计时进度条的撤销提示；也支持全局 `Ctrl+Z` / `Cmd+Z` 逐条恢复。

---

### 3. 多场景添加：周期重复 & 日期区间

<p align="center">
  <img src="docs/images/plans-modes.png" alt="Todo 多场景添加模式切换与计划管理抽屉" width="100%" />
</p>

点击输入框左侧 **`+ ▾`** 即可在 3 种模式间切换（提交后自动收起并切回「单日」）：

| 模式 | 适用场景 | 展示与统计规则 |
| :--- | :--- | :--- |
| **单日** | 临时待办、今日事务 | 仅出现在所选日期；未完成可跨日温和顺延 |
| **周期重复** | 每天 / 每周几（多选）/ 每月几号（小月自动对齐月末） | 从创建日起**仅在匹配日期展示**，不参与跨日顺延，按日独立勾选；删除可选择「仅跳过当日」或「彻底停用」 |
| **日期区间** | 跨多天的阶段目标 | 区间内每日展示，**任意一天勾选即全局完成**；未逾期时不计入今日角标与进度（底部轻提示 `+N 区间进行中`，不卡全完成庆祝）；**逾期未完成时破例留在「今日」标红提醒并计入统计** |

- **计划管理抽屉**：在「今天」视图点击卡片右上角的**带对勾日历图标**即可统一查看、编辑、删除或停用所有计划；切换到其他日期时该图标会自动收进右上角下拉菜单。
- **就地编辑**：直接点击条目上的周期或区间标签即可展开规则编辑器。

---

### 4. 迷你月历、复盘与软件更新

<p align="center">
  <img src="docs/images/calendar-settings.png" alt="Todo 迷你月历、Markdown 复盘预览与设置更新中心" width="100%" />
</p>

- **日期导航与迷你月历**：支持前后日切换与一键「回今天」；月历上用 **蓝点** 标记有待办的日期、**绿点** 标记当日已全完成的日期。
- **跨日关键词搜索**：在历史与未来待办中快速检索，点击结果直接跳转并高亮定位。
- **单日 Markdown 复盘**：一键预览当日待办/已办与备注的 Markdown 排版，支持直接复制文本或保存为 `.md` 文件。
- **个性设置**：支持 `白天 / 黑夜 / 跟随系统` 主题切换、4 档卡片动画速度（`0.35x` / `0.45x` / `0.55x` / `1x`）、开机自启动、新手引导开关、数据目录自定义及 JSON 备份导入导出。
- **底部内嵌状态栏**：操作提示、撤销按钮与新版本通知统一在底部槽位滑出，不遮挡标题或待办内容。

---

## 自动更新与数据安全

### 双模式自动更新（v1.1.0）
可在 **「设置 → 软件更新」** 中查看当前版本与更新日志、手动检查更新或开关「启动时自动检查更新」（启动后静默检测并每 24 小时检查一次）：
- **安装版（`-setup.exe` / `.msi`）**：发现新版本后支持应用内直接下载并重启升级。
- **绿色便携版（`.zip`）**：下载后自动校验签名，安全替换 `Todo.exe` 并重启，**不会覆盖或删除 `data\`、`portable.flag` 及使用说明**。若所在目录为只读权限，则会提示前往 GitHub Release 下载页手动替换。
- **无损迁移**：更新前自动独立备份待办与设置；支持数据结构版本平滑迁移，遇到临时不想升级的版本也可选择忽略提醒。

### 数据存储目录
程序按以下优先级解析数据目录（可在 **「设置 → 数据存储」** 查看或一键迁移）：
1. 自定义目录（例如 OneDrive / 坚果云同步目录，配置在 `bootstrap.json` 中）
2. 绿色便携模式：`Todo.exe` 同级存在 `portable.flag` 时，使用同级 `data\` 目录
3. 默认系统目录：`%APPDATA%\com.vibe.todo\`

主要文件：`todos.json`（待办与计划数据）、`settings.json`（外观与偏好设置）、`backups/`（自动快照备份）。

### 本地防丢保护
- **原子写盘**：写入采用唯一临时文件 + 强制落盘 + 覆盖式替换，并加全局写串行锁，避免断电、杀软占用或连续操作损坏文件。
- **损坏保护与回退**：读取失败或 JSON 损坏时自动留存 `.corrupt-*` 副本并暂停自动覆盖写入，界面展示错误提示与「重试加载」按钮；保存失败自动回退到上次成功状态。
- **滚动备份**：自动在 `backups/` 中维护每日快照（保留最近 7 份）、覆盖导入前快照（保留最近 5 份）及更新前快照（保留最近 5 份）。
- **导入导出**：支持 JSON 备份导出，导入前可预览统计并选择「按日期去重合并」（同步合并计划规则与完成/跳过记录）或「整体覆盖恢复」。

### 手动升级注意事项
- **安装版**：退出旧版后直接运行新安装包覆盖即可，数据保留在 `%APPDATA%\com.vibe.todo\` 或自定义目录中。
- **绿色便携版**：压缩包不包含 `data\`，退出旧版后直接覆盖解压即可，不会丢失已有数据。若旧版目录没有 `portable.flag`（单文件模式，数据在系统目录），只需替换 `Todo.exe`；若想切换为便携模式，将原目录里的 `todos.json` 与 `settings.json` 复制到 `Todo.exe` 同级 `data\` 目录即可。

---

## 常用操作与快捷键

| 操作 | 效果 |
| :--- | :--- |
| `Enter` | 添加待办 / 保存行内编辑（自动避让中文输入法选词） |
| `Ctrl+Z` / `Cmd+Z` | 撤销最近删除的待办、跳过的周期项或停用的计划（输入框聚焦时避让） |
| `Esc` | 按层级收起：模式下拉 → 规则配置条 → 删除确认/规则编辑 → 计划抽屉 → 其他弹窗 → 卡片 |
| 双击待办标题 | 行内编辑标题（未改动直接失焦不触发写盘） |
| 拖拽普通待办 | 同日列表内自由排序，跨星标区域自动同步置顶状态 |
| 点击周期/区间标签 | 就地展开规则编辑器 |

---

## 常见问题

<details>
<summary><strong>1. 中文输入法按回车会不会误提交待办？</strong></summary>
<p>不会。新增与行内编辑均已识别输入法选词组合态，确认候选词时不会误触发提交。</p>
</details>

<details>
<summary><strong>2. 便携版在线更新会不会覆盖我的待办数据？</strong></summary>
<p>不会。便携版更新仅校验签名并安全替换 <code>Todo.exe</code>，更新前还会额外备份一份待办与设置至 <code>data\backups\</code>。</p>
</details>

<details>
<summary><strong>3. 不小心把悬浮球拖不见了，或者在多屏切换后找不到怎么办？</strong></summary>
<p>右键点击系统托盘中的 Todo 图标，选择「重置悬浮球位置」即可让它回到主屏右侧默认贴边位置。</p>
</details>

<details>
<summary><strong>4. 为什么我的“日期区间”任务没有计入悬浮球数字角标？</strong></summary>
<p>未逾期的阶段目标默认不会占用今日角标、也不会卡住今日全完成庆祝，仅在卡片底部轻提示 <code>+N 区间进行中</code>；一旦超过截止日仍未完成，就会破例留在「今日」标红提醒并计入角标。</p>
</details>

<details>
<summary><strong>5. 如何在多台电脑之间同步待办？</strong></summary>
<p>在「设置 → 数据存储 → 更改存储目录」中选择 OneDrive、坚果云等云盘同步目录即可。也可随时通过 JSON 导入导出手动迁移。</p>
</details>

---

## 开发者指南

<details>
<summary><strong>点击展开：本地开发、构建测试、项目结构与技术栈</strong></summary>

### 环境要求
- Node.js + [pnpm](https://pnpm.io/)
- Rust 工具链（`stable`，Windows 需 MSVC Build Tools / Visual Studio Build Tools）
- WebView2 Runtime（Windows 10/11 通常已预装）

### 安装依赖与开发调试
```bash
pnpm install
pnpm tauri dev
```

### 运行测试与构建
```bash
# 前端类型检查与构建
pnpm build

# 后端存储、备份与更新单元测试
cargo test --manifest-path src-tauri/Cargo.toml --lib

# 构建生产版（产出 exe 与 NSIS / MSI 安装包）
pnpm tauri build
```

### 项目结构
```text
.
├── card.html                        # 卡片窗口入口
├── orb.html                         # 悬浮球窗口入口
├── docs/images/                     # README 产品展示图
├── .github/workflows/release.yml    # GitHub Actions 自动构建、签名与发版
├── package.json
├── vite.config.ts
├── src/
│   ├── lib/
│   │   ├── dateUtils.ts             # 日期格式化、排序与 Markdown 复盘导出
│   │   ├── planUtils.ts             # 周期/区间匹配、逾期计算与统一统计口径
│   │   └── tauriApi.ts              # Tauri IPC 调用封装
│   ├── styles/
│   │   └── themes.css               # 白天/黑夜双模 CSS 变量
│   ├── types/
│   │   └── todo.ts                  # 前后端共享数据结构类型
│   └── windows/
│       ├── card/                    # 待办卡片窗口与组件（月历、规则编辑、设置、列表行）
│       └── orb/                     # 桌面悬浮球窗口
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json
    ├── capabilities/
    ├── icons/
    └── src/
        ├── main.rs                  # 程序入口
        ├── lib.rs                   # 插件注册、托盘、IPC 命令与全局状态
        ├── models.rs                # TodoItem / PlanItem / SettingsData 模型
        ├── storage.rs               # 原子写入、损坏留证、滚动备份与导入导出
        ├── updater.rs               # 安装版 / 便携版双模式验签自动更新
        └── window_mgr.rs            # 双窗口定位、多屏 DPI 夹紧与吸附动画
```

### 技术栈
- **桌面框架**：[Tauri 2](https://v2.tauri.app/)（`autostart` / `dialog` / `single-instance` / `tray-icon` / `updater`）
- **前端**：[React 19](https://react.dev/) + TypeScript + Vite 8
- **后端**：Rust（`serde` / `serde_json`）

</details>

---

## 许可与说明

本仓库目前未添加开源许可证文件，如需公开发布或二次分发请自行补充 `LICENSE`。
