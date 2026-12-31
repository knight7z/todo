import type { MotionSpeed, ThemeMode, TodoItem } from "../types/todo";
export { buildMarkdownForDay } from "./markdownUtils";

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
