import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  finishOrbDrag,
  getOrbPosition,
  getSnapshot,
  moveOrbLive,
  setOrbGuideExpanded,
  toggleCardFromOrb,
  updateSettings,
} from "../../lib/tauriApi";
import { formatDateKey, resolveEffectiveTheme, speedToScale } from "../../lib/dateUtils";
import { computeDayStats } from "../../lib/planUtils";
import type { AppSnapshot, OrbPosition, SettingsData, TodosData } from "../../types/todo";

// Font 4: Soft Rounded Geometric (SF Rounded inspired) — 100% offline crisp vector paths
const GEO_FONT = {
  strokeWidth: 1.95,
  tracking: 0.7,
  glyphs: {
    "0": "M5 2.2 C7.3 2.2 8.4 3.9 8.4 7 C8.4 10.1 7.3 11.8 5 11.8 C2.7 11.8 1.6 10.1 1.6 7 C1.6 3.9 2.7 2.2 5 2.2 Z",
    "1": "M3.2 4.2 L5.5 2.3 L5.5 11.7",
    "2": "M2.1 4.7 C2.2 3.0 3.5 2.2 5.2 2.2 C7.0 2.2 8.2 3.2 8.2 4.8 C8.2 6.4 6.9 7.5 2.1 11.6 L8.5 11.6",
    "3": "M2.3 3.7 C3.0 2.6 4.2 2.2 5.4 2.2 C7.1 2.2 8.1 3.2 8.1 4.6 C8.1 5.9 7.1 6.7 5.2 6.8 C7.3 6.9 8.4 7.9 8.4 9.3 C8.4 10.9 7.1 11.8 5.2 11.8 C3.7 11.8 2.6 11.2 2.0 10.2",
    "4": "M6.9 11.7 L6.9 2.3 L1.8 8.9 L8.7 8.9",
    "5": "M8.0 2.3 L2.8 2.3 L2.4 6.5 C3.2 5.9 4.2 5.6 5.3 5.6 C7.2 5.6 8.4 6.8 8.4 8.6 C8.4 10.6 7.0 11.8 5.0 11.8 C3.5 11.8 2.4 11.1 1.9 10.1",
    "6": "M7.7 3.5 C7.1 2.6 6.2 2.2 5.1 2.2 C2.9 2.2 1.8 4.2 1.8 7.3 C1.8 10.2 3.1 11.8 5.2 11.8 C7.1 11.8 8.4 10.5 8.4 8.7 C8.4 7.0 7.1 5.8 5.3 5.8 C3.6 5.8 2.4 6.7 1.9 8.1",
    "7": "M2.0 2.3 L8.4 2.3 L4.4 11.7",
    "8": "M5.0 6.7 C3.3 6.7 2.2 5.8 2.2 4.4 C2.2 3.0 3.4 2.2 5.0 2.2 C6.6 2.2 7.8 3.0 7.8 4.4 C7.8 5.8 6.7 6.7 5.0 6.7 C3.0 6.7 1.8 7.7 1.8 9.3 C1.8 10.9 3.1 11.8 5.0 11.8 C6.9 11.8 8.2 10.9 8.2 9.3 C8.2 7.7 7.0 6.7 5.0 6.7",
    "9": "M2.3 10.5 C2.9 11.4 3.8 11.8 4.9 11.8 C7.1 11.8 8.2 9.8 8.2 6.7 C8.2 3.8 6.9 2.2 4.8 2.2 C2.9 2.2 1.6 3.5 1.6 5.3 C1.6 7.0 2.9 8.2 4.7 8.2 C6.4 8.2 7.6 7.3 8.1 5.9",
    "+": "M5.0 4.0 L5.0 10.0 M2.0 7.0 L8.0 7.0",
  } as Record<string, string>,
};

const SparkleIcon: React.FC = () => (
  <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M8 0.5C8.5 5 11 7.5 15.5 8C11 8.5 8.5 11 8 15.5C7.5 11 5 8.5 0.5 8C5 7.5 7.5 5 8 0.5Z" />
  </svg>
);

