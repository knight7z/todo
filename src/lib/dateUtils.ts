import type { MotionSpeed, ThemeMode, TodoItem } from "../types/todo";
import type { VisiblePlanEntry } from "./planUtils";

export function formatDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function shiftDateKey(key: string, deltaDays: number): string {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + deltaDays);
  return formatDateKey(d);
}

export function formatShortMD(key: string): string {
  const [, m, d] = key.split("-");
  return `${m}-${d}`;
}

export function formatWeekday(key: string): string {
  const names = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return names[parseDateKey(key).getDay()];
}

export function formatTimeNow(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function uid(): string {
  return "t_" + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
}

export function speedToScale(speed: MotionSpeed | number): number {
  if (speed <= 0.36) return 2.8;
  if (speed <= 0.46) return 2.22;
  if (speed <= 0.6) return 1.82;
  return 1.0;
}

export function resolveEffectiveTheme(mode: ThemeMode): "light" | "dark" {
  if (mode === "system") {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return mode === "dark" ? "dark" : "light";
}

export function sortActiveItems(items: TodoItem[]): TodoItem[] {
  return [...items].sort((a, b) => {
    if (a.starred !== b.starred) return a.starred ? -1 : 1;
    return (a.createdOrder || 0) - (b.createdOrder || 0);
  });
}

export function buildMarkdownForDay(
  dateKey: string,
  items: TodoItem[],
  planEntries: VisiblePlanEntry[] = []
): string {
  const activeTodos = sortActiveItems(items.filter((t) => !t.done));
  const doneTodos = items.filter((t) => t.done);

  const activePlans = planEntries.filter((p) => !p.done);
  const donePlans = planEntries.filter((p) => p.done);

  const activeLines = [
    ...activePlans
      .sort((a, b) => {
        if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
        if (a.plan.starred !== b.plan.starred) return a.plan.starred ? -1 : 1;
        return (a.plan.createdOrder || 0) - (b.plan.createdOrder || 0);
      })
      .map((entry) => {
        const tag = entry.isOverdue
          ? ` *(${entry.label} · 已逾期 ${entry.overdueDays} 天)*`
          : ` *(${entry.label})*`;
        const note = entry.plan.note ? `\n  > ${entry.plan.note}` : "";
        return `- [ ] ${entry.plan.starred ? "⭐ " : ""}${entry.plan.text}${tag}${note}`;
      }),
    ...activeTodos.map(
      (t) =>
        `- [ ] ${t.starred ? "⭐ " : ""}${t.text}${
          t.movedToDate ? ` *(已转入 ${t.movedToDate})*` : ""
        }${t.note ? `\n  > ${t.note}` : ""}`
    ),
  ];

  const doneLines = [
    ...donePlans.map(
      (entry) =>
        `- [x] ~~${entry.plan.text}~~ *(${entry.label})*${entry.doneAt ? ` (${entry.doneAt})` : ""}`
    ),
    ...doneTodos.map((t) => `- [x] ~~${t.text}~~${t.doneAt ? ` (${t.doneAt})` : ""}`),
  ];

  const lines = [
    `# ${dateKey} (${formatWeekday(dateKey)}) 待办复盘`,
    "",
    "## 待办",
    ...(activeLines.length ? activeLines : ["- （无）"]),
    "",
    "## 已办",
    ...(doneLines.length ? doneLines : ["- （无）"]),
  ];
  return lines.join("\n");
}
