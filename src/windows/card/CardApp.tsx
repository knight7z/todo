import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { listen } from "@tauri-apps/api/event";
import {
  applyImportJson,
  applyImportTodos,
  checkUpdate,
  downloadUpdate,
  finishHideCard,
  getAppVersion,
  getSnapshot,
  installAndRestartUpdate,
  openReleasePage,
  pickDirectoryDialog,
  pickJsonImportDialog,
  pickMarkdownImportDialog,
  previewImportJson,
  readTextFile,
  requestCloseCard,
  resetOrbPosition,
  resizeCardHeight,
  retryLoadSnapshot,
  saveExportDialog,
  saveTodos,
  setCardPinned,
  setCustomDataDir,
  triggerOrbCelebrate,
  updateSettings,
  writeTextFile,
} from "../../lib/tauriApi";
import {
  formatDateKey,
  formatShortMD,
  formatTimeNow,
  formatWeekday,
  parseDateKey,
  resolveEffectiveTheme,
  shiftDateKey,
  speedToScale,
  uid,
} from "../../lib/dateUtils";
import {
  buildMarkdownExport,
  parseMarkdownToTodos,
  type MdExportScope,
} from "../../lib/markdownUtils";
import {
  buildSortedDisplayRows,
  computeDayStats,
  createDraftFromPlan,
  formatPlanRuleLabel,
  getDayOfMonthFromKey,
  getIsoWeekday,
  getPlanRuleValidationError,
  type PlanRuleDraft,
  type VisiblePlanEntry,
} from "../../lib/planUtils";
import type {
  AppSnapshot,
  CardLayoutInfo,
  ImportPreview,
  PlanItem,
  PlanKind,
  SettingsData,
  ThemeMode,
  TodoItem,
  TodosData,
  UpdateCheckResult,
  UpdateProgress,
} from "../../types/todo";
import { MiniCalendar } from "./components/MiniCalendar";
import { PlanRuleEditor } from "./components/PlanRuleEditor";
import { SettingsPane, type UpdateUiStatus } from "./components/SettingsPane";
import { TodoRow } from "./components/TodoRow";

const AUTO_UPDATE_BOOT_DELAY_MS = 10_000;
const AUTO_UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;

function formatUpdateError(err: unknown): string {
  const raw = String(err ?? "").trim();
  if (!raw) return "更新失败，请稍后重试";
  const cleaned = raw.replace(/^Error:\s*/i, "").trim();
  if (/network|timeout|connect|dns|fetch|reqwest|offline|timed out/i.test(cleaned)) {
    return "网络连接失败，请重试";
  }
  if (/signature|minisign|verify|校验|签名/i.test(cleaned)) {
    return "校验失败，请前往下载页";
  }
  if (/permission|readonly|read-only|denied|只读|权限/i.test(cleaned)) {
    return "目录只读，请前往下载页";
  }
  return cleaned.length > 22 ? `${cleaned.slice(0, 22)}…` : cleaned;
}

const CELEBRATION_QUOTES = [
  {
    emoji: "🎉",
    title: "漂亮！今日待办全部清空啦",
    sub: "效率拉满，给自己点个赞 ✨",
    sparkles: ["✨", "🎊", "🌟"],
  },
  {
    emoji: "🥳",
    title: "满分通关！今天全部搞定",
    sub: "奖励自己摸一会儿鱼、喝口水吧 ☕",
    sparkles: ["🌟", "💫", "✨"],
  },
  {
    emoji: "🚀",
    title: "太丝滑了，清单彻底清零！",
    sub: "剩下的时间都是自由的 🎈",
    sparkles: ["✨", "🎈", "⭐"],
  },
  {
    emoji: "🏆",
    title: "今日任务 100% 达成！",
    sub: "干得漂亮，继续保持好状态 👏",
    sparkles: ["🌟", "🎉", "✨"],
  },
];

const SUN_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
  </svg>
);

const MOON_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
  </svg>
);

const PIN_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 17v5" />
    <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
  </svg>
);

const SEARCH_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="7" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);

const REPEAT_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="17 1 21 5 17 9" />
    <path d="M3 11V9a4 4 0 0 1 4-4h14" />
    <polyline points="7 23 3 19 7 15" />
    <path d="M21 13v2a4 4 0 0 1-4 4H3" />
  </svg>
);

const PLAN_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="18" rx="3" />
    <line x1="16" y1="2" x2="16" y2="6" />
    <line x1="8" y1="2" x2="8" y2="6" />
    <line x1="3" y1="10" x2="21" y2="10" />
    <path d="M9 15.5l2 2 4-4" />
  </svg>
);

const RANGE_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
    <line x1="16" y1="2" x2="16" y2="6" />
    <line x1="8" y1="2" x2="8" y2="6" />
    <line x1="3" y1="10" x2="21" y2="10" />
  </svg>
);

const PLUS_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round">
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);

const GEAR_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.84 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