const BubbleDigits: React.FC<{ text: string }> = ({ text }) => {
  const chars = text.split("");
  const charW = 10;
  const gap = GEO_FONT.tracking;
  const totalW = chars.length * charW + Math.max(0, chars.length - 1) * gap;
  const targetH = chars.length >= 3 ? 9.6 : chars.length === 2 ? 11.4 : 12.6;
  const s = targetH / 14;

  return (
    <g
      stroke="currentColor"
      strokeWidth={GEO_FONT.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
      transform={`scale(${s.toFixed(4)}) translate(${(-totalW / 2).toFixed(2)}, -7)`}
    >
      {chars.map((ch, idx) => {
        const d = GEO_FONT.glyphs[ch];
        if (!d) return null;
        return <path key={`${ch}-${idx}`} d={d} transform={`translate(${idx * (charW + gap)}, 0)`} />;
      })}
    </g>
  );
};

export const OrbApp: React.FC = () => {
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [todosLoadError, setTodosLoadError] = useState<string | null>(null);
  const [settingsLoadError, setSettingsLoadError] = useState<string | null>(null);
  const [todos, setTodos] = useState<TodosData>({
    version: 1,
    dismissedRolloverFor: {},
    days: {},
  });
  const [settings, setSettings] = useState<SettingsData>({
    themeMode: "light",
    motionSpeed: 0.55,
    autoStart: false,
    customDataDir: null,
    orbPosition: null,
    seenStartGuide: true,
    seenCloseGuide: true,
  });
  const [orbPos, setOrbPos] = useState<OrbPosition>({ x: 1100, y: 480, edge: "right" });
  const [todayKey, setTodayKey] = useState<string>(() => formatDateKey(new Date()));
  const [isCardOpen, setIsCardOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isPeek, setIsPeek] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [badgeBumpKey, setBadgeBumpKey] = useState(0);
  const [rippleId, setRippleId] = useState(0);
  const [showRipple, setShowRipple] = useState(false);
  const [eyeOffset, setEyeOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [guideCanvasExpanded, setGuideCanvasExpanded] = useState(false);

  const settingsRef = useRef<SettingsData>(settings);
  settingsRef.current = settings;
  const lastSavedSettingsRef = useRef<SettingsData>(settings);
  const initLoadedRef = useRef(false);
  const settingsLoadErrorRef = useRef<string | null>(null);
  settingsLoadErrorRef.current = settingsLoadError;
  const saveSettingsSeqRef = useRef(0);

  const prevPendingRef = useRef<number | null>(null);
  const peekTimerRef = useRef<number | null>(null);
  const shrinkGuideTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startScreenX: number;
    startScreenY: number;
    startWinX: number;
    startWinY: number;
    lastX: number;
    lastY: number;
    rafId: number | null;
  }>({
    active: false,
    moved: false,
    startScreenX: 0,
    startScreenY: 0,
    startWinX: 0,
    startWinY: 0,
    lastX: 0,
    lastY: 0,
    rafId: null,
  });

  // Apply theme & motion scale to body/root
  useEffect(() => {
    const applyTheme = () => {
      const eff = resolveEffectiveTheme(settings.themeMode);
      document.body.classList.remove("theme-light", "theme-dark");
      document.body.classList.add(eff === "dark" ? "theme-dark" : "theme-light");
    };
    applyTheme();
    document.documentElement.style.setProperty(
      "--motion-scale",
      String(speedToScale(settings.motionSpeed))
    );

    if (settings.themeMode === "system" && window.matchMedia) {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      mq.addEventListener("change", applyTheme);
      return () => mq.removeEventListener("change", applyTheme);
    }
  }, [settings.themeMode, settings.motionSpeed]);

  // Safe settings persistence from orb (guarded against load errors + rollback on failure)
  const persistOrbSettings = useCallback((next: SettingsData) => {
    if (!initLoadedRef.current || settingsLoadErrorRef.current) return;
    const seq = ++saveSettingsSeqRef.current;
    settingsRef.current = next;
    setSettings(next);
    void updateSettings(next)
      .then((saved) => {
        if (seq >= saveSettingsSeqRef.current) {
          lastSavedSettingsRef.current = saved;
          settingsRef.current = saved;
          setSettings(saved);
        }
      })
      .catch((err) => {
        console.error("Failed to update settings from orb:", err);
        if (seq === saveSettingsSeqRef.current) {
          settingsRef.current = lastSavedSettingsRef.current;
          setSettings(lastSavedSettingsRef.current);
        }
      });
  }, []);

  // Initial load & Tauri event listeners (with startup race retry)
  useEffect(() => {
    let mounted = true;
    let initLoaded = false;

    const applySnapshot = (snap: AppSnapshot, expandGuideIfFirst: boolean) => {
      initLoaded = true;
      initLoadedRef.current = true;
      setLoadError(null);
      setTodosLoadError(snap.todosLoadError ?? null);
      setSettingsLoadError(snap.settingsLoadError ?? null);
      settingsLoadErrorRef.current = snap.settingsLoadError ?? null;
      setTodos(snap.todos);
      setSettings(snap.settings);
      settingsRef.current = snap.settings;
      lastSavedSettingsRef.current = snap.settings;
      if (expandGuideIfFirst) {
        setGuideCanvasExpanded(
          !(snap.settingsLoadError ?? null) && !snap.settings.seenStartGuide
        );
      }
      if (snap.settings.orbPosition) {
        setOrbPos(snap.settings.orbPosition);
      }
      setLoaded(true);
    };

    const loadInitialWithRetry = async () => {
      for (let attempt = 0; attempt < 12; attempt++) {
        if (!mounted || initLoaded) return;
        try {
          const [snap, pos] = await Promise.all([getSnapshot(), getOrbPosition()]);
          if (!mounted) return;
          applySnapshot(snap, true);
          setOrbPos(pos);
          return;
        } catch (err) {
          if (attempt === 11) {
            console.error("Failed to initialize orb after retries:", err);
            if (mounted) {
              setLoadError(String(err));
            }
          } else {
            await new Promise((r) => window.setTimeout(r, 70 + attempt * 50));
          }
        }
      }
    };

    const unlistenFns: Array<() => void> = [];
    void listen<TodosData>("app:todos-updated", (e) => {
      setTodos(e.payload);
      setTodosLoadError(null);
    }).then((u) => unlistenFns.push(u));

    void listen<SettingsData>("app:settings-updated", (e) => {
      setSettings(e.payload);
      settingsRef.current = e.payload;
      lastSavedSettingsRef.current = e.payload;
      setSettingsLoadError(null);
      settingsLoadErrorRef.current = null;
      if (e.payload.orbPosition) {
        setOrbPos(e.payload.orbPosition);
      }
    }).then((u) => unlistenFns.push(u));

    void listen<AppSnapshot>("app:snapshot-updated", (e) => {
      applySnapshot(e.payload, !initLoaded);
    }).then((u) => unlistenFns.push(u));

    void listen<{ isOpen: boolean }>("orb:card-state", (e) => {
      setIsCardOpen(e.payload.isOpen);
      if (!initLoaded) {
        void loadInitialWithRetry();
      }
      if (e.payload.isOpen) {
        setIsPeek(false);
        // Opening card from any trigger (orb or tray) completes the start guide
        const cur = settingsRef.current;
        if (initLoadedRef.current && !settingsLoadErrorRef.current && !cur.seenStartGuide) {
          persistOrbSettings({ ...cur, seenStartGuide: true });
        }
      }
    }).then((u) => unlistenFns.push(u));

    void listen<OrbPosition>("orb:position-updated", (e) => {
      setOrbPos(e.payload);
    }).then((u) => unlistenFns.push(u));

    void listen("orb:celebrate", () => {
      setRippleId((k) => k + 1);
      setShowRipple(true);
    }).then((u) => unlistenFns.push(u));

    void loadInitialWithRetry();

    // Midnight rollover watcher
    const midnightTimer = window.setInterval(() => {
      const nowKey = formatDateKey(new Date());
      setTodayKey((prev) => (prev !== nowKey ? nowKey : prev));
    }, 15000);

    return () => {
      mounted = false;
      window.clearInterval(midnightTimer);
      unlistenFns.forEach((fn) => fn());
    };
  }, [persistOrbSettings]);

  const hasTodosError = Boolean(loadError || todosLoadError);
  const hasDataError = Boolean(loadError || todosLoadError || settingsLoadError);
  const errorTooltip = hasDataError
    ? `数据加载异常：${loadError || todosLoadError || settingsLoadError}（点击打开卡片重试）`
    : undefined;

  // Compute pending / done / overdue / due-today counts for today using Scheme 3 unified stats
  const { pendingCount, isAllDone, hasDueToday, hasOverdue } = useMemo(() => {
    const todayItems = todos.days[todayKey] || [];
    const stats = computeDayStats(todayItems, todos.plans, todayKey, todayKey);
    return {
      pendingCount: stats.countedPending,
      isAllDone: !hasTodosError && stats.allDone,
      hasDueToday: !hasTodosError && stats.hasDueToday,
      hasOverdue: !hasTodosError && stats.hasOverdue,
    };
  }, [todos, todayKey, hasTodosError]);

  const badgeText = pendingCount > 99 ? "99+" : String(pendingCount);

  // First-time guide bubbles
  const showStartGuide =
    loaded && !hasDataError && !isCardOpen && !settings.seenStartGuide;
  const showCloseGuide =
    loaded && !hasDataError && isCardOpen && !settings.seenCloseGuide;
  const hasGuide = showStartGuide || showCloseGuide;
  const guideText = showCloseGuide ? "点击收起卡片~" : "点击开始记录~";

  // Synchronize OS transparent canvas size seamlessly (180x130 when guide visible, 96x96 when hidden)
  useEffect(() => {
    if (!loaded) return;
    if (shrinkGuideTimerRef.current !== null) {
      window.clearTimeout(shrinkGuideTimerRef.current);
      shrinkGuideTimerRef.current = null;
    }

    if (hasGuide) {
      setGuideCanvasExpanded(true);
      void setOrbGuideExpanded(true);
    } else {
      shrinkGuideTimerRef.current = window.setTimeout(() => {
        shrinkGuideTimerRef.current = null;
        setGuideCanvasExpanded(false);
        void setOrbGuideExpanded(false);
      }, 260);
    }

    return () => {
      if (shrinkGuideTimerRef.current !== null) {
        window.clearTimeout(shrinkGuideTimerRef.current);
        shrinkGuideTimerRef.current = null;
      }
    };
  }, [hasGuide, loaded]);

  // Keep HTML/body dimensions matched to expanded state
  useEffect(() => {
    document.documentElement.classList.toggle("guide-expanded", guideCanvasExpanded);
    document.body.classList.toggle("guide-expanded", guideCanvasExpanded);
  }, [guideCanvasExpanded]);

  useEffect(() => {
    const prev = prevPendingRef.current;
    if (prev !== null && prev !== pendingCount && pendingCount > 0) {
      setBadgeBumpKey((k) => k + 1);
    }
    prevPendingRef.current = pendingCount;
  }, [pendingCount]);

  // Idle Cozy Edge Nap timer (paused while start guide bubble is visible!)
  const resetPeekTimer = useCallback(() => {
    if (peekTimerRef.current !== null) {
      window.clearTimeout(peekTimerRef.current);
      peekTimerRef.current = null;
    }
    setIsPeek(false);
    if (
      !isCardOpen &&
      !isDragging &&
      !isHovered &&
      !hasGuide &&
      (orbPos.edge === "left" || orbPos.edge === "right")
    ) {
      peekTimerRef.current = window.setTimeout(() => {
        setIsPeek(true);
      }, 2800);
    }
  }, [isCardOpen, isDragging, isHovered, hasGuide, orbPos.edge]);

  useEffect(() => {
    resetPeekTimer();
    return () => {
      if (peekTimerRef.current !== null) {
        window.clearTimeout(peekTimerRef.current);
      }
    };
  }, [resetPeekTimer]);

  const markGuideSeen = useCallback(
    (kind: "start" | "close") => {
      if (!initLoadedRef.current || settingsLoadErrorRef.current) return;
      const cur = settingsRef.current;
      if (kind === "start" && cur.seenStartGuide) return;
      if (kind === "close" && cur.seenCloseGuide) return;
      const next: SettingsData = {
        ...cur,
        seenStartGuide: kind === "start" ? true : cur.seenStartGuide,
        seenCloseGuide: kind === "close" ? true : cur.seenCloseGuide,
      };
      persistOrbSettings(next);
    },
    [persistOrbSettings]
  );

  const handleToggleCard = useCallback(async () => {
    if (!isCardOpen) {
      markGuideSeen("start");
    } else {
      markGuideSeen("close");
    }
    try {
      await toggleCardFromOrb();
    } catch (err) {
      console.error("Failed to toggle card from orb:", err);
    }
  }, [isCardOpen, markGuideSeen]);

  const handleDismissGuide = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (showStartGuide) markGuideSeen("start");
    else if (showCloseGuide) markGuideSeen("close");
  };

  const handleMochiMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isDragging || isCardOpen || isAllDone) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = (e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    const dy = (e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
    const clamp = (v: number) => Math.max(-1, Math.min(1, v));
    setEyeOffset({ x: clamp(dx) * 1.25, y: clamp(dy) * 1.0 });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      moved: false,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      startWinX: orbPos.x,
      startWinY: orbPos.y,
      lastX: orbPos.x,
      lastY: orbPos.y,
      rafId: null,
    };
    setIsPeek(false);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d.active) return;

    const dxCss = e.screenX - d.startScreenX;
    const dyCss = e.screenY - d.startScreenY;
    if (!d.moved && Math.hypot(dxCss, dyCss) >= 5) {
      d.moved = true;
      setIsDragging(true);
    }
    if (!d.moved) return;

    const dpr = window.devicePixelRatio || 1;
    d.lastX = d.startWinX + dxCss * dpr;
    d.lastY = d.startWinY + dyCss * dpr;

    if (d.rafId === null) {
      d.rafId = window.requestAnimationFrame(() => {
        d.rafId = null;
        void moveOrbLive(d.lastX, d.lastY);
      });
    }
  };

  const handlePointerUp = async (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d.active) return;
    d.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (d.rafId !== null) {
      window.cancelAnimationFrame(d.rafId);
      d.rafId = null;
    }

    const wasMoved = d.moved;
    setIsDragging(false);

    if (!wasMoved) {
      await handleToggleCard();
    } else {
      try {
        const snapped = await finishOrbDrag(d.lastX, d.lastY);
        setOrbPos(snapped);
      } catch (err) {
        console.error("Failed to finish orb drag:", err);
      }
    }
  };

  const isNapping = isPeek && !isCardOpen && !isDragging && !isHovered && !hasGuide;
  const isSideLeft = orbPos.edge === "left";

  // Compact manga bubble visibility:
  // - Shown ONLY when card is closed, no guide bubble is active, no error badge, and pendingCount > 0
  const showCompactBubble = !hasGuide && !hasDataError && !isCardOpen && pendingCount > 0;

  const viewportClasses = [
    "orb-viewport",
    guideCanvasExpanded ? "guide-expanded" : "",
    isSideLeft ? "side-left" : "side-right",
  ]
    .filter(Boolean)
    .join(" ");

  const anchorClasses = [
    "mochi-anchor",
    isCardOpen ? "is-open" : "",
    isDragging ? "is-dragging" : "",
    isNapping ? "is-napping" : "",
    isHovered ? "is-hovered" : "",
    isSideLeft ? "side-left" : "side-right",
    isAllDone ? "all-done" : "",
    hasGuide ? "has-guide" : "",
    hasDataError ? "has-error" : "",
    !showCompactBubble ? "hide-compact-bubble" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={viewportClasses}>
      <div className={anchorClasses}>
        <div
          className="peek-carrier"
          onMouseEnter={() => {
            setIsHovered(true);
            setIsPeek(false);
          }}
          onMouseMove={handleMochiMouseMove}
          onMouseLeave={() => {
            setIsHovered(false);
            setEyeOffset({ x: 0, y: 0 });
          }}
        >
          {showRipple && (
            <span
              key={rippleId}
              className="mochi-ripple pop"
              onAnimationEnd={() => setShowRipple(false)}
            />
          )}

          <button
            type="button"
            className="mochi-hit"
            title={errorTooltip}
            aria-label={
              hasDataError
                ? "Todo 数据加载异常，点击打开卡片查看详情"
                : isCardOpen
                ? "收起 Todo 卡片"
                : "打开 Todo 卡片"
            }
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            <div className="mochi-jelly">
              <svg className="mochi-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <defs>
                  <radialGradient id="mochiBodyGrad" cx="35%" cy="26%" r="72%">
                    <stop offset="0%" stopColor="var(--body-top)" />
                    <stop offset="58%" stopColor="var(--body-mid)" />
                    <stop offset="100%" stopColor="var(--body-bot)" />
                  </radialGradient>
                  <linearGradient id="mochiPawGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--paw-top)" />
                    <stop offset="100%" stopColor="var(--paw-bot)" />
                  </linearGradient>
                  <linearGradient id="mochiGlazeGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.9" />
                    <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
                  </linearGradient>
                  <radialGradient id="mochiCheekGrad" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="var(--cheek-color)" stopOpacity="0.56" />
                    <stop offset="100%" stopColor="var(--cheek-color)" stopOpacity="0" />
                  </radialGradient>
                </defs>

                {/* Seamless Bezier cloud silhouette */}
                <path
                  d="M32 10.5C36.6 10.5 39.8 13.4 40.9 16.5C47.5 17.5 53 23.2 53.5 31.4C54 41.2 46.8 51.5 32 51.5C17.2 51.5 10 41.2 10.5 31.4C11 23.2 16.5 17.5 23.1 16.5C24.2 13.4 27.4 10.5 32 10.5Z"
                  fill="url(#mochiBodyGrad)"
                  stroke="var(--body-stroke)"
                  strokeWidth="1.35"
                />
                {/* Luminous inner glass rim */}
                <path
                  d="M32 12.2C35.8 12.2 38.4 14.5 39.5 17.7C45.4 18.6 50.8 23.8 51.4 31.4C51.9 40 45.4 49.6 32 49.6C18.6 49.6 12.1 40 12.6 31.4C13.2 23.8 18.6 18.6 24.5 17.7C25.6 14.5 28.2 12.2 32 12.2Z"
                  stroke="var(--inner-rim)"
                  strokeWidth="1.2"
                  opacity="0.72"
                />
                {/* Top-left liquid glass crescent glaze */}
                <path
                  d="M19 24.2C20.8 19.6 25.4 16.2 31.6 15.6C33.8 15.4 34.4 17.6 32.2 18.4C26.8 20.1 23.1 22.8 21.1 26.2C20.2 27.7 18.3 26.1 19 24.2Z"
                  fill="url(#mochiGlazeGrad)"
                />
                <circle cx="37.2" cy="17.8" r="1.6" fill="#ffffff" opacity="0.8" />

                {/* Expressive face — always alive even when card is open! */}
                <g className="face-group">
                  <ellipse className="cheek-el" cx="19.5" cy="37.2" rx="5.2" ry="3.2" fill="url(#mochiCheekGrad)" />
                  <ellipse className="cheek-el" cx="44.5" cy="37.2" rx="5.2" ry="3.2" fill="url(#mochiCheekGrad)" />

                  <g className="eye-glance">
                    <g
                      className="eye-track"
                      style={{
                        transform:
                          !isNapping && !isCardOpen && !isAllDone
                            ? `translate(${eyeOffset.x.toFixed(2)}px, ${eyeOffset.y.toFixed(2)}px)`
                            : "translate(0px, 0px)",
                      }}
                    >
                      <g className="eye-normal">
                        <ellipse cx="24" cy="32.8" rx="3.1" ry="3.9" fill="var(--eye-fill)" />
                        <circle cx="22.9" cy="31.3" r="1.35" fill="var(--eye-glint)" />
                        <circle cx="25.1" cy="34.4" r="0.65" fill="var(--eye-glint2)" opacity="0.9" />
                      </g>
                      <g className="eye-normal">
                        <ellipse cx="40" cy="32.8" rx="3.1" ry="3.9" fill="var(--eye-fill)" />
                        <circle cx="38.9" cy="31.3" r="1.35" fill="var(--eye-glint)" />
                        <circle cx="41.1" cy="34.4" r="0.65" fill="var(--eye-glint2)" opacity="0.9" />
                      </g>
                    </g>
                  </g>

                  {/* Happy all-done eyes */}
                  <path
                    className="eye-happy"
                    d="M20.6 33.4C21.8 30.2 26.2 30.2 27.4 33.4"
                    stroke="var(--mouth-stroke)"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />
                  <path
                    className="eye-happy"
                    d="M36.6 33.4C37.8 30.2 42.2 30.2 43.4 33.4"
                    stroke="var(--mouth-stroke)"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />

                  {/* Cozy napping eyes */}
                  <path
                    className="eye-sleep"
                    d="M20.8 33.2C22 35.6 25.8 35.6 27 33.2"
                    stroke="var(--mouth-stroke)"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                  />
                  <path
                    className="eye-sleep"
                    d="M37 33.2C38.2 35.6 42 35.6 43.2 33.2"
                    stroke="var(--mouth-stroke)"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                  />

                  {/* Mouth variants */}
                  <path
                    className="mouth-normal"
                    d="M29.2 37.5C30.1 39 31.4 38.8 32 37.6C32.6 38.8 33.9 39 34.8 37.5"
                    stroke="var(--mouth-stroke)"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    className="mouth-happy"
                    d="M28.4 36.8C29.8 40.6 34.2 40.6 35.6 36.8"
                    stroke="var(--mouth-stroke)"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                  />
                  <circle
                    className="mouth-sleep"
                    cx="32"
                    cy="38.6"
                    r="1.35"
                    fill="var(--mouth-stroke)"
                    opacity="0.65"
                  />

                  {/* Variant A: Sculpted Symmetrical 3D Chin-Rest Paws (visible when card is open) */}
                  <g className="paws-layer">
                    <g className="paw-l">
                      <ellipse
                        cx="22.8"
                        cy="43.8"
                        rx="5.0"
                        ry="3.3"
                        fill="var(--paw-shadow)"
                        transform="rotate(18 22.8 43.8)"
                      />
                      <path
                        d="M17.2 42.4C17.4 39.2 21.0 37.9 24.4 39.2C27.2 40.3 28.4 43.1 26.8 45.2C25.3 47.1 21.3 47.4 18.9 45.9C17.6 45.1 17.1 43.8 17.2 42.4Z"
                        fill="url(#mochiPawGrad)"
                        stroke="var(--body-stroke)"
                        strokeWidth="1.2"
                      />
                      <path
                        d="M19.3 41.3C20.3 40.0 22.4 39.7 24.1 40.4"
                        stroke="#ffffff"
                        strokeWidth="1.25"
                        strokeLinecap="round"
                        opacity="0.92"
                      />
                    </g>
                    <g className="paw-r">
                      <ellipse
                        cx="41.2"
                        cy="43.8"
                        rx="5.0"
                        ry="3.3"
                        fill="var(--paw-shadow)"
                        transform="rotate(-18 41.2 43.8)"
                      />
                      <path
                        d="M46.8 42.4C46.6 39.2 43.0 37.9 39.6 39.2C36.8 40.3 35.6 43.1 37.2 45.2C38.7 47.1 42.7 47.4 45.1 45.9C46.4 45.1 46.9 43.8 46.8 42.4Z"
                        fill="url(#mochiPawGrad)"
                        stroke="var(--body-stroke)"
                        strokeWidth="1.2"
                      />
                      <path
                        d="M44.7 41.3C43.7 40.0 41.6 39.7 39.9 40.4"
                        stroke="#ffffff"
                        strokeWidth="1.25"
                        strokeLinecap="round"
                        opacity="0.92"
                      />
                    </g>
                  </g>
                </g>
              </svg>

              {/* Crisp mini 4-point sparkles for all-done state */}
              <div className="done-sparkles" aria-hidden="true">
                <span className="sp s1"><SparkleIcon /></span>
                <span className="sp s2"><SparkleIcon /></span>
                <span className="sp s3"><SparkleIcon /></span>
              </div>
            </div>
          </button>

          {/* Compact Single-SVG Manga Bubble (Pending count when closed <-> Hover × when open) */}
          {hasDataError && (
            <span className="orb-error-badge" aria-hidden="true">
              !
            </span>
          )}
          <div
            className={`manga-bubble ${
              hasOverdue ? "is-overdue" : hasDueToday ? "is-due-today" : ""
            }`}
            aria-hidden={!showCompactBubble}
          >
            <div
              key={badgeBumpKey}
              className={`manga-bubble-inner ${badgeBumpKey > 0 && !isCardOpen && pendingCount > 0 ? "bump" : ""}`}
            >
              <svg className="unified-bubble-svg" viewBox="0 0 42 34" fill="none">
                <defs>
                  <linearGradient id="mangaBubbleGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--bubble-top)" />
                    <stop offset="100%" stopColor="var(--bubble-bot)" />
                  </linearGradient>
                </defs>

                <g className="bubble-shapes-flip">
                  {/* Speech Bubble (Awake & Open-Hover): concentric center (19.0, 12.2) */}
                  <g className="shape-speech">
                    <path
                      d="M19.0 2.6C28.0 2.6 34.5 6.6 34.5 12.2C34.5 14.4 33.4 16.4 31.7 17.9C32.4 19.8 33.3 21.3 34.3 22.5C35.0 23.3 34.1 24.4 33.0 24.0C30.8 23.3 28.4 22.2 26.5 20.8C24.3 21.5 21.7 21.8 19.0 21.8C10.0 21.8 3.5 17.8 3.5 12.2C3.5 6.6 10.0 2.6 19.0 2.6Z"
                      fill="url(#mangaBubbleGrad)"
                      stroke="var(--bubble-stroke)"
                      strokeWidth="1.65"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  </g>

                  {/* Thought Bubble (Napping): 100% symmetrical 7-lobe cloud around exact (19.0, 12.2) */}
                  <g className="shape-thought">
                    <path
                      d="M14.0 4.8C15.8 1.6 22.2 1.6 24.0 4.8C28.2 3.8 32.6 6.8 32.0 10.8C35.4 12.6 34.6 18.0 29.8 19.2C28.0 22.6 21.8 23.0 19.0 20.8C16.2 23.0 10.0 22.6 8.2 19.2C3.4 18.0 2.6 12.6 6.0 10.8C5.4 6.8 9.8 3.8 14.0 4.8Z"
                      fill="url(#mangaBubbleGrad)"
                      stroke="var(--bubble-stroke)"
                      strokeWidth="1.6"
                      strokeLinejoin="round"
                    />
                    <circle
                      cx="30.6"
                      cy="24.2"
                      r="2.25"
                      fill="url(#mangaBubbleGrad)"
                      stroke="var(--bubble-stroke)"
                      strokeWidth="1.45"
                    />
                    <circle
                      cx="34.2"
                      cy="27.6"
                      r="1.35"
                      fill="url(#mangaBubbleGrad)"
                      stroke="var(--bubble-stroke)"
                      strokeWidth="1.25"
                    />
                  </g>
                </g>

                {/* Font 4 (Soft Rounded Geo) vector digits at exact shared bubble center */}
                <g className="bubble-digits-pos">
                  {pendingCount > 0 && <BubbleDigits text={badgeText} />}
                </g>
              </svg>
            </div>
          </div>

          {/* Wide Manga First-Time Guide Bubble ("点击开始记录~" / "点击收起卡片~") */}
          <div className="guide-bubble" aria-hidden={!hasGuide}>
            <div className="guide-float">
              <span
                className="guide-text"
                onClick={() => {
                  void handleToggleCard();
                }}
              >
                {guideText}
              </span>
              <button
                type="button"
                className="guide-close-btn"
                title="关闭引导提示"
                aria-label="关闭引导提示"
                onClick={handleDismissGuide}
              >
                <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
                  <line x1="2.5" y1="2.5" x2="9.5" y2="9.5" />
                  <line x1="9.5" y1="2.5" x2="2.5" y2="9.5" />
                </svg>
              </button>
              {/* Seamless symmetric tail centered directly over the cloud crown */}
              <svg className="guide-tail" viewBox="0 0 14 8" fill="none" aria-hidden="true">
                <rect x="1.8" y="-2.2" width="10.4" height="3.2" fill="var(--bubble-bot)" />
                <path
                  d="M1.5 0.0C3.2 2.4 4.9 5.0 6.2 6.5C6.65 7.0 7.35 7.0 7.8 6.5C9.1 5.0 10.8 2.4 12.5 0.0"
                  fill="var(--bubble-bot)"
                  stroke="var(--bubble-stroke)"
                  strokeWidth="1.55"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          </div>

          {/* Cozy floating zzz bubbles while napping */}
          <div className="zzz-wrap" aria-hidden="true">
            <span className="z-char z1">z</span>
            <span className="z-char z2">z</span>
          </div>
        </div>
      </div>
    </div>
  );
};