export const CardApp: React.FC = () => {
  const [todos, setTodos] = useState<TodosData>({
    version: 1,
    dismissedRolloverFor: {},
    days: {},
    plans: [],
  });
  const [settings, setSettings] = useState<SettingsData>({
    themeMode: "light",
    motionSpeed: 0.55,
    autoStart: false,
    customDataDir: null,
    orbPosition: null,
    seenStartGuide: false,
    seenCloseGuide: false,
  });
  const [dataDir, setDataDir] = useState("");
  const [isPortable, setIsPortable] = useState(false);

  // Dual-mode auto-update state
  const [appVersion, setAppVersion] = useState("");
  const [updateStatus, setUpdateStatus] = useState<UpdateUiStatus>("idle");
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updateBarDismissed, setUpdateBarDismissed] = useState(false);
  const updateStatusRef = useRef<UpdateUiStatus>("idle");
  updateStatusRef.current = updateStatus;
  const hasAutoCheckedOnBootRef = useRef(false);

  const [todayKey, setTodayKey] = useState<string>(() => formatDateKey(new Date()));
  const [currentDate, setCurrentDate] = useState<string>(() => formatDateKey(new Date()));
  const [view, setView] = useState<"todos" | "settings">("todos");
  const [isOpen, setIsOpen] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [pinPopKey, setPinPopKey] = useState(0);

  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [calYear, setCalYear] = useState(() => new Date().getFullYear());
  const [calMonth, setCalMonth] = useState(() => new Date().getMonth());
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isToolsMenuOpen, setIsToolsMenuOpen] = useState(false);
  const [isPlanDrawerOpen, setIsPlanDrawerOpen] = useState(false);
  const [isCompletedPlansExpanded, setIsCompletedPlansExpanded] = useState(false);
  const [isCompletedExpanded, setIsCompletedExpanded] = useState(true);
  const [isRolloverPickerOpen, setIsRolloverPickerOpen] = useState(false);
  const [rolloverSelected, setRolloverSelected] = useState<Set<string>>(new Set());

  // Multi-mode quick-add (Scheme A: single / repeat / range)
  const [addMode, setAddMode] = useState<"single" | PlanKind>("single");
  const [isModeDropdownOpen, setIsModeDropdownOpen] = useState(false);
  const [newPlanDraft, setNewPlanDraft] = useState<PlanRuleDraft>(() => {
    const today = formatDateKey(new Date());
    return {
      repeatFreq: "weekly",
      repeatWeekdays: [getIsoWeekday(today)],
      repeatMonthDay: getDayOfMonthFromKey(today),
      startDate: today,
      endDate: shiftDateKey(today, 6),
    };
  });
  const [editingPlanRuleId, setEditingPlanRuleId] = useState<string | null>(null);
  const [deleteConfirmPlanId, setDeleteConfirmPlanId] = useState<string | null>(null);
  const [drawerEditingPlanId, setDrawerEditingPlanId] = useState<string | null>(null);
  const [drawerEditDraft, setDrawerEditDraft] = useState<PlanRuleDraft | null>(null);
  const [drawerEditText, setDrawerEditText] = useState("");

  const [addInputText, setAddInputText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedNotes, setExpandedNotes] = useState<Set<string>>(new Set());
  const [strikingIds, setStrikingIds] = useState<Set<string>>(new Set());
  const [uncheckingIds, setUncheckingIds] = useState<Set<string>>(new Set());
  const [enteringIds, setEnteringIds] = useState<Set<string>>(new Set());
  const [leavingIds, setLeavingIds] = useState<Set<string>>(new Set());
  const [starPopId, setStarPopId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [slideAnim, setSlideAnim] = useState<{ dir: "left" | "right"; key: number } | null>(null);

  // Celebration banner state
  const [celebrationQuoteIdx, setCelebrationQuoteIdx] = useState<number | null>(null);
  const celebrationTimerRef = useRef<number | null>(null);
  const celebrationRemainingRef = useRef(5500);
  const celebrationStartedAtRef = useRef(0);

  // Drag-to-reorder state
  const [dragState, setDragState] = useState<{
    sourceId: string;
    targetId: string | null;
    edge: "above" | "below" | null;
  } | null>(null);

  // Modals & toast
  const [loadStatus, setLoadStatus] = useState<"loading" | "ready" | "error">("loading");
  const [todosLoadError, setTodosLoadError] = useState<string | null>(null);
  const [settingsLoadError, setSettingsLoadError] = useState<string | null>(null);
  const [isRetryingLoad, setIsRetryingLoad] = useState(false);

  const [mdModalOpen, setMdModalOpen] = useState(false);
  const [mdScope, setMdScope] = useState<MdExportScope>("day");
  const [mdRangeStart, setMdRangeStart] = useState(() =>
    shiftDateKey(formatDateKey(new Date()), -6)
  );
  const [mdRangeEnd, setMdRangeEnd] = useState(() => formatDateKey(new Date()));
  const [importPrompt, setImportPrompt] = useState<{
    source: "json" | "md";
    path: string;
    preview: ImportPreview;
    parsedData?: TodosData;
    warnings?: string[];
  } | null>(null);
  const [toast, setToast] = useState<{
    seq: number;
    msg: string;
    variant: "default" | "error" | "undo";
    durationMs: number;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef(0);
  const lastToastRef = useRef<{
    msg: string;
    variant: "default" | "error" | "undo";
    actionLabel?: string;
  } | null>(null);

  const hasLoadedSnapshotRef = useRef(false);
  const loadStatusRef = useRef<"loading" | "ready" | "error">("loading");
  loadStatusRef.current = loadStatus;
  const todosLoadErrorRef = useRef<string | null>(null);
  todosLoadErrorRef.current = todosLoadError;
  const settingsLoadErrorRef = useRef<string | null>(null);
  settingsLoadErrorRef.current = settingsLoadError;

  const latestTodosRef = useRef<TodosData>(todos);
  latestTodosRef.current = todos;
  const lastSavedTodosRef = useRef<TodosData>(todos);
  const saveTodosSeqRef = useRef(0);
  const lastConfirmedTodosSeqRef = useRef(0);
  const inFlightTodosCountRef = useRef(0);

  const latestSettingsRef = useRef<SettingsData>(settings);
  latestSettingsRef.current = settings;
  const lastSavedSettingsRef = useRef<SettingsData>(settings);
  const saveSettingsSeqRef = useRef(0);
  const lastConfirmedSettingsSeqRef = useRef(0);
  const inFlightSettingsCountRef = useRef(0);

  const dragStateRef = useRef<{
    sourceId: string;
    targetId: string | null;
    edge: "above" | "below" | null;
  } | null>(null);
  const undoStackRef = useRef<
    Array<
      | { type: "todo"; dateKey: string; item: TodoItem; index: number }
      | { type: "plan-skip"; planId: string; planText: string; dateKey: string }
      | { type: "plan-delete"; plan: PlanItem; index: number }
    >
  >([]);
  const currentDateRef = useRef(currentDate);
  currentDateRef.current = currentDate;
  const todayKeyRef = useRef(todayKey);
  todayKeyRef.current = todayKey;

  const cardRef = useRef<HTMLDivElement>(null);
  const addInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map());
  const pendingFlipRef = useRef<Map<string, DOMRect> | null>(null);
  const closeHideTimerRef = useRef<number | null>(null);
  const lastReportedHeightRef = useRef<number>(0);
  const shrinkTimerRef = useRef<number | null>(null);
  const effectiveTheme = useMemo(
    () => resolveEffectiveTheme(settings.themeMode),
    [settings.themeMode]
  );

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    (
      msg: string,
      opts?: {
        variant?: "default" | "error" | "undo";
        durationMs?: number;
        actionLabel?: string;
        onAction?: () => void;
      }
    ) => {
      const variant = opts?.variant ?? "default";
      const durationMs =
        opts?.durationMs ??
        (variant === "error" ? 4500 : variant === "undo" ? 5000 : 2400);
      toastSeqRef.current += 1;
      lastToastRef.current = { msg, variant, actionLabel: opts?.actionLabel };
      setToast({
        seq: toastSeqRef.current,
        msg,
        variant,
        durationMs,
        actionLabel: opts?.actionLabel,
        onAction: opts?.onAction,
      });
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast(null);
      }, durationMs);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const hideCelebration = useCallback(() => {
    if (celebrationTimerRef.current !== null) {
      window.clearTimeout(celebrationTimerRef.current);
      celebrationTimerRef.current = null;
    }
    setCelebrationQuoteIdx(null);
  }, []);

  const triggerCelebration = useCallback(() => {
    hideCelebration();
    const nextIdx = Math.floor(Math.random() * CELEBRATION_QUOTES.length);
    setCelebrationQuoteIdx(nextIdx);
    celebrationRemainingRef.current = 5500;
    celebrationStartedAtRef.current = Date.now();
    celebrationTimerRef.current = window.setTimeout(() => {
      setCelebrationQuoteIdx(null);
    }, 5500);
  }, [hideCelebration]);

  const applyLayoutVars = useCallback((layout: CardLayoutInfo) => {
    const el = cardRef.current;
    if (!el) return;
    el.style.setProperty("--origin-x", layout.originX);
    el.style.setProperty("--origin-y", layout.originY);
    el.style.setProperty("--launch-dx", `${layout.launchDx}px`);
    el.style.setProperty("--launch-dy", `${layout.launchDy}px`);
    el.style.setProperty("--card-max-height", `${Math.round(layout.maxHeight)}px`);
  }, []);

  // Apply theme & motion scale
  useEffect(() => {
    const syncTheme = () => {
      const eff = resolveEffectiveTheme(settings.themeMode);
      document.body.classList.remove("theme-light", "theme-dark");
      document.body.classList.add(eff === "dark" ? "theme-dark" : "theme-light");
    };
    syncTheme();
    document.documentElement.style.setProperty(
      "--motion-scale",
      String(speedToScale(settings.motionSpeed))
    );

    if (settings.themeMode === "system" && window.matchMedia) {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      mq.addEventListener("change", syncTheme);
      return () => mq.removeEventListener("change", syncTheme);
    }
  }, [settings.themeMode, settings.motionSpeed]);

  const applySnapshotState = useCallback((snap: AppSnapshot) => {
    hasLoadedSnapshotRef.current = true;
    loadStatusRef.current = "ready";
    setLoadStatus("ready");
    const tErr = snap.todosLoadError ?? null;
    const sErr = snap.settingsLoadError ?? null;
    todosLoadErrorRef.current = tErr;
    settingsLoadErrorRef.current = sErr;
    setTodosLoadError(tErr);
    setSettingsLoadError(sErr);

    latestTodosRef.current = snap.todos;
    lastSavedTodosRef.current = snap.todos;
    setTodos(snap.todos);

    latestSettingsRef.current = snap.settings;
    lastSavedSettingsRef.current = snap.settings;
    setSettings(snap.settings);

    setDataDir(snap.dataDir);
    setIsPortable(snap.isPortable);
  }, []);

  // Initial snapshot & Tauri event listeners (with startup race retry)
  useEffect(() => {
    let mounted = true;
    let initLoaded = false;

    const loadSnapshotWithRetry = async () => {
      for (let attempt = 0; attempt < 12; attempt++) {
        if (!mounted || initLoaded) return;
        try {
          const snap = await getSnapshot();
          if (!mounted) return;
          initLoaded = true;
          applySnapshotState(snap);
          return;
        } catch (err) {
          if (attempt === 11) {
            console.error("Failed to fetch snapshot after retries:", err);
            if (mounted) {
              loadStatusRef.current = "error";
              setLoadStatus("error");
              const msg = `初始化数据加载失败：${String(err)}`;
              todosLoadErrorRef.current = msg;
              setTodosLoadError(msg);
            }
          } else {
            await new Promise((r) => window.setTimeout(r, 70 + attempt * 50));
          }
        }
      }
    };

    const unlistenFns: Array<() => void> = [];
    void listen<{ layout: CardLayoutInfo; openSettings: boolean }>("card:open", (e) => {
      if (!initLoaded) {
        void loadSnapshotWithRetry();
      }
      if (closeHideTimerRef.current !== null) {
        window.clearTimeout(closeHideTimerRef.current);
        closeHideTimerRef.current = null;
      }
      applyLayoutVars(e.payload.layout);
      setView(e.payload.openSettings ? "settings" : "todos");
      setIsToolsMenuOpen(false);
      if (cardRef.current) {
        void cardRef.current.offsetWidth;
      }
      window.requestAnimationFrame(() => {
        setIsOpen(true);
        if (!e.payload.openSettings) {
          window.setTimeout(() => addInputRef.current?.focus(), 140);
        }
      });
    }).then((u) => unlistenFns.push(u));

    void listen<{ layout: CardLayoutInfo }>("card:reposition", (e) => {
      applyLayoutVars(e.payload.layout);
    }).then((u) => unlistenFns.push(u));

    void listen<{ seq: number }>("card:close", (e) => {
      setIsOpen(false);
      setIsToolsMenuOpen(false);
      const closeMs = Math.round(230 * speedToScale(settings.motionSpeed));
      if (closeHideTimerRef.current !== null) {
        window.clearTimeout(closeHideTimerRef.current);
      }
      closeHideTimerRef.current = window.setTimeout(() => {
        void finishHideCard(e.payload.seq);
      }, closeMs);
    }).then((u) => unlistenFns.push(u));

    void listen<TodosData>("app:todos-updated", (e) => {
      if (inFlightTodosCountRef.current === 0) {
        latestTodosRef.current = e.payload;
        lastSavedTodosRef.current = e.payload;
        setTodos(e.payload);
      }
      todosLoadErrorRef.current = null;
      setTodosLoadError(null);
    }).then((u) => unlistenFns.push(u));

    void listen<SettingsData>("app:settings-updated", (e) => {
      if (inFlightSettingsCountRef.current === 0) {
        latestSettingsRef.current = e.payload;
        lastSavedSettingsRef.current = e.payload;
        setSettings(e.payload);
      }
      settingsLoadErrorRef.current = null;
      setSettingsLoadError(null);
    }).then((u) => unlistenFns.push(u));

    void listen<AppSnapshot>("app:snapshot-updated", (e) => {
      initLoaded = true;
      applySnapshotState(e.payload);
    }).then((u) => unlistenFns.push(u));

    void loadSnapshotWithRetry();

    // Midnight rollover watcher
    const midnightTimer = window.setInterval(() => {
      const nowKey = formatDateKey(new Date());
      setTodayKey((prevToday) => {
        if (prevToday !== nowKey) {
          setCurrentDate((cur) => (cur === prevToday ? nowKey : cur));
          return nowKey;
        }
        return prevToday;
      });
    }, 15000);

    return () => {
      mounted = false;
      window.clearInterval(midnightTimer);
      unlistenFns.forEach((fn) => fn());
    };
  }, [applyLayoutVars, applySnapshotState, settings.motionSpeed]);

  // Sync OS card window height dynamically to actual card content height (Scheme 1)
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;

    const syncHeight = (h: number) => {
      if (h < 150 || Math.abs(h - lastReportedHeightRef.current) < 2) return;
      const isGrowing = h > lastReportedHeightRef.current;
      lastReportedHeightRef.current = h;

      if (shrinkTimerRef.current !== null) {
        window.clearTimeout(shrinkTimerRef.current);
        shrinkTimerRef.current = null;
      }

      const doResize = () => {
        void resizeCardHeight(h).then((layout) => {
          if (layout && cardRef.current) {
            cardRef.current.style.setProperty("--origin-y", layout.originY);
            cardRef.current.style.setProperty("--launch-dy", `${layout.launchDy}px`);
          }
        });
      };

      if (isGrowing) {
        doResize();
      } else {
        shrinkTimerRef.current = window.setTimeout(doResize, 240);
      }
    };

    const ro = new ResizeObserver(() => {
      if (!cardRef.current) return;
      syncHeight(Math.ceil(cardRef.current.offsetHeight));
    });
    ro.observe(el);
    syncHeight(Math.ceil(el.offsetHeight));

    return () => {
      ro.disconnect();
      if (shrinkTimerRef.current !== null) {
        window.clearTimeout(shrinkTimerRef.current);
      }
    };
  }, []);

  // Close tools dropdown & add-mode dropdown on inside-card clicks elsewhere
  useEffect(() => {
    if (!isToolsMenuOpen && !isModeDropdownOpen) return;
    const onDocClick = () => {
      setIsToolsMenuOpen(false);
      setIsModeDropdownOpen(false);
    };
    window.addEventListener("click", onDocClick);
    return () => window.removeEventListener("click", onDocClick);
  }, [isToolsMenuOpen, isModeDropdownOpen]);

  // FLIP Animation playback after React commits reordered lists
  useLayoutEffect(() => {
    const before = pendingFlipRef.current;
    if (!before) return;
    pendingFlipRef.current = null;

    const scale = speedToScale(settings.motionSpeed);
    const durMs = Math.round(360 * scale);
    const animatedEls: HTMLElement[] = [];

    itemRefs.current.forEach((el, id) => {
      const first = before.get(id);
      if (!first) return;
      const last = el.getBoundingClientRect();
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.style.transition = "none";
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        animatedEls.push(el);
      }
    });

    if (animatedEls.length === 0) return;
    void document.body.offsetWidth;

    window.requestAnimationFrame(() => {
      animatedEls.forEach((el) => {
        el.style.transition = `transform ${durMs}ms var(--ease-spring)`;
        el.style.transform = "translate3d(0, 0, 0)";
      });
      window.setTimeout(() => {
        animatedEls.forEach((el) => {
          el.style.transition = "";
          el.style.transform = "";
        });
      }, durMs + 60);
    });
  });

  const captureFlipRects = useCallback(() => {
    const map = new Map<string, DOMRect>();
    itemRefs.current.forEach((el, id) => {
      map.set(id, el.getBoundingClientRect());
    });
    pendingFlipRef.current = map;
  }, []);

  const canPersistTodos = useCallback((): boolean => {
    if (!hasLoadedSnapshotRef.current || loadStatusRef.current !== "ready" || todosLoadErrorRef.current) {
      showToast("数据未正常加载，已暂停自动保存以防覆盖原文件", { variant: "error" });
      return false;
    }
    return true;
  }, [showToast]);

  const persistTodos = useCallback(
    (updater: (prev: TodosData) => TodosData): Promise<boolean> => {
      if (!canPersistTodos()) {
        return Promise.resolve(false);
      }
      const next = updater(latestTodosRef.current);
      const seq = ++saveTodosSeqRef.current;
      inFlightTodosCountRef.current += 1;
      latestTodosRef.current = next;
      setTodos(next);

      return saveTodos(next)
        .then(() => {
          if (seq >= lastConfirmedTodosSeqRef.current) {
            lastConfirmedTodosSeqRef.current = seq;
            lastSavedTodosRef.current = next;
          }
          return true;
        })
        .catch((err) => {
          if (seq === saveTodosSeqRef.current) {
            latestTodosRef.current = lastSavedTodosRef.current;
            setTodos(lastSavedTodosRef.current);
          }
          showToast(`保存失败，已回退：${String(err)}`, { variant: "error" });
          return false;
        })
        .finally(() => {
          inFlightTodosCountRef.current = Math.max(0, inFlightTodosCountRef.current - 1);
        });
    },
    [canPersistTodos, showToast]
  );

  // Fetch app version and listen to update progress events
  useEffect(() => {
    let mounted = true;
    let unlistenProgress: (() => void) | null = null;

    void getAppVersion()
      .then((ver) => {
        if (mounted && ver) setAppVersion(ver);
      })
      .catch(() => {
        // Ignore version lookup error during early startup race
      });

    void listen<UpdateProgress>("update:progress", (e) => {
      if (!mounted) return;
      const payload = e.payload;
      setUpdateProgress(payload);
      switch (payload.stage) {
        case "checking":
          setUpdateStatus("checking");
          break;
        case "downloading":
          setUpdateStatus("downloading");
          setUpdateError(null);
          setUpdateBarDismissed(false);
          break;
        case "verifying":
          setUpdateStatus("verifying");
          setUpdateError(null);
          setUpdateBarDismissed(false);
          break;
        case "extracting":
          setUpdateStatus("extracting");
          setUpdateError(null);
          setUpdateBarDismissed(false);
          break;
        case "backing_up":
          setUpdateStatus("backing_up");
          setUpdateError(null);
          setUpdateBarDismissed(false);
          break;
        case "ready":
          setUpdateStatus("ready");
          setUpdateError(null);
          setUpdateBarDismissed(false);
          break;
        case "error":
          setUpdateStatus("error");
          setUpdateError(formatUpdateError(payload.message));
          setUpdateBarDismissed(false);
          break;
      }
    })
      .then((u) => {
        if (mounted) {
          unlistenProgress = u;
        } else {
          u();
        }
      })
      .catch(() => {
        // Ignore listener registration failure outside Tauri runtime
      });

    return () => {
      mounted = false;
      if (unlistenProgress) unlistenProgress();
    };
  }, []);

  const canPersistSettings = useCallback((): boolean => {
    return (
      hasLoadedSnapshotRef.current &&
      loadStatusRef.current === "ready" &&
      !settingsLoadErrorRef.current
    );
  }, []);

  const persistSettings = useCallback(
    (updater: (prev: SettingsData) => SettingsData, toastMsg?: string): Promise<boolean> => {
      if (!canPersistSettings()) {
        showToast("设置未正常加载，已暂停保存以防覆盖原文件", { variant: "error" });
        return Promise.resolve(false);
      }
      const next = updater(latestSettingsRef.current);
      const seq = ++saveSettingsSeqRef.current;
      inFlightSettingsCountRef.current += 1;
      latestSettingsRef.current = next;
      setSettings(next);

      return updateSettings(next)
        .then((saved) => {
          if (seq >= lastConfirmedSettingsSeqRef.current) {
            lastConfirmedSettingsSeqRef.current = seq;
            lastSavedSettingsRef.current = saved;
            if (seq === saveSettingsSeqRef.current) {
              latestSettingsRef.current = saved;
              setSettings(saved);
            }
          }
          if (toastMsg) showToast(toastMsg);
          return true;
        })
        .catch((err) => {
          if (seq === saveSettingsSeqRef.current) {
            latestSettingsRef.current = lastSavedSettingsRef.current;
            setSettings(lastSavedSettingsRef.current);
          }
          showToast(`保存设置失败，已回退：${String(err)}`, { variant: "error" });
          return false;
        })
        .finally(() => {
          inFlightSettingsCountRef.current = Math.max(0, inFlightSettingsCountRef.current - 1);
        });
    },
    [canPersistSettings, showToast]
  );

  const runUpdateCheck = useCallback(
    async (manual: boolean) => {
      const cur = updateStatusRef.current;
      if (
        cur === "checking" ||
        cur === "downloading" ||
        cur === "verifying" ||
        cur === "extracting" ||
        cur === "backing_up"
      ) {
        return;
      }
      const prevStatus = cur;
      setUpdateStatus("checking");
      if (manual) {
        setUpdateError(null);
      }
      try {
        const res = await checkUpdate(manual);
        setUpdateInfo(res);
        if (res.hasUpdate && res.latestVersion) {
          setUpdateStatus("available");
          setUpdateError(null);
          const ignored =
            latestSettingsRef.current.ignoredUpdateVersion === res.latestVersion;
          setUpdateBarDismissed(!manual && ignored);
          if (manual) {
            showToast(`发现新版本 v${res.latestVersion}`);
          }
        } else {
          setUpdateStatus("up_to_date");
          setUpdateError(null);
          setUpdateBarDismissed(true);
          if (manual) {
            showToast("已是最新版本");
          }
        }
      } catch (err) {
        if (manual) {
          const msg = formatUpdateError(err);
          setUpdateStatus("error");
          setUpdateError(msg);
          setUpdateBarDismissed(false);
        } else {
          // Swallow silent auto-check errors quietly on offline startup
          setUpdateStatus(
            prevStatus === "available" || prevStatus === "ready" ? prevStatus : "idle"
          );
        }
      }
    },
    [showToast]
  );

  // Schedule silent auto-update check: 10s after snapshot load, then every 24h
  useEffect(() => {
    if (loadStatus !== "ready" || settings.autoCheckUpdate === false) {
      return;
    }

    let bootTimer: number | null = null;
    if (!hasAutoCheckedOnBootRef.current) {
      bootTimer = window.setTimeout(() => {
        hasAutoCheckedOnBootRef.current = true;
        if (latestSettingsRef.current.autoCheckUpdate !== false) {
          void runUpdateCheck(false);
        }
      }, AUTO_UPDATE_BOOT_DELAY_MS);
    }

    const dailyTimer = window.setInterval(() => {
      if (latestSettingsRef.current.autoCheckUpdate !== false) {
        void runUpdateCheck(false);
      }
    }, AUTO_UPDATE_INTERVAL_MS);

    return () => {
      if (bootTimer !== null) window.clearTimeout(bootTimer);
      window.clearInterval(dailyTimer);
    };
  }, [loadStatus, settings.autoCheckUpdate, runUpdateCheck]);

  const handleOpenReleasePage = useCallback(() => {
    const url = updateInfo?.releaseUrl;
    if (!url) return;
    void openReleasePage(url).catch((err) => {
      showToast(`打开下载页失败：${String(err)}`, { variant: "error" });
    });
  }, [showToast, updateInfo?.releaseUrl]);

  const handleDownloadUpdate = useCallback(() => {
    if (!updateInfo) return;
    if (updateInfo.isPortable && !updateInfo.portableWritable) {
      handleOpenReleasePage();
      return;
    }
    const cur = updateStatusRef.current;
    if (
      cur === "checking" ||
      cur === "downloading" ||
      cur === "verifying" ||
      cur === "extracting" ||
      cur === "backing_up"
    ) {
      return;
    }
    setUpdateStatus("downloading");
    setUpdateProgress({
      stage: "downloading",
      percent: 0,
      downloaded: 0,
      total: null,
      message: null,
    });
    setUpdateError(null);
    setUpdateBarDismissed(false);

    void downloadUpdate()
      .then((res) => {
        setUpdateInfo(res);
        setUpdateStatus("ready");
        setUpdateError(null);
        setUpdateBarDismissed(false);
      })
      .catch((err) => {
        const msg = formatUpdateError(err);
        setUpdateStatus("error");
        setUpdateError(msg);
        setUpdateBarDismissed(false);
      });
  }, [handleOpenReleasePage, updateInfo]);

  const handleInstallAndRestart = useCallback(() => {
    if (inFlightTodosCountRef.current > 0 || inFlightSettingsCountRef.current > 0) {
      showToast("正在保存数据，请稍候再重启", { variant: "error" });
      return;
    }
    // Note: Respects settingsLoadError gracefully — does not persist settings before restart
    void installAndRestartUpdate().catch((err) => {
      const msg = formatUpdateError(err);
      setUpdateStatus("error");
      setUpdateError(msg);
      setUpdateBarDismissed(false);
      showToast(`启动更新失败：${msg}`, { variant: "error" });
    });
  }, [showToast]);

  const handleIgnoreUpdateVersion = useCallback(() => {
    setUpdateBarDismissed(true);
    const ver = updateInfo?.latestVersion;
    if (ver && canPersistSettings()) {
      void persistSettings((prev) => ({ ...prev, ignoredUpdateVersion: ver }));
    }
  }, [canPersistSettings, persistSettings, updateInfo?.latestVersion]);

  const handleToggleAutoCheckUpdate = useCallback(() => {
    const nextVal = latestSettingsRef.current.autoCheckUpdate === false;
    void persistSettings(
      (prev) => ({ ...prev, autoCheckUpdate: nextVal }),
      nextVal ? "已开启自动检查更新" : "已关闭自动检查更新"
    );
  }, [persistSettings]);

  const handleRetryLoadSnapshot = useCallback(async () => {
    if (isRetryingLoad) return;
    setIsRetryingLoad(true);
    try {
      const snap = await retryLoadSnapshot();
      applySnapshotState(snap);
      if (snap.todosLoadError || snap.settingsLoadError) {
        showToast("仍有文件加载异常，请检查数据目录或从备份恢复", { variant: "error" });
      } else {
        showToast("数据已重新加载");
      }
    } catch (err) {
      loadStatusRef.current = "error";
      setLoadStatus("error");
      const msg = `重试加载失败：${String(err)}`;
      todosLoadErrorRef.current = msg;
      setTodosLoadError(msg);
      showToast(msg, { variant: "error" });
    } finally {
      setIsRetryingLoad(false);
    }
  }, [applySnapshotState, isRetryingLoad, showToast]);

  const handleUndoDelete = useCallback(() => {
    if (!canPersistTodos()) return;
    const stack = undoStackRef.current;
    while (stack.length > 0) {
      const entry = stack.pop()!;

      if (entry.type === "todo") {
        const curList = latestTodosRef.current.days[entry.dateKey] || [];
        if (curList.some((t) => t.id === entry.item.id)) {
          continue;
        }
        if (!entry.item.done && entry.dateKey === todayKeyRef.current) {
          hideCelebration();
        }
        void persistTodos((prev) => {
          const list = prev.days[entry.dateKey] || [];
          if (list.some((t) => t.id === entry.item.id)) return prev;
          const insertIdx = Math.max(0, Math.min(entry.index, list.length));
          return {
            ...prev,
            days: {
              ...prev.days,
              [entry.dateKey]: [
                ...list.slice(0, insertIdx),
                entry.item,
                ...list.slice(insertIdx),
              ],
            },
          };
        }).then((ok) => {
          if (ok) {
            showToast(
              entry.dateKey === currentDateRef.current
                ? "已撤销删除"
                : `已恢复至 ${formatShortMD(entry.dateKey)}`
            );
          } else {
            undoStackRef.current.push(entry);
            if (undoStackRef.current.length > 10) {
              undoStackRef.current.shift();
            }
          }
        });
        return;
      }

      if (entry.type === "plan-skip") {
        const plans = latestTodosRef.current.plans || [];
        const target = plans.find((p) => p.id === entry.planId);
        if (!target || !(target.skippedDates || []).includes(entry.dateKey)) {
          continue;
        }
        if (entry.dateKey === todayKeyRef.current) {
          hideCelebration();
        }
        void persistTodos((prev) => ({
          ...prev,
          plans: (prev.plans || []).map((p) =>
            p.id === entry.planId
              ? {
                  ...p,
                  skippedDates: (p.skippedDates || []).filter((d) => d !== entry.dateKey),
                }
              : p
          ),
        })).then((ok) => {
          if (ok) {
            showToast(`已恢复「${entry.planText.slice(0, 12)}${entry.planText.length > 12 ? "…" : ""}」`);
          } else {
            undoStackRef.current.push(entry);
            if (undoStackRef.current.length > 10) undoStackRef.current.shift();
          }
        });
        return;
      }

      if (entry.type === "plan-delete") {
        const plans = latestTodosRef.current.plans || [];
        if (plans.some((p) => p.id === entry.plan.id)) {
          continue;
        }
        hideCelebration();
        void persistTodos((prev) => {
          const list = prev.plans || [];
          if (list.some((p) => p.id === entry.plan.id)) return prev;
          const insertIdx = Math.max(0, Math.min(entry.index, list.length));
          return {
            ...prev,
            plans: [
              ...list.slice(0, insertIdx),
              entry.plan,
              ...list.slice(insertIdx),
            ],
          };
        }).then((ok) => {
          if (ok) {
            showToast("已恢复计划");
          } else {
            undoStackRef.current.push(entry);
            if (undoStackRef.current.length > 10) undoStackRef.current.shift();
          }
        });
        return;
      }
    }
  }, [canPersistTodos, hideCelebration, persistTodos, showToast]);

  // Keyboard Escape & Undo (Ctrl+Z / Cmd+Z) handler
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditableTarget = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)
      );

      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "z"
      ) {
        if (
          isEditableTarget ||
          importPrompt ||
          mdModalOpen ||
          Boolean(todosLoadError) ||
          loadStatus !== "ready"
        ) {
          return;
        }
        if (undoStackRef.current.length > 0) {
          e.preventDefault();
          handleUndoDelete();
        }
        return;
      }

      if (e.key !== "Escape") return;
      if (importPrompt) {
        setImportPrompt(null);
      } else if (mdModalOpen) {
        setMdModalOpen(false);
      } else if (isModeDropdownOpen) {
        setIsModeDropdownOpen(false);
      } else if (addMode !== "single") {
        setAddMode("single");
      } else if (deleteConfirmPlanId) {
        setDeleteConfirmPlanId(null);
      } else if (drawerEditingPlanId) {
        setDrawerEditingPlanId(null);
        setDrawerEditDraft(null);
      } else if (editingPlanRuleId) {
        setEditingPlanRuleId(null);
      } else if (isPlanDrawerOpen) {
        setIsPlanDrawerOpen(false);
      } else if (isToolsMenuOpen) {
        setIsToolsMenuOpen(false);
      } else if (editingId) {
        setEditingId(null);
      } else if (isSearchOpen) {
        setIsSearchOpen(false);
      } else if (isCalendarOpen) {
        setIsCalendarOpen(false);
      } else if (view === "settings") {
        setView("todos");
      } else if (!isPinned) {
        void requestCloseCard();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    importPrompt,
    mdModalOpen,
    isModeDropdownOpen,
    addMode,
    deleteConfirmPlanId,
    drawerEditingPlanId,
    editingPlanRuleId,
    isPlanDrawerOpen,
    isToolsMenuOpen,
    editingId,
    isSearchOpen,
    isCalendarOpen,
    view,
    isPinned,
    todosLoadError,
    loadStatus,
    handleUndoDelete,
  ]);

  // Derived data for currentDate (Scheme 3 unified stats & sorting)
  const allPlans = useMemo(() => todos.plans || [], [todos.plans]);
  const dayItems = useMemo(() => todos.days[currentDate] || [], [todos.days, currentDate]);
  const dayStats = useMemo(
    () => computeDayStats(dayItems, allPlans, currentDate, todayKey),
    [dayItems, allPlans, currentDate, todayKey]
  );
  const { activeRows, doneRows } = useMemo(
    () => buildSortedDisplayRows(dayItems, dayStats.visiblePlans),
    [dayItems, dayStats.visiblePlans]
  );
  const activeTodosForDrag = useMemo(
    () =>
      activeRows
        .filter((r): r is Extract<typeof r, { source: "todo" }> => r.source === "todo")
        .map((r) => r.item),
    [activeRows]
  );
  const activePlansInDrawer = useMemo(
    () => allPlans.filter((p) => p.kind === "repeat" || !p.rangeDoneDate),
    [allPlans]
  );
  const completedRangePlansInDrawer = useMemo(
    () => allPlans.filter((p) => p.kind === "range" && Boolean(p.rangeDoneDate)),
    [allPlans]
  );
  const hasActivePlans = activePlansInDrawer.length > 0;

  // Cross-day rollover source (most recent past day with unfinished, un-moved items)
  const rolloverSource = useMemo(() => {
    if (currentDate !== todayKey || todos.dismissedRolloverFor[todayKey]) return null;
    const pastKeys = Object.keys(todos.days)
      .filter((k) => k < todayKey)
      .sort((a, b) => (a > b ? -1 : 1));
    for (const k of pastKeys) {
      const pending = (todos.days[k] || []).filter((t) => !t.done && !t.movedToDate);
      if (pending.length > 0) {
        return { dateKey: k, items: pending };
      }
    }
    return null;
  }, [currentDate, todayKey, todos]);

  useEffect(() => {
    if (rolloverSource) {
      setRolloverSelected(new Set(rolloverSource.items.map((i) => i.id)));
      setIsRolloverPickerOpen(false);
    }
  }, [rolloverSource?.dateKey]);

  // Day switching
  const switchDay = useCallback(
    (targetKey: string, direction?: "left" | "right", highlightItemId?: string) => {
      if (targetKey === currentDate && !highlightItemId) return;
      hideCelebration();
      const dir = direction ?? (targetKey > currentDate ? "right" : "left");
      setCurrentDate(targetKey);
      const parsed = parseDateKey(targetKey);
      setCalYear(parsed.getFullYear());
      setCalMonth(parsed.getMonth());
      setDeleteConfirmPlanId(null);
      setEditingPlanRuleId(null);
      setSlideAnim({ dir, key: Date.now() });
      if (highlightItemId) {
        setHighlightedId(highlightItemId);
        window.setTimeout(() => setHighlightedId(null), 1600);
      }
    },
    [currentDate, hideCelebration]
  );

  const selectAddMode = (mode: "single" | PlanKind) => {
    setIsModeDropdownOpen(false);
    setAddMode(mode);
    if (mode === "repeat") {
      setNewPlanDraft((prev) => ({
        ...prev,
        repeatFreq: prev.repeatFreq || "weekly",
        repeatWeekdays:
          prev.repeatWeekdays.length > 0
            ? prev.repeatWeekdays
            : [getIsoWeekday(currentDate)],
        repeatMonthDay: getDayOfMonthFromKey(currentDate),
      }));
    } else if (mode === "range") {
      setNewPlanDraft((prev) => ({
        ...prev,
        startDate: currentDate,
        endDate: shiftDateKey(currentDate, 6),
      }));
    }
    window.setTimeout(() => addInputRef.current?.focus(), 60);
  };

  // Add todo or plan (Scheme A)
  const handleAddTodo = () => {
    const text = addInputText.trim();
    if (!text) return;
    if (!canPersistTodos()) return;

    if (addMode === "single") {
      hideCelebration();
      const newId = uid();
      setEnteringIds((prev) => new Set(prev).add(newId));
      window.setTimeout(() => {
        setEnteringIds((prev) => {
          const next = new Set(prev);
          next.delete(newId);
          return next;
        });
      }, Math.round(450 * speedToScale(settings.motionSpeed)));

      void persistTodos((prev) => {
        const curList = prev.days[currentDate] || [];
        const minOrder = curList.reduce((m, t) => Math.min(m, t.createdOrder || 0), 0);
        const nextItem: TodoItem = {
          id: newId,
          text,
          done: false,
          doneAt: null,
          starred: false,
          note: "",
          createdOrder: minOrder - 1,
        };
        return {
          ...prev,
          days: {
            ...prev.days,
            [currentDate]: [nextItem, ...curList],
          },
        };
      });
      setAddInputText("");
      return;
    }

    // Validate repeat / range plan rule before creating
    const ruleErr = getPlanRuleValidationError(addMode, newPlanDraft);
    if (ruleErr) {
      showToast(ruleErr, { variant: "error" });
      return;
    }

    const planId = `p_${uid()}`;
    const enterKey = `plan:${planId}`;
    const createdDate = currentDate;
    const planMode = addMode;
    const draftCopy: PlanRuleDraft = {
      ...newPlanDraft,
      repeatWeekdays: [...newPlanDraft.repeatWeekdays],
    };

    hideCelebration();
    setEnteringIds((prev) => new Set(prev).add(enterKey));
    window.setTimeout(() => {
      setEnteringIds((prev) => {
        const next = new Set(prev);
        next.delete(enterKey);
        return next;
      });
    }, Math.round(450 * speedToScale(settings.motionSpeed)));

    void persistTodos((prev) => {
      const plans = prev.plans || [];
      const minOrder = plans.reduce((m, p) => Math.min(m, p.createdOrder || 0), 0);
      const newPlan: PlanItem =
        planMode === "repeat"
          ? {
              id: planId,
              kind: "repeat",
              text,
              note: "",
              starred: false,
              createdDate,
              createdOrder: minOrder - 1,
              repeatFreq: draftCopy.repeatFreq,
              repeatWeekdays:
                draftCopy.repeatFreq === "weekly"
                  ? Array.from(new Set(draftCopy.repeatWeekdays)).sort((a, b) => a - b)
                  : [],
              repeatMonthDay:
                draftCopy.repeatFreq === "monthly" ? draftCopy.repeatMonthDay : null,
              doneDates: {},
              skippedDates: [],
            }
          : {
              id: planId,
              kind: "range",
              text,
              note: "",
              starred: false,
              createdDate,
              createdOrder: minOrder - 1,
              startDate: draftCopy.startDate,
              endDate: draftCopy.endDate,
              doneDates: {},
              skippedDates: [],
              rangeDoneDate: null,
              rangeDoneAt: null,
            };
      return {
        ...prev,
        plans: [newPlan, ...plans],
      };
    }).then((ok) => {
      if (ok) {
        setAddInputText("");
        setAddMode("single");
        showToast(planMode === "repeat" ? "已添加周期重复计划" : "已添加日期区间计划");
      }
    });
  };

  // Toggle Done (works for both normal TodoItem and PlanItem using "plan:" prefix)
  const handleToggleDone = (item: TodoItem) => {
    if (strikingIds.has(item.id) || uncheckingIds.has(item.id)) return;
    if (!canPersistTodos()) return;
    const scale = speedToScale(settings.motionSpeed);
    const isPlanRow = item.id.startsWith("plan:");
    const rawPlanId = isPlanRow ? item.id.slice(5) : null;
    const actionDate = currentDate;

    if (!item.done) {
      setStrikingIds((prev) => new Set(prev).add(item.id));
      window.setTimeout(() => {
        captureFlipRects();
        const curDayTodos = latestTodosRef.current.days[todayKeyRef.current] || [];
        const preStats =
          actionDate === todayKeyRef.current
            ? computeDayStats(
                curDayTodos,
                latestTodosRef.current.plans,
                todayKeyRef.current,
                todayKeyRef.current
              )
            : null;

        setStrikingIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });

        const nowTime = formatTimeNow();
        let nextWasAllDone = false;

        void persistTodos((prev) => {
          let next: TodosData;
          if (isPlanRow && rawPlanId) {
            next = {
              ...prev,
              plans: (prev.plans || []).map((p) => {
                if (p.id !== rawPlanId) return p;
                if (p.kind === "repeat") {
                  return {
                    ...p,
                    doneDates: { ...(p.doneDates || {}), [actionDate]: nowTime },
                  };
                }
                return {
                  ...p,
                  rangeDoneDate: actionDate,
                  rangeDoneAt: nowTime,
                };
              }),
            };
          } else {
            next = {
              ...prev,
              days: {
                ...prev.days,
                [actionDate]: (prev.days[actionDate] || []).map((t) =>
                  t.id === item.id ? { ...t, done: true, doneAt: nowTime } : t
                ),
              },
            };
          }

          if (actionDate === todayKeyRef.current && preStats && !preStats.allDone) {
            const postStats = computeDayStats(
              next.days[todayKeyRef.current] || [],
              next.plans,
              todayKeyRef.current,
              todayKeyRef.current
            );
            nextWasAllDone = postStats.allDone;
          }
          return next;
        }).then((ok) => {
          if (ok && nextWasAllDone) {
            window.setTimeout(() => {
              triggerCelebration();
              void triggerOrbCelebrate();
            }, Math.round(140 * scale));
          }
        });
      }, Math.round(350 * scale));
    } else {
      hideCelebration();
      setUncheckingIds((prev) => new Set(prev).add(item.id));
      window.setTimeout(() => {
        captureFlipRects();
        setUncheckingIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
        void persistTodos((prev) => {
          if (isPlanRow && rawPlanId) {
            return {
              ...prev,
              plans: (prev.plans || []).map((p) => {
                if (p.id !== rawPlanId) return p;
                if (p.kind === "repeat") {
                  const nextDone = { ...(p.doneDates || {}) };
                  delete nextDone[actionDate];
                  return { ...p, doneDates: nextDone };
                }
                return { ...p, rangeDoneDate: null, rangeDoneAt: null };
              }),
            };
          }
          return {
            ...prev,
            days: {
              ...prev.days,
              [actionDate]: (prev.days[actionDate] || []).map((t) =>
                t.id === item.id ? { ...t, done: false, doneAt: null } : t
              ),
            },
          };
        });
      }, Math.round(200 * scale));
    }
  };

  const handleCommitEdit = (id: string, nextText: string) => {
    setEditingId(null);
    const trimmed = nextText.trim();
    if (!trimmed) return;
    if (id.startsWith("plan:")) {
      const planId = id.slice(5);
      const existing = (latestTodosRef.current.plans || []).find((p) => p.id === planId);
      if (existing && existing.text === trimmed) return;
      void persistTodos((prev) => ({
        ...prev,
        plans: (prev.plans || []).map((p) =>
          p.id === planId ? { ...p, text: trimmed } : p
        ),
      }));
      return;
    }
    const existing = (latestTodosRef.current.days[currentDate] || []).find((t) => t.id === id);
    if (existing && existing.text === trimmed) return;
    void persistTodos((prev) => ({
      ...prev,
      days: {
        ...prev.days,
        [currentDate]: (prev.days[currentDate] || []).map((t) =>
          t.id === id ? { ...t, text: trimmed } : t
        ),
      },
    }));
  };

  const handleToggleStar = (id: string) => {
    if (!canPersistTodos()) return;
    captureFlipRects();
    setStarPopId(id);
    window.setTimeout(() => setStarPopId(null), 500);
    if (id.startsWith("plan:")) {
      const planId = id.slice(5);
      void persistTodos((prev) => ({
        ...prev,
        plans: (prev.plans || []).map((p) =>
          p.id === planId ? { ...p, starred: !p.starred } : p
        ),
      }));
      return;
    }
    void persistTodos((prev) => ({
      ...prev,
      days: {
        ...prev.days,
        [currentDate]: (prev.days[currentDate] || []).map((t) =>
          t.id === id ? { ...t, starred: !t.starred } : t
        ),
      },
    }));
  };

  const handleToggleNote = (id: string) => {
    setExpandedNotes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleChangeNote = (id: string, note: string) => {
    if (id.startsWith("plan:")) {
      const planId = id.slice(5);
      void persistTodos((prev) => ({
        ...prev,
        plans: (prev.plans || []).map((p) =>
          p.id === planId ? { ...p, note } : p
        ),
      }));
      return;
    }
    void persistTodos((prev) => ({
      ...prev,
      days: {
        ...prev.days,
        [currentDate]: (prev.days[currentDate] || []).map((t) =>
          t.id === id ? { ...t, note } : t
        ),
      },
    }));
  };

  const handleSavePlanRule = (
    planId: string,
    draft: PlanRuleDraft,
    nextText?: string
  ) => {
    if (!canPersistTodos()) return;
    const target = (latestTodosRef.current.plans || []).find((p) => p.id === planId);
    if (!target) return;
    const ruleErr = getPlanRuleValidationError(target.kind, draft);
    if (ruleErr) {
      showToast(ruleErr, { variant: "error" });
      return;
    }
    const trimmedText = nextText !== undefined ? nextText.trim() : target.text;
    if (!trimmedText) {
      showToast("计划标题不能为空", { variant: "error" });
      return;
    }
    void persistTodos((prev) => ({
      ...prev,
      plans: (prev.plans || []).map((p) => {
        if (p.id !== planId) return p;
        if (p.kind === "repeat") {
          return {
            ...p,
            text: trimmedText,
            repeatFreq: draft.repeatFreq,
            repeatWeekdays:
              draft.repeatFreq === "weekly"
                ? Array.from(new Set(draft.repeatWeekdays)).sort((a, b) => a - b)
                : [],
            repeatMonthDay:
              draft.repeatFreq === "monthly" ? draft.repeatMonthDay : null,
          };
        }
        return {
          ...p,
          text: trimmedText,
          startDate: draft.startDate,
          endDate: draft.endDate,
        };
      }),
    })).then((ok) => {
      if (ok) {
        setEditingPlanRuleId(null);
        setDrawerEditingPlanId(null);
        setDrawerEditDraft(null);
        showToast("计划规则已更新");
      }
    });
  };

  const handleSkipRepeatPlan = (plan: PlanItem) => {
    if (!canPersistTodos()) return;
    const skipDate = currentDate;
    setDeleteConfirmPlanId(null);
    const enterKey = `plan:${plan.id}`;
    setLeavingIds((prev) => new Set(prev).add(enterKey));
    const delay = Math.round(210 * speedToScale(settings.motionSpeed));
    window.setTimeout(() => {
      setLeavingIds((prev) => {
        const next = new Set(prev);
        next.delete(enterKey);
        return next;
      });
      void persistTodos((prev) => ({
        ...prev,
        plans: (prev.plans || []).map((p) =>
          p.id === plan.id
            ? {
                ...p,
                skippedDates: Array.from(new Set([...(p.skippedDates || []), skipDate])),
              }
            : p
        ),
      })).then((ok) => {
        if (!ok) return;
        undoStackRef.current.push({
          type: "plan-skip",
          planId: plan.id,
          planText: plan.text,
          dateKey: skipDate,
        });
        if (undoStackRef.current.length > 10) undoStackRef.current.shift();
        showToast(skipDate === todayKey ? "已跳过今日重复任务" : `已跳过 ${formatShortMD(skipDate)} 重复任务`, {
          variant: "undo",
          durationMs: 5000,
          actionLabel: "撤销",
          onAction: handleUndoDelete,
        });
      });
    }, delay);
  };

  const handleDeletePlan = (plan: PlanItem) => {
    if (!canPersistTodos()) return;
    setDeleteConfirmPlanId(null);
    if (editingPlanRuleId === plan.id) setEditingPlanRuleId(null);
    if (drawerEditingPlanId === plan.id) {
      setDrawerEditingPlanId(null);
      setDrawerEditDraft(null);
    }
    const rowKey = `plan:${plan.id}`;
    const plans = latestTodosRef.current.plans || [];
    const origIndex = plans.findIndex((p) => p.id === plan.id);
    if (origIndex < 0) return;

    setLeavingIds((prev) => new Set(prev).add(rowKey));
    const delay = Math.round(210 * speedToScale(settings.motionSpeed));
    window.setTimeout(() => {
      setLeavingIds((prev) => {
        const next = new Set(prev);
        next.delete(rowKey);
        return next;
      });
      void persistTodos((prev) => ({
        ...prev,
        plans: (prev.plans || []).filter((p) => p.id !== plan.id),
      })).then((ok) => {
        if (!ok) return;
        undoStackRef.current.push({
          type: "plan-delete",
          plan,
          index: origIndex,
        });
        if (undoStackRef.current.length > 10) undoStackRef.current.shift();
        const label =
          plan.text.length > 12 ? `${plan.text.slice(0, 12)}…` : plan.text;
        showToast(
          plan.kind === "repeat" ? `已停用「${label}」` : `已删除「${label}」`,
          {
            variant: "undo",
            durationMs: 5000,
            actionLabel: "撤销",
            onAction: handleUndoDelete,
          }
        );
      });
    }, delay);
  };

  const handleCopyToToday = (item: TodoItem) => {
    if (!canPersistTodos()) return;
    const newId = uid();
    void persistTodos((prev) => {
      const todayList = prev.days[todayKey] || [];
      const minOrder = todayList.reduce((m, t) => Math.min(m, t.createdOrder || 0), 0);
      const copy: TodoItem = {
        id: newId,
        text: item.text,
        done: false,
        doneAt: null,
        starred: item.starred,
        note: item.note,
        fromDate: currentDate,
        createdOrder: minOrder - 1,
      };
      return {
        ...prev,
        days: {
          ...prev.days,
          [todayKey]: [copy, ...todayList],
        },
      };
    }).then((ok) => {
      if (ok) showToast("已复制到今日待办");
    });
  };

  const handleDelete = (id: string) => {
    if (leavingIds.has(id)) return;
    if (!canPersistTodos()) return;
    const deleteDateKey = currentDate;
    setLeavingIds((prev) => new Set(prev).add(id));
    const delay = Math.round(230 * speedToScale(settings.motionSpeed));
    window.setTimeout(() => {
      setLeavingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      const curList = latestTodosRef.current.days[deleteDateKey] || [];
      const origIndex = curList.findIndex((t) => t.id === id);
      if (origIndex < 0) return;
      const deletedItem = curList[origIndex];

      void persistTodos((prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [deleteDateKey]: (prev.days[deleteDateKey] || []).filter((t) => t.id !== id),
        },
      })).then((ok) => {
        if (!ok) return;
        undoStackRef.current.push({
          type: "todo",
          dateKey: deleteDateKey,
          item: deletedItem,
          index: origIndex,
        });
        if (undoStackRef.current.length > 10) {
          undoStackRef.current.shift();
        }
        const label =
          deletedItem.text.length > 12
            ? `${deletedItem.text.slice(0, 12)}…`
            : deletedItem.text;
        showToast(`已删除「${label}」`, {
          variant: "undo",
          durationMs: 5000,
          actionLabel: "撤销",
          onAction: handleUndoDelete,
        });
      });
    }, delay);
  };

  // Pointer-based drag reorder for active items
  const handleDragPointerDown = (e: React.PointerEvent, sourceId: string) => {
    if (e.button !== 0) return;
    if (!canPersistTodos()) return;
    e.preventDefault();
    const initialDrag = { sourceId, targetId: null as string | null, edge: null as "above" | "below" | null };
    dragStateRef.current = initialDrag;
    setDragState(initialDrag);

    const onMove = (ev: PointerEvent) => {
      let bestTarget: string | null = null;
      let bestEdge: "above" | "below" | null = null;

      activeTodosForDrag.forEach((it) => {
        if (it.id === sourceId || it.movedToDate) return;
        const el = itemRefs.current.get(it.id);
        if (!el) return;
        const rect = el.getBoundingClientRect();
        if (ev.clientY >= rect.top - 4 && ev.clientY <= rect.bottom + 4) {
          bestTarget = it.id;
          bestEdge = ev.clientY < rect.top + rect.height / 2 ? "above" : "below";
        }
      });

      const nextDrag = { sourceId, targetId: bestTarget, edge: bestEdge };
      dragStateRef.current = nextDrag;
      setDragState(nextDrag);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);

      const cur = dragStateRef.current;
      dragStateRef.current = null;
      setDragState(null);

      if (cur && cur.targetId && cur.edge) {
        const ordered = [...activeTodosForDrag];
        const srcIdx = ordered.findIndex((t) => t.id === cur.sourceId);
        const tgtIdx = ordered.findIndex((t) => t.id === cur.targetId);
        if (srcIdx >= 0 && tgtIdx >= 0) {
          captureFlipRects();
          const [moved] = ordered.splice(srcIdx, 1);
          const tgtItem = ordered.find((t) => t.id === cur.targetId);
          if (tgtItem) {
            moved.starred = tgtItem.starred;
          }
          let insertIdx = ordered.findIndex((t) => t.id === cur.targetId);
          if (cur.edge === "below") insertIdx += 1;
          ordered.splice(insertIdx, 0, moved);
          const newOrderMap = new Map<string, { starred: boolean; order: number }>();
          ordered.forEach((it, idx) =>
            newOrderMap.set(it.id, { starred: it.starred, order: idx + 1 })
          );
          void persistTodos((prev) => ({
            ...prev,
            days: {
              ...prev.days,
              [currentDate]: (prev.days[currentDate] || []).map((t) => {
                const upd = newOrderMap.get(t.id);
                return upd
                  ? { ...t, starred: upd.starred, createdOrder: upd.order }
                  : t;
              }),
            },
          }));
        }
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // Cross-day migration
  const handleMoveRollover = (idsToMove: string[]) => {
    if (!rolloverSource || idsToMove.length === 0) return;
    if (!canPersistTodos()) return;
    hideCelebration();
    const idSet = new Set(idsToMove);
    const sourceKey = rolloverSource.dateKey;

    void persistTodos((prev) => {
      const srcList = prev.days[sourceKey] || [];
      const todayList = prev.days[todayKey] || [];
      let minOrder = todayList.reduce((m, t) => Math.min(m, t.createdOrder || 0), 0);
      const copied: TodoItem[] = [];

      const nextSrcList = srcList.map((it) => {
        if (idSet.has(it.id)) {
          minOrder -= 1;
          copied.push({
            id: uid(),
            text: it.text,
            done: false,
            doneAt: null,
            starred: it.starred,
            note: it.note,
            fromDate: sourceKey,
            createdOrder: minOrder,
          });
          return { ...it, movedToDate: todayKey };
        }
        return it;
      });

      return {
        ...prev,
        dismissedRolloverFor: { ...prev.dismissedRolloverFor, [todayKey]: true },
        days: {
          ...prev.days,
          [sourceKey]: nextSrcList,
          [todayKey]: [...copied, ...todayList],
        },
      };
    }).then((ok) => {
      if (ok) showToast(`已将 ${idsToMove.length} 条待办迁入今天`);
    });
  };

  const handleDismissRollover = () => {
    persistTodos((prev) => ({
      ...prev,
      dismissedRolloverFor: { ...prev.dismissedRolloverFor, [todayKey]: true },
    }));
  };

  // Header actions: Permanent manual theme switch
  const handleToggleManualTheme = () => {
    const nextMode: ThemeMode = effectiveTheme === "dark" ? "light" : "dark";
    persistSettings((prev) => ({ ...prev, themeMode: nextMode }));
  };

  const handleTogglePin = () => {
    const nextPinned = !isPinned;
    setIsPinned(nextPinned);
    setPinPopKey((k) => k + 1);
    void setCardPinned(nextPinned);
  };

  const handleToggleSearch = () => {
    setIsSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsCalendarOpen(false);
        setIsPlanDrawerOpen(false);
        window.setTimeout(() => searchInputRef.current?.focus(), 80);
      }
      return next;
    });
  };

  const handleTogglePlanDrawer = () => {
    setIsPlanDrawerOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsCalendarOpen(false);
        setIsSearchOpen(false);
      } else {
        setDrawerEditingPlanId(null);
        setDrawerEditDraft(null);
      }
      return next;
    });
  };

  // Search results across all days
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const matches: Array<{ dateKey: string; item: TodoItem }> = [];
    Object.keys(todos.days)
      .sort((a, b) => (a > b ? -1 : 1))
      .forEach((dk) => {
        (todos.days[dk] || []).forEach((it) => {
          if (
            it.text.toLowerCase().includes(q) ||
            (it.note && it.note.toLowerCase().includes(q))
          ) {
            matches.push({ dateKey: dk, item: it });
          }
        });
      });
    return matches.slice(0, 40);
  }, [searchQuery, todos.days]);

  // Export & Import flows
  const mdExport = useMemo(() => {
    if (!mdModalOpen) return null;
    return buildMarkdownExport(todos, {
      scope: mdScope,
      currentDate,
      startDate: mdRangeStart,
      endDate: mdRangeEnd,
      todayKey,
    });
  }, [mdModalOpen, todos, mdScope, currentDate, mdRangeStart, mdRangeEnd, todayKey]);

  const handleExportMarkdown = () => {
    setMdScope("day");
    setMdRangeEnd(currentDate);
    setMdRangeStart(shiftDateKey(currentDate, -6));
    setMdModalOpen(true);
  };

  const handleSaveMarkdownFile = async () => {
    if (!mdExport || mdExport.error || !mdExport.markdown) return;
    try {
      const path = await saveExportDialog(
        mdExport.fileName || `todo-${currentDate}.md`,
        "Markdown 文件",
        ["md"]
      );
      if (!path) return;
      await writeTextFile(path, mdExport.markdown);
      showToast("Markdown 复盘已保存");
    } catch (err) {
      showToast(`保存 Markdown 失败：${String(err)}`, { variant: "error" });
    }
  };

  const handleExportJson = async () => {
    try {
      const path = await saveExportDialog(
        `todo-backup-${todayKey}.json`,
        "JSON 备份文件",
        ["json"]
      );
      if (!path) return;
      await writeTextFile(path, JSON.stringify(todos, null, 2));
      showToast("JSON 备份已导出");
    } catch (err) {
      showToast(`导出备份失败：${String(err)}`, { variant: "error" });
    }
  };

  const handleStartImportJson = async () => {
    try {
      const path = await pickJsonImportDialog();
      if (!path) return;
      const preview = await previewImportJson(path);
      setImportPrompt({ source: "json", path, preview });
    } catch (err) {
      showToast(`读取备份失败：${String(err)}`, { variant: "error" });
    }
  };

  const handleStartImportMarkdown = async () => {
    try {
      const path = await pickMarkdownImportDialog();
      if (!path) return;
      const raw = await readTextFile(path);
      const { data, preview, warnings } = parseMarkdownToTodos(raw, currentDate);
      setImportPrompt({
        source: "md",
        path,
        preview,
        parsedData: data,
        warnings,
      });
    } catch (err) {
      showToast(`解析 Markdown 失败：${String(err)}`, { variant: "error" });
    }
  };

  const handleConfirmImport = async (mode: "overwrite" | "merge") => {
    if (!importPrompt) return;
    if (mode === "merge" && todosLoadErrorRef.current) {
      showToast("数据加载异常，已暂停合并导入以防覆盖原有文件", { variant: "error" });
      return;
    }
    try {
      const next =
        importPrompt.source === "md"
          ? await applyImportTodos(
              importPrompt.parsedData!,
              mode,
              mode === "merge"
            )
          : await applyImportJson(importPrompt.path, mode);
      latestTodosRef.current = next;
      lastSavedTodosRef.current = next;
      setTodos(next);
      if (mode === "overwrite") {
        todosLoadErrorRef.current = null;
        setTodosLoadError(null);
        setEditingPlanRuleId(null);
        setDeleteConfirmPlanId(null);
        setDrawerEditingPlanId(null);
        setDrawerEditDraft(null);
      }
      const source = importPrompt.source;
      setImportPrompt(null);
      showToast(
        source === "md"
          ? mode === "overwrite"
            ? "已从 Markdown 覆盖恢复"
            : "已从 Markdown 按日期合并去重"
          : mode === "overwrite"
          ? "已整体覆盖恢复备份"
          : "已按日期去重合并备份"
      );
    } catch (err) {
      showToast(`导入失败：${String(err)}`, { variant: "error" });
    }
  };

  const handlePickDataDir = async () => {
    try {
      const picked = await pickDirectoryDialog(dataDir || undefined);
      if (!picked) return;
      const snap = await setCustomDataDir(picked);
      applySnapshotState(snap);
      showToast("已切换数据存储目录");
    } catch (err) {
      showToast(`切换目录失败：${String(err)}`, { variant: "error" });
    }
  };

  const handleResetDataDir = async () => {
    try {
      const snap = await setCustomDataDir(null);
      applySnapshotState(snap);
      showToast("已恢复默认数据目录");
    } catch (err) {
      showToast(`恢复默认目录失败：${String(err)}`, { variant: "error" });
    }
  };

  const isToday = currentDate === todayKey;
  const dateTagText = isToday
    ? "今天"
    : currentDate === shiftDateKey(todayKey, -1)
    ? `昨天 · ${formatWeekday(currentDate)}`
    : formatWeekday(currentDate);

  const registerItemRef = useCallback((id: string, el: HTMLElement | null) => {
    if (el) itemRefs.current.set(id, el);
    else itemRefs.current.delete(id);
  }, []);

  const quote =
    celebrationQuoteIdx !== null ? CELEBRATION_QUOTES[celebrationQuoteIdx] : null;

  return (
    <div
      className="card-window-stage"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isPinned) {
          void requestCloseCard();
        }
      }}
    >
      <section
        ref={cardRef}
        className={`todo-card ${isOpen ? "is-open" : ""} ${
          view === "settings" || mdModalOpen || importPrompt !== null
            ? "needs-tall"
            : ""
        } ${isToolsMenuOpen || isModeDropdownOpen ? "has-dropdown" : ""}`}
        aria-label="Todo 待办卡片"
        onMouseMove={(e) => {
          if (effectiveTheme === "dark" && cardRef.current) {
            const rect = cardRef.current.getBoundingClientRect();
            cardRef.current.style.setProperty("--mouse-x", `${e.clientX - rect.left}px`);
            cardRef.current.style.setProperty("--mouse-y", `${e.clientY - rect.top}px`);
          }
        }}
      >
        <div className="card-sheen" />

        <div className={`card-views ${view === "settings" ? "in-settings" : ""}`}>
          {/* ==================== MAIN TODOS PANE ==================== */}
          <div className="card-view-pane todos-pane">
            <header className="card-header">
              <div className="date-nav">
                <button
                  type="button"
                  className="icon-btn"
                  title="前一天"
                  onClick={() => switchDay(shiftDateKey(currentDate, -1), "left")}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                </button>

                <button
                  type="button"
                  className="date-trigger"
                  title="展开迷你月历"
                  onClick={() => {
                    setIsCalendarOpen((prev) => {
                      const next = !prev;
                      if (next) {
                        setIsSearchOpen(false);
                        setIsPlanDrawerOpen(false);
                      }
                      return next;
                    });
                  }}
                >
                  <span className="date-main">{formatShortMD(currentDate)}</span>
                  <span className={`date-tag ${isToday ? "" : "past"}`}>{dateTagText}</span>
                </button>

                <button
                  type="button"
                  className="icon-btn"
                  title="后一天"
                  onClick={() => switchDay(shiftDateKey(currentDate, 1), "right")}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              </div>

              <div className={`header-actions ${!isToday ? "is-compact" : ""}`}>
                <button
                  type="button"
                  className={`back-today-btn ${!isToday ? "visible" : ""}`}
                  onClick={() => switchDay(todayKey)}
                >
                  回今天
                </button>

                <div className="header-inline-tools">
                  <button
                    type="button"
                    className={`icon-btn plan-nav-btn ${isPlanDrawerOpen ? "active" : ""}`}
                    title="周期与区间计划"
                    aria-label="周期与区间计划"
                    onClick={handleTogglePlanDrawer}
                  >
                    {PLAN_SVG}
                    {hasActivePlans && <span className="plan-count-dot" aria-hidden="true" />}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title={effectiveTheme === "dark" ? "切换白天模式" : "切换黑夜模式"}
                    onClick={handleToggleManualTheme}
                  >
                    {effectiveTheme === "dark" ? SUN_SVG : MOON_SVG}
                  </button>
                  <button
                    type="button"
                    className={`icon-btn ${isSearchOpen ? "active" : ""}`}
                    title="跨日关键词搜索"
                    onClick={handleToggleSearch}
                  >
                    {SEARCH_SVG}
                  </button>
                  <button
                    key={pinPopKey}
                    type="button"
                    className={`icon-btn pin-btn ${isPinned ? "active" : ""} ${
                      pinPopKey > 0 ? "pin-pop" : ""
                    }`}
                    title={isPinned ? "取消固定" : "图钉固定（防失焦收起）"}
                    onClick={handleTogglePin}
                  >
                    {PIN_SVG}
                  </button>
                </div>

                <div className="more-tools-wrap">
                  <button
                    type="button"
                    className={`icon-btn more-tri-btn ${isToolsMenuOpen ? "menu-open" : ""} ${
                      isPinned || isSearchOpen || isPlanDrawerOpen ? "has-active" : ""
                    }`}
                    title="展开工具菜单"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsToolsMenuOpen((o) => !o);
                    }}
                  >
                    <svg viewBox="0 0 16 16" fill="currentColor">
                      <path d="M3.6 5.6a.8.8 0 0 1 1.13 0L8 8.88l3.27-3.28a.8.8 0 1 1 1.13 1.13l-3.83 3.84a.8.8 0 0 1-1.14 0L3.6 6.73a.8.8 0 0 1 0-1.13z" />
                    </svg>
                    <span className="more-tri-dot" />
                  </button>

                  <div
                    className={`tools-dropdown ${isToolsMenuOpen ? "open" : ""}`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className={`tools-dd-item ${isPlanDrawerOpen ? "is-active" : ""}`}
                      onClick={() => {
                        handleTogglePlanDrawer();
                        setIsToolsMenuOpen(false);
                      }}
                    >
                      {PLAN_SVG}
                      <span>计划管理</span>
                      <span className="tools-dd-state">
                        {isPlanDrawerOpen
                          ? "已展开"
                          : hasActivePlans
                          ? `${activePlansInDrawer.length}`
                          : ""}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="tools-dd-item"
                      onClick={() => {
                        handleToggleManualTheme();
                        setIsToolsMenuOpen(false);
                      }}
                    >
                      <span className="tools-dd-icon">
                        {effectiveTheme === "dark" ? SUN_SVG : MOON_SVG}
                      </span>
                      <span>{effectiveTheme === "dark" ? "白天模式" : "黑夜模式"}</span>
                    </button>
                    <button
                      type="button"
                      className={`tools-dd-item ${isSearchOpen ? "is-active" : ""}`}
                      onClick={() => {
                        handleToggleSearch();
                        setIsToolsMenuOpen(false);
                      }}
                    >
                      {SEARCH_SVG}
                      <span>跨日搜索</span>
                      <span className="tools-dd-state">{isSearchOpen ? "已展开" : ""}</span>
                    </button>
                    <button
                      type="button"
                      className={`tools-dd-item ${isPinned ? "is-active" : ""}`}
                      onClick={() => {
                        handleTogglePin();
                        setIsToolsMenuOpen(false);
                      }}
                    >
                      {PIN_SVG}
                      <span>图钉固定</span>
                      <span className="tools-dd-state">{isPinned ? "已固定" : ""}</span>
                    </button>
                    <button
                      type="button"
                      className="tools-dd-item"
                      onClick={() => {
                        setIsToolsMenuOpen(false);
                        setView("settings");
                      }}
                    >
                      {GEAR_SVG}
                      <span>设置</span>
                    </button>
                  </div>
                </div>
              </div>
            </header>

            {/* Search Drawer */}
            <div className={`collapse-drawer ${isSearchOpen ? "open" : ""}`}>
              <div className="collapse-drawer-inner">
                <div className="search-panel">
                  <div className="search-input-box">
                    <span style={{ display: "inline-flex", width: 14, height: 14, color: "var(--text-muted)" }}>
                      {SEARCH_SVG}
                    </span>
                    <input
                      ref={searchInputRef}
                      type="text"
                      placeholder="搜索全部日期的待办与备注..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>
                  <div className="search-results">
                    {!searchQuery.trim() ? (
                      <div className="search-empty">输入关键词即可跨日检索，点击直接跳转</div>
                    ) : searchResults.length === 0 ? (
                      <div className="search-empty">没有找到包含「{searchQuery}」的记录</div>
                    ) : (
                      searchResults.map(({ dateKey, item }) => (
                        <div
                          key={`${dateKey}-${item.id}`}
                          className="search-result-item"
                          onClick={() => {
                            setIsSearchOpen(false);
                            switchDay(dateKey, undefined, item.id);
                          }}
                        >
                          <span className={`search-result-text ${item.done ? "done" : ""}`}>
                            {item.starred ? "★ " : ""}
                            {item.text}
                          </span>
                          <span className="search-result-date">{formatShortMD(dateKey)}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Plans Management Drawer */}
            <div className={`collapse-drawer ${isPlanDrawerOpen ? "open" : ""}`}>
              <div className="collapse-drawer-inner">
                <div className="plan-drawer-panel">
                  <div className="plan-drawer-head">
                    <span>周期与区间计划 ({activePlansInDrawer.length})</span>
                    <button
                      type="button"
                      className="plan-rule-cancel-link"
                      onClick={() => {
                        setIsPlanDrawerOpen(false);
                        setDrawerEditingPlanId(null);
                        setDrawerEditDraft(null);
                      }}
                    >
                      收起
                    </button>
                  </div>

                  {activePlansInDrawer.length === 0 && completedRangePlansInDrawer.length === 0 ? (
                    <div className="plan-drawer-empty">
                      暂无周期或区间计划，点击输入框左侧 + 添加
                    </div>
                  ) : (
                    <div className="plan-drawer-list">
                      {activePlansInDrawer.map((plan) => {
                        const isOverduePlan =
                          plan.kind === "range" &&
                          !plan.rangeDoneDate &&
                          Boolean(plan.endDate && todayKey > plan.endDate);
                        const isDueTodayPlan =
                          plan.kind === "range" &&
                          !plan.rangeDoneDate &&
                          Boolean(plan.endDate && todayKey === plan.endDate);
                        const isEditingThis = drawerEditingPlanId === plan.id;

                        return (
                          <div key={plan.id} className="plan-drawer-item">
                            <div className="plan-drawer-row">
                              <div className="plan-drawer-row-main">
                                <div className="plan-drawer-row-title">{plan.text}</div>
                                <div className="plan-drawer-row-meta">
                                  <span
                                    className={`meta-badge ${
                                      plan.kind === "repeat" ? "plan-repeat-tag" : "plan-range-tag"
                                    }`}
                                  >
                                    {plan.kind === "repeat" ? "↻" : "📅"}{" "}
                                    {formatPlanRuleLabel(plan)}
                                  </span>
                                  {isOverduePlan && (
                                    <span className="meta-badge plan-overdue-tag">已逾期</span>
                                  )}
                                  {isDueTodayPlan && (
                                    <span className="meta-badge plan-due-today-tag">今日截止</span>
                                  )}
                                </div>
                              </div>
                              <div className="plan-drawer-row-actions">
                                <button
                                  type="button"
                                  className="plan-drawer-btn"
                                  onClick={() => {
                                    if (isEditingThis) {
                                      setDrawerEditingPlanId(null);
                                      setDrawerEditDraft(null);
                                    } else {
                                      setDrawerEditingPlanId(plan.id);
                                      setDrawerEditDraft(createDraftFromPlan(plan, currentDate));
                                      setDrawerEditText(plan.text);
                                    }
                                  }}
                                >
                                  {isEditingThis ? "收起" : "编辑"}
                                </button>
                                <button
                                  type="button"
                                  className="plan-drawer-btn danger"
                                  onClick={() => handleDeletePlan(plan)}
                                >
                                  {plan.kind === "repeat" ? "停用" : "删除"}
                                </button>
                              </div>
                            </div>
                            {isEditingThis && drawerEditDraft && (
                              <div className="plan-drawer-edit-wrap">
                                <PlanRuleEditor
                                  mode={plan.kind}
                                  value={drawerEditDraft}
                                  onChange={setDrawerEditDraft}
                                  showHeader={false}
                                  textValue={drawerEditText}
                                  onTextChange={setDrawerEditText}
                                  onCancel={() => {
                                    setDrawerEditingPlanId(null);
                                    setDrawerEditDraft(null);
                                  }}
                                  onSave={() =>
                                    handleSavePlanRule(
                                      plan.id,
                                      drawerEditDraft,
                                      drawerEditText
                                    )
                                  }
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {completedRangePlansInDrawer.length > 0 && (
                        <div className="plan-drawer-completed">
                          <button
                            type="button"
                            className="plan-drawer-completed-toggle"
                            onClick={() => setIsCompletedPlansExpanded((v) => !v)}
                          >
                            <span>已完成区间 ({completedRangePlansInDrawer.length})</span>
                            <span>{isCompletedPlansExpanded ? "▾" : "▸"}</span>
                          </button>
                          {isCompletedPlansExpanded &&
                            completedRangePlansInDrawer.map((plan) => (
                              <div key={plan.id} className="plan-drawer-row is-done">
                                <div className="plan-drawer-row-main">
                                  <div className="plan-drawer-row-title">{plan.text}</div>
                                  <div className="plan-drawer-row-meta">
                                    <span className="meta-badge plan-range-tag">
                                      📅 {formatPlanRuleLabel(plan)}
                                    </span>
                                    <span className="meta-badge">
                                      ✓ {plan.rangeDoneDate ? formatShortMD(plan.rangeDoneDate) : ""}
                                    </span>
                                  </div>
                                </div>
                                <div className="plan-drawer-row-actions">
                                  <button
                                    type="button"
                                    className="plan-drawer-btn danger"
                                    onClick={() => handleDeletePlan(plan)}
                                  >
                                    删除
                                  </button>
                                </div>
                              </div>
                            ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Mini Calendar Drawer */}
            <div className={`collapse-drawer ${isCalendarOpen ? "open" : ""}`}>
              <div className="collapse-drawer-inner">
                <MiniCalendar
                  year={calYear}
                  month={calMonth}
                  selectedDate={currentDate}
                  todayKey={todayKey}
                  days={todos.days}
                  plans={allPlans}
                  onShiftMonth={(delta) => {
                    let m = calMonth + delta;
                    let y = calYear;
                    if (m < 0) {
                      m = 11;
                      y -= 1;
                    } else if (m > 11) {
                      m = 0;
                      y += 1;
                    }
                    setCalYear(y);
                    setCalMonth(m);
                  }}
                  onSelectDate={(dk) => {
                    setIsCalendarOpen(false);
                    switchDay(dk);
                  }}
                />
              </div>
            </div>

            {/* Persistent Load Error Banner */}
            {(loadStatus === "error" || todosLoadError || settingsLoadError) && (
              <div className="load-error-banner" role="alert">
                <div className="load-error-head">
                  <span className="load-error-dot" aria-hidden="true" />
                  <div className="load-error-text">
                    <div className="load-error-title">
                      {todosLoadError || loadStatus === "error"
                        ? "数据加载异常，已暂停自动保存以防覆盖原数据"
                        : "设置加载异常，已暂停自动保存以防覆盖原文件"}
                    </div>
                    <div className="load-error-detail">
                      {[todosLoadError, settingsLoadError]
                        .filter(Boolean)
                        .join("；")}
                    </div>
                  </div>
                </div>
                <div className="load-error-actions">
                  <button
                    type="button"
                    className="load-error-retry-btn"
                    disabled={isRetryingLoad}
                    onClick={() => void handleRetryLoadSnapshot()}
                  >
                    {isRetryingLoad ? "重试中..." : "重试加载"}
                  </button>
                </div>
              </div>
            )}

            {/* Gentle Cross-Day Rollover Banner */}
            {!todosLoadError && loadStatus === "ready" && rolloverSource && (
              <div className="rollover-banner">
                <div className="rollover-top">
                  <div className="rollover-title">
                    <span className="rollover-dot" />
                    <span>
                      上次（<strong>{formatShortMD(rolloverSource.dateKey)}</strong>）有{" "}
                      <strong>{rolloverSource.items.length}</strong> 条未完成，移至今日？
                    </span>
                  </div>
                </div>
                <div className="rollover-actions">
                  <button
                    type="button"
                    className="mini-pill-btn primary"
                    onClick={() =>
                      handleMoveRollover(rolloverSource.items.map((i) => i.id))
                    }
                  >
                    一键全迁
                  </button>
                  <button
                    type="button"
                    className="mini-pill-btn"
                    onClick={() => setIsRolloverPickerOpen((v) => !v)}
                  >
                    挑选迁入
                  </button>
                  <button
                    type="button"
                    className="mini-pill-btn"
                    onClick={handleDismissRollover}
                  >
                    暂不
                  </button>
                </div>

                {isRolloverPickerOpen && (
                  <div className="rollover-picker">
                    {rolloverSource.items.map((it) => (
                      <label key={it.id} className="rollover-pick-row">
                        <input
                          type="checkbox"
                          checked={rolloverSelected.has(it.id)}
                          onChange={(e) => {
                            setRolloverSelected((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(it.id);
                              else next.delete(it.id);
                              return next;
                            });
                          }}
                        />
                        <span>{it.text}</span>
                      </label>
                    ))}
                    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
                      <button
                        type="button"
                        className="mini-pill-btn primary"
                        onClick={() =>
                          handleMoveRollover(Array.from(rolloverSelected))
                        }
                      >
                        确认迁入所选
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Quick-Add Bar (Scheme A: Multi-mode trigger + rule drawer) */}
            <div className="add-bar-wrap">
              <div
                className={`add-bar ${
                  addMode === "repeat"
                    ? "mode-repeat"
                    : addMode === "range"
                    ? "mode-range"
                    : ""
                }`}
              >
                <button
                  type="button"
                  className={`mode-trigger ${
                    addMode === "repeat"
                      ? "mode-repeat"
                      : addMode === "range"
                      ? "mode-range"
                      : ""
                  } ${isModeDropdownOpen ? "open" : ""}`}
                  title="切换添加类型"
                  aria-haspopup="menu"
                  aria-expanded={isModeDropdownOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsModeDropdownOpen((v) => !v);
                  }}
                >
                  <span className="mode-trigger-ico">
                    {addMode === "repeat"
                      ? REPEAT_SVG
                      : addMode === "range"
                      ? RANGE_SVG
                      : PLUS_SVG}
                  </span>
                  {addMode === "repeat" && <span>重复</span>}
                  {addMode === "range" && <span>区间</span>}
                  <svg className="mode-trigger-caret" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                    <path d="M2.6 4.4a.6.6 0 0 1 .85 0L6 6.95l2.55-2.55a.6.6 0 1 1 .85.85l-2.98 2.98a.6.6 0 0 1-.84 0L2.6 5.25a.6.6 0 0 1 0-.85z" />
                  </svg>
                </button>

                <input
                  ref={addInputRef}
                  type="text"
                  className="add-input"
                  placeholder={
                    addMode === "repeat"
                      ? "输入周期任务，回车添加..."
                      : addMode === "range"
                      ? "输入区间目标，回车添加..."
                      : isToday
                      ? "记一条今日待办，回车即记..."
                      : `补记一条到 ${formatShortMD(currentDate)}...`
                  }
                  value={addInputText}
                  onChange={(e) => setAddInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      e.preventDefault();
                      handleAddTodo();
                    }
                  }}
                />
                <button
                  type="button"
                  className={`add-submit-btn ${addInputText.trim() ? "ready" : ""}`}
                  onClick={handleAddTodo}
                >
                  添加
                </button>
              </div>

              <div
                className={`mode-dropdown ${isModeDropdownOpen ? "open" : ""}`}
                role="menu"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  role="menuitem"
                  className={`mode-dd-option ${addMode === "single" ? "active" : ""}`}
                  onClick={() => selectAddMode("single")}
                >
                  <span className="mode-dd-ico single">{PLUS_SVG}</span>
                  <span className="mode-dd-text">
                    <span className="mode-dd-title">单日</span>
                    <span className="mode-dd-desc">在当前选择日期添加</span>
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={`mode-dd-option ${addMode === "repeat" ? "active" : ""}`}
                  onClick={() => selectAddMode("repeat")}
                >
                  <span className="mode-dd-ico repeat">{REPEAT_SVG}</span>
                  <span className="mode-dd-text">
                    <span className="mode-dd-title">周期重复</span>
                    <span className="mode-dd-desc">选择每周几/每月几号添加</span>
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={`mode-dd-option ${addMode === "range" ? "active" : ""}`}
                  onClick={() => selectAddMode("range")}
                >
                  <span className="mode-dd-ico range">{RANGE_SVG}</span>
                  <span className="mode-dd-text">
                    <span className="mode-dd-title">日期区间</span>
                    <span className="mode-dd-desc">选择区间范围内添加</span>
                  </span>
                </button>
              </div>

              <div className={`plan-config-drawer ${addMode !== "single" ? "open" : ""}`}>
                <div className="plan-config-drawer-inner">
                  {addMode !== "single" && (
                    <div className="plan-config-drawer-pad">
                      <PlanRuleEditor
                        mode={addMode}
                        value={newPlanDraft}
                        onChange={setNewPlanDraft}
                        onCancel={() => setAddMode("single")}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="card-body">
              <div
                key={slideAnim ? `${currentDate}-${slideAnim.key}` : currentDate}
                className={`day-viewport ${
                  slideAnim
                    ? slideAnim.dir === "right"
                      ? "slide-from-right"
                      : "slide-from-left"
                    : ""
                }`}
              >
                {/* Ephemeral Playful All-Done Celebration Banner */}
                <div className={`celebration-drawer ${quote ? "open" : ""}`}>
                  <div className="celebration-drawer-inner">
                    {quote && (
                      <div
                        className="all-done-banner"
                        onMouseEnter={() => {
                          if (celebrationTimerRef.current !== null) {
                            window.clearTimeout(celebrationTimerRef.current);
                            celebrationTimerRef.current = null;
                            const elapsed = Date.now() - celebrationStartedAtRef.current;
                            celebrationRemainingRef.current = Math.max(
                              600,
                              celebrationRemainingRef.current - elapsed
                            );
                          }
                        }}
                        onMouseLeave={() => {
                          if (celebrationQuoteIdx !== null) {
                            celebrationStartedAtRef.current = Date.now();
                            celebrationTimerRef.current = window.setTimeout(() => {
                              setCelebrationQuoteIdx(null);
                            }, celebrationRemainingRef.current);
                          }
                        }}
                      >
                        <span className="celebration-emoji">{quote.emoji}</span>
                        <div className="celebration-content">
                          <div className="celebration-title">{quote.title}</div>
                          <div className="celebration-sub">{quote.sub}</div>
                        </div>
                        <button
                          type="button"
                          className="celebration-close"
                          title="关闭"
                          onClick={hideCelebration}
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                            <line x1="6" y1="6" x2="18" y2="18" />
                            <line x1="18" y1="6" x2="6" y2="18" />
                          </svg>
                        </button>
                        <span className="celebration-sparkle s1">{quote.sparkles[0]}</span>
                        <span className="celebration-sparkle s2">{quote.sparkles[1]}</span>
                        <span className="celebration-sparkle s3">{quote.sparkles[2]}</span>
                        <span className="celebration-timer-bar" />
                      </div>
                    )}
                  </div>
                </div>

                {activeRows.length === 0 && doneRows.length === 0 && (
                  <div className="empty-day">
                    {todosLoadError || loadStatus === "error"
                      ? "数据未正常加载，暂不显示待办列表，请先重试或从备份恢复"
                      : isToday
                      ? "今天还没有待办事项 ✨"
                      : "这一天没有留下待办记录"}
                  </div>
                )}

                {activeRows.length > 0 && (
                  <div className="todo-list">
                    {(() => {
                      let seq = 0;
                      const toTodoItem = (entry: VisiblePlanEntry): TodoItem => ({
                        id: `plan:${entry.plan.id}`,
                        text: entry.plan.text,
                        done: entry.done,
                        doneAt: entry.doneAt,
                        starred: entry.plan.starred,
                        note: entry.plan.note,
                        createdOrder: entry.plan.createdOrder,
                      });
                      return activeRows.map((row) => {
                        const rowItem = row.source === "todo" ? row.item : toTodoItem(row.entry);
                        const isMoved = row.source === "todo" && Boolean(row.item.movedToDate);
                        const indexNumber = isMoved ? undefined : ++seq;
                        const planEntry = row.source === "plan" ? row.entry : undefined;
                        return (
                          <TodoRow
                            key={row.key}
                            item={rowItem}
                            indexNumber={indexNumber}
                            isToday={isToday}
                            currentDate={currentDate}
                            planEntry={planEntry}
                            isPlanRuleOpen={
                              planEntry ? editingPlanRuleId === planEntry.plan.id : false
                            }
                            isDeleteConfirmOpen={
                              planEntry ? deleteConfirmPlanId === planEntry.plan.id : false
                            }
                            isStriking={strikingIds.has(rowItem.id)}
                            isUnchecking={uncheckingIds.has(rowItem.id)}
                            isEntering={enteringIds.has(rowItem.id)}
                            isLeaving={leavingIds.has(rowItem.id)}
                            isHighlighted={highlightedId === rowItem.id}
                            isNoteOpen={expandedNotes.has(rowItem.id)}
                            isEditing={editingId === rowItem.id}
                            isStarPop={starPopId === rowItem.id}
                            isDragging={
                              row.source === "todo" && dragState?.sourceId === rowItem.id
                            }
                            dragOverEdge={
                              row.source === "todo" && dragState?.targetId === rowItem.id
                                ? dragState.edge
                                : null
                            }
                            onToggleDone={handleToggleDone}
                            onStartEdit={(id) => setEditingId(id)}
                            onCommitEdit={handleCommitEdit}
                            onCancelEdit={() => setEditingId(null)}
                            onToggleStar={handleToggleStar}
                            onToggleNote={handleToggleNote}
                            onChangeNote={handleChangeNote}
                            onCopyToToday={handleCopyToToday}
                            onDelete={handleDelete}
                            onDragPointerDown={handleDragPointerDown}
                            onTogglePlanRule={(planId) =>
                              setEditingPlanRuleId((cur) => (cur === planId ? null : planId))
                            }
                            onSavePlanRule={(planId, draft) => handleSavePlanRule(planId, draft)}
                            onToggleDeleteConfirm={(planId) => setDeleteConfirmPlanId(planId)}
                            onSkipRepeatPlan={handleSkipRepeatPlan}
                            onDeletePlan={handleDeletePlan}
                            registerRef={registerItemRef}
                          />
                        );
                      });
                    })()}
                  </div>
                )}

                {doneRows.length > 0 && (
                  <section
                    className={`completed-section ${isCompletedExpanded ? "is-expanded" : ""}`}
                  >
                    <button
                      type="button"
                      className="completed-toggle"
                      onClick={() => setIsCompletedExpanded((v) => !v)}
                    >
                      <svg
                        className="completed-chevron"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="9 18 15 12 9 6" />
                      </svg>
                      <span>已完成 ({doneRows.length})</span>
                      <span className="completed-line" />
                    </button>

                    <div className="completed-collapse">
                      <div className="completed-collapse-inner">
                        <div className="todo-list">
                          {doneRows.map((row) => {
                            const rowItem: TodoItem =
                              row.source === "todo"
                                ? row.item
                                : {
                                    id: `plan:${row.entry.plan.id}`,
                                    text: row.entry.plan.text,
                                    done: row.entry.done,
                                    doneAt: row.entry.doneAt,
                                    starred: row.entry.plan.starred,
                                    note: row.entry.plan.note,
                                    createdOrder: row.entry.plan.createdOrder,
                                  };
                            const planEntry = row.source === "plan" ? row.entry : undefined;
                            return (
                              <TodoRow
                                key={row.key}
                                item={rowItem}
                                isToday={isToday}
                                currentDate={currentDate}
                                planEntry={planEntry}
                                isPlanRuleOpen={
                                  planEntry ? editingPlanRuleId === planEntry.plan.id : false
                                }
                                isDeleteConfirmOpen={
                                  planEntry ? deleteConfirmPlanId === planEntry.plan.id : false
                                }
                                isStriking={strikingIds.has(rowItem.id)}
                                isUnchecking={uncheckingIds.has(rowItem.id)}
                                isEntering={enteringIds.has(rowItem.id)}
                                isLeaving={leavingIds.has(rowItem.id)}
                                isHighlighted={highlightedId === rowItem.id}
                                isNoteOpen={expandedNotes.has(rowItem.id)}
                                isEditing={editingId === rowItem.id}
                                isStarPop={false}
                                isDragging={false}
                                dragOverEdge={null}
                                onToggleDone={handleToggleDone}
                                onStartEdit={(id) => setEditingId(id)}
                                onCommitEdit={handleCommitEdit}
                                onCancelEdit={() => setEditingId(null)}
                                onToggleStar={handleToggleStar}
                                onToggleNote={handleToggleNote}
                                onChangeNote={handleChangeNote}
                                onCopyToToday={handleCopyToToday}
                                onDelete={handleDelete}
                                onDragPointerDown={handleDragPointerDown}
                                onTogglePlanRule={(planId) =>
                                  setEditingPlanRuleId((cur) => (cur === planId ? null : planId))
                                }
                                onSavePlanRule={(planId, draft) => handleSavePlanRule(planId, draft)}
                                onToggleDeleteConfirm={(planId) => setDeleteConfirmPlanId(planId)}
                                onSkipRepeatPlan={handleSkipRepeatPlan}
                                onDeletePlan={handleDeletePlan}
                                registerRef={registerItemRef}
                              />
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </section>
                )}
              </div>
            </div>

            <footer className="card-footer">
              <div className="progress-wrap">
                <div className="progress-track">
                  <div
                    className={`progress-fill ${dayStats.allDone ? "complete" : ""}`}
                    style={{ width: `${dayStats.progressPct}%` }}
                  />
                </div>
                <span className="progress-text">
                  {dayStats.countedDone} / {dayStats.totalCount} 已办
                </span>
                {dayStats.activeRangeCount > 0 && (
                  <span className="range-hint-pill">
                    +{dayStats.activeRangeCount} 区间进行中
                  </span>
                )}
              </div>
              <div className="footer-actions">
                <button
                  type="button"
                  className="footer-link-btn"
                  onClick={handleExportMarkdown}
                >
                  导出 MD
                </button>
                <button
                  type="button"
                  className="footer-link-btn"
                  onClick={() => setView("settings")}
                >
                  {GEAR_SVG}
                  <span>设置</span>
                </button>
              </div>
            </footer>
          </div>

          {/* ==================== IN-CARD SETTINGS PANE ==================== */}
          <SettingsPane
            settings={settings}
            dataDir={dataDir}
            isPortable={isPortable}
            appVersion={appVersion}
            updateStatus={updateStatus}
            updateInfo={updateInfo}
            updateProgress={updateProgress}
            updateError={updateError}
            onBack={() => setView("todos")}
            onChangeTheme={(mode) =>
              persistSettings((prev) => ({ ...prev, themeMode: mode }))
            }
            onChangeSpeed={(speed) =>
              persistSettings(
                (prev) => ({ ...prev, motionSpeed: speed }),
                `动画速度已设为 ${speed === 1 ? "1x" : `${speed}x`}`
              )
            }
            onToggleAutostart={() => {
              const nextVal = !latestSettingsRef.current.autoStart;
              void persistSettings(
                (prev) => ({ ...prev, autoStart: nextVal }),
                nextVal ? "已开启开机自启动" : "已关闭开机自启动"
              );
            }}
            onToggleGuides={() => {
              const anyActive =
                !latestSettingsRef.current.seenStartGuide ||
                !latestSettingsRef.current.seenCloseGuide;
              void persistSettings(
                (prev) => ({
                  ...prev,
                  seenStartGuide: anyActive,
                  seenCloseGuide: anyActive,
                }),
                anyActive ? "已关闭新手引导气泡" : "已重新开启新手引导气泡"
              );
            }}
            onToggleAutoCheckUpdate={handleToggleAutoCheckUpdate}
            onCheckUpdate={() => void runUpdateCheck(true)}
            onDownloadUpdate={handleDownloadUpdate}
            onInstallAndRestart={handleInstallAndRestart}
            onOpenReleasePage={handleOpenReleasePage}
            onResetOrb={() => {
              void resetOrbPosition()
                .then(() => showToast("已重置悬浮球至右侧默认位置"))
                .catch((err) =>
                  showToast(`重置悬浮球位置失败：${String(err)}`, { variant: "error" })
                );
            }}
            onPickDataDir={handlePickDataDir}
            onResetDataDir={handleResetDataDir}
            onExportJson={handleExportJson}
            onImportJson={handleStartImportJson}
            onExportMarkdown={handleExportMarkdown}
            onImportMarkdown={handleStartImportMarkdown}
          />
        </div>

        {/* Markdown Export Modal (3-mode: day / all / range) */}
        <div
          className={`card-modal-backdrop ${mdModalOpen ? "open" : ""}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setMdModalOpen(false);
          }}
        >
          <div className="card-modal-box md-modal-card">
            <div className="modal-head">
              <span>
                {mdScope === "day"
                  ? `Markdown 复盘 · ${currentDate}`
                  : mdScope === "all"
                  ? "Markdown 复盘 · 全部记录"
                  : "Markdown 复盘 · 日期区间"}
              </span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setMdModalOpen(false)}
              >
                ×
              </button>
            </div>

            <div className="md-scope-tabs" role="tablist" aria-label="导出范围">
              {(
                [
                  { id: "day", label: "当天" },
                  { id: "all", label: "全部" },
                  { id: "range", label: "日期区间" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={mdScope === opt.id}
                  className={`md-scope-tab ${mdScope === opt.id ? "active" : ""}`}
                  onClick={() => setMdScope(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {mdScope === "range" && (
              <div className="md-range-row">
                <input
                  type="date"
                  value={mdRangeStart}
                  onChange={(e) => setMdRangeStart(e.target.value)}
                  aria-label="开始日期"
                />
                <span className="md-range-sep">~</span>
                <input
                  type="date"
                  value={mdRangeEnd}
                  onChange={(e) => setMdRangeEnd(e.target.value)}
                  aria-label="结束日期"
                />
              </div>
            )}

            {mdExport?.error ? (
              <div className="md-range-error" role="alert">
                {mdExport.error}
              </div>
            ) : (
              mdExport && (
                <div className="md-stats-line">
                  <span>
                    共 {mdExport.stats.days} 天 · {mdExport.stats.items} 条待办
                    {mdExport.stats.plans > 0
                      ? ` · ${mdExport.stats.plans} 条计划`
                      : ""}
                  </span>
                  <span className="md-filename-hint" title={mdExport.fileName}>
                    {mdExport.fileName}
                  </span>
                </div>
              )
            )}

            <pre className="modal-pre md-modal-pre">
              {mdExport?.error ? "" : mdExport?.markdown || ""}
            </pre>

            <div className="modal-foot">
              <button
                type="button"
                className="settings-action-btn"
                disabled={Boolean(mdExport?.error) || !mdExport?.markdown}
                onClick={async () => {
                  if (!mdExport?.markdown || mdExport.error) return;
                  try {
                    await navigator.clipboard.writeText(mdExport.markdown);
                    showToast("已复制到剪贴板");
                  } catch (err) {
                    showToast(`复制失败：${String(err)}`, { variant: "error" });
                  }
                }}
              >
                复制全文
              </button>
              <button
                type="button"
                className="settings-action-btn primary"
                disabled={Boolean(mdExport?.error) || !mdExport?.markdown}
                onClick={handleSaveMarkdownFile}
              >
                保存 .md 文件
              </button>
            </div>
          </div>
        </div>

        {/* Unified Import 2-Choice Confirmation Modal (JSON & Markdown) */}
        <div
          className={`card-modal-backdrop ${importPrompt ? "open" : ""}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setImportPrompt(null);
          }}
        >
          <div className="card-modal-box">
            <div className="modal-head">
              <span>
                {importPrompt?.source === "md"
                  ? "选择 Markdown 导入方式"
                  : "选择 JSON 导入方式"}
              </span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setImportPrompt(null)}
              >
                ×
              </button>
            </div>
            {importPrompt && (
              <>
                <p className="modal-desc">
                  已解析{importPrompt.source === "md" ? " Markdown 文件" : "备份文件"}
                  （包含 <strong>{importPrompt.preview.totalDays}</strong>{" "}
                  天、共 <strong>{importPrompt.preview.totalItems}</strong>{" "}
                  条记录
                  {(importPrompt.preview.totalPlans ?? 0) > 0 && (
                    <>
                      ，含 <strong>{importPrompt.preview.totalPlans}</strong> 条计划规则
                    </>
                  )}
                  ）。请选择如何处理现有待办数据：
                </p>
                {importPrompt.warnings && importPrompt.warnings.length > 0 && (
                  <div className="import-warning-list">
                    {importPrompt.warnings.map((w, idx) => (
                      <div key={idx} className="import-warning-item">
                        {w}
                      </div>
                    ))}
                  </div>
                )}
                <div className="modal-choice-list">
                  <button
                    type="button"
                    className="modal-choice-btn"
                    disabled={Boolean(todosLoadError)}
                    onClick={() => handleConfirmImport("merge")}
                  >
                    <div className="modal-choice-title">
                      {importPrompt.source === "md"
                        ? "按日期合并去重（推荐）"
                        : "按日期与条目去重合并（推荐）"}
                    </div>
                    <div className="modal-choice-sub">
                      {todosLoadError
                        ? "当前数据加载异常，已暂停合并导入以防覆盖原文件"
                        : importPrompt.source === "md"
                        ? "保留现有记录，按同日标题去重并补充缺失备注"
                        : "保留现有记录，仅补充备份中不存在的日期或条目"}
                    </div>
                  </button>
                  <button
                    type="button"
                    className="modal-choice-btn"
                    onClick={() => handleConfirmImport("overwrite")}
                  >
                    <div className="modal-choice-title">
                      {importPrompt.source === "md"
                        ? "覆盖恢复（自动备份原数据）"
                        : "整体覆盖恢复"}
                    </div>
                    <div className="modal-choice-sub">
                      {importPrompt.source === "md"
                        ? "自动备份当前数据后，用导入内容替换全部本地记录"
                        : "用备份文件中的全部记录替换当前本地数据"}
                    </div>
                  </button>
                </div>
                <div className="modal-foot">
                  <button
                    type="button"
                    className="settings-action-btn"
                    onClick={() => setImportPrompt(null)}
                  >
                    取消
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* In-Card Footer Slot Update Bar (Scheme B, lower priority than active Toast) */}
        {(() => {
          const isBarStage =
            updateStatus === "available" ||
            updateStatus === "downloading" ||
            updateStatus === "verifying" ||
            updateStatus === "extracting" ||
            updateStatus === "backing_up" ||
            updateStatus === "ready" ||
            (updateStatus === "error" && Boolean(updateError));
          const showUpdateBar =
            !toast && view !== "settings" && !updateBarDismissed && isBarStage;
          const readOnlyPortable = Boolean(
            updateInfo?.isPortable && !updateInfo?.portableWritable
          );
          const pct = Math.max(
            0,
            Math.min(100, Math.round(updateProgress?.percent ?? 0))
          );
          const latestVer = updateInfo?.latestVersion || "";
          const isTransferring =
            updateStatus === "downloading" ||
            updateStatus === "verifying" ||
            updateStatus === "extracting" ||
            updateStatus === "backing_up";
          const useReleaseOnError =
            readOnlyPortable ||
            Boolean(
              updateInfo?.releaseUrl &&
                /校验|签名|只读|权限/.test(updateError || "")
            );

          let barVariantClass = "is-info";
          let barLabel = "";
          if (updateStatus === "available") {
            barVariantClass = "is-info";
            barLabel = `发现新版本 v${latestVer}`;
          } else if (updateStatus === "downloading") {
            barVariantClass = "is-info";
            barLabel = `下载中 ${pct}%`;
          } else if (updateStatus === "verifying") {
            barVariantClass = "is-info";
            barLabel = "校验签名…";
          } else if (updateStatus === "extracting") {
            barVariantClass = "is-info";
            barLabel = "解压中…";
          } else if (updateStatus === "backing_up") {
            barVariantClass = "is-info";
            barLabel = "备份数据…";
          } else if (updateStatus === "ready") {
            barVariantClass = "is-ready";
            barLabel = latestVer ? `v${latestVer} 已就绪` : "更新已就绪";
          } else if (updateStatus === "error") {
            barVariantClass = "is-error";
            barLabel = updateError || "更新失败，请重试";
          }

          return (
            <div
              className={`card-update-bar ${barVariantClass} ${showUpdateBar ? "show" : ""}`}
              role={updateStatus === "error" ? "alert" : "status"}
            >
              <span className="card-toast-dot" aria-hidden="true" />
              <span className="card-update-text" title={barLabel}>
                {barLabel}
              </span>

              {isTransferring && (
                <div className="card-update-track" aria-hidden="true">
                  <div
                    className={`card-update-fill ${
                      updateStatus === "downloading" ? "" : "is-indeterminate"
                    }`}
                    style={
                      updateStatus === "downloading"
                        ? { width: `${pct}%` }
                        : undefined
                    }
                  />
                </div>
              )}

              {updateStatus === "available" && (
                <div className="card-update-actions">
                  {readOnlyPortable ? (
                    <button
                      type="button"
                      className="update-action-btn primary"
                      onClick={handleOpenReleasePage}
                    >
                      下载页
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="update-action-btn primary"
                      onClick={handleDownloadUpdate}
                    >
                      更新
                    </button>
                  )}
                  <button
                    type="button"
                    className="update-action-btn ghost"
                    onClick={handleIgnoreUpdateVersion}
                  >
                    忽略
                  </button>
                </div>
              )}

              {updateStatus === "ready" && (
                <div className="card-update-actions">
                  <button
                    type="button"
                    className="update-action-btn ready"
                    onClick={handleInstallAndRestart}
                  >
                    立即重启
                  </button>
                </div>
              )}

              {updateStatus === "error" && (
                <div className="card-update-actions">
                  {useReleaseOnError && updateInfo?.releaseUrl ? (
                    <button
                      type="button"
                      className="update-action-btn error"
                      onClick={handleOpenReleasePage}
                    >
                      下载页
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="update-action-btn error"
                      onClick={() => {
                        if (updateInfo?.hasUpdate) handleDownloadUpdate();
                        else void runUpdateCheck(true);
                      }}
                    >
                      重试
                    </button>
                  )}
                  <button
                    type="button"
                    className="update-dismiss-btn"
                    title="关闭提示"
                    aria-label="关闭提示"
                    onClick={() => setUpdateBarDismissed(true)}
                  >
                    ×
                  </button>
                </div>
              )}
            </div>
          );
        })()}

        {/* In-Card Footer Slot Toast (Scheme B) */}
        {(() => {
          const activeVariant = toast?.variant ?? lastToastRef.current?.variant ?? "default";
          const activeMsg = toast?.msg ?? lastToastRef.current?.msg ?? "";
          const activeAction = toast?.actionLabel ?? lastToastRef.current?.actionLabel;
          return (
            <div
              className={`card-toast ${toast ? "show" : ""} ${
                activeVariant === "error"
                  ? "is-error"
                  : activeVariant === "undo"
                  ? "is-undo"
                  : "is-default"
              }`}
              role={activeVariant === "error" ? "alert" : "status"}
            >
              <span className="card-toast-dot" aria-hidden="true" />
              <span className="card-toast-text">{activeMsg}</span>
              {activeAction && (
                <button
                  type="button"
                  className="toast-action-btn"
                  disabled={!toast?.onAction}
                  onClick={() => {
                    const action = toast?.onAction;
                    dismissToast();
                    action?.();
                  }}
                >
                  {activeAction}
                </button>
              )}
              {toast && (
                <span
                  key={toast.seq}
                  className="card-toast-progress"
                  style={{ animationDuration: `${toast.durationMs}ms` }}
                  aria-hidden="true"
                />
              )}
            </div>
          );
        })()}
      </section>
    </div>
  );
};
