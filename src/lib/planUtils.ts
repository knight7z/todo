import type { PlanItem, PlanKind, RepeatFreq, TodoItem } from "../types/todo";
import { formatShortMD, parseDateKey } from "./dateUtils";

export const ISO_WEEKDAY_NAMES = ["", "一", "二", "三", "四", "五", "六", "日"] as const;

export interface PlanRuleDraft {
  repeatFreq: RepeatFreq;
  repeatWeekdays: number[]; // 1=周一 .. 7=周日
  repeatMonthDay: number; // 1..31
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
}

export interface VisiblePlanEntry {
  plan: PlanItem;
  kind: PlanKind;
  done: boolean;
  doneAt: string | null;
  isDueToday: boolean;
  isOverdue: boolean;
  overdueDays: number;
  label: string;
}

export interface DayStats {
  countedPending: number;
  countedDone: number;
  activeRangeCount: number;
  totalCount: number;
  allDone: boolean;
  hasDueToday: boolean;
  hasOverdue: boolean;
  progressPct: number;
  visiblePlans: VisiblePlanEntry[];
}

export type DisplayRow =
  | {
      source: "todo";
      key: string;
      item: TodoItem;
      isDueToday: false;
      isOverdue: false;
      starred: boolean;
      createdOrder: number;
      done: boolean;
    }
  | {
      source: "plan";
      key: string;
      entry: VisiblePlanEntry;
      isDueToday: boolean;
      isOverdue: boolean;
      starred: boolean;
      createdOrder: number;
      done: boolean;
    };

/** 严格返回 ISO 星期：1=周一 .. 7=周日 */
export function getIsoWeekday(dateKey: string): number {
  const day = parseDateKey(dateKey).getDay();
  return day === 0 ? 7 : day;
}

export function getDaysInMonth(year: number, month1Based: number): number {
  return new Date(year, month1Based, 0).getDate();
}

export function getDayOfMonthFromKey(dateKey: string): number {
  const parts = dateKey.split("-");
  return Number(parts[2]) || 1;
}

/** 计算两个 YYYY-MM-DD 之间的整数天数（laterKey - earlierKey），基于 UTC 规避夏令时误差 */
export function diffDays(laterKey: string, earlierKey: string): number {
  const [y1, m1, d1] = laterKey.split("-").map(Number);
  const [y2, m2, d2] = earlierKey.split("-").map(Number);
  const t1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const t2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.round((t1 - t2) / 86400000);
}

export function formatPlanRuleLabel(plan: PlanItem): string {
  if (plan.kind === "repeat") {
    const freq = plan.repeatFreq ?? "daily";
    if (freq === "daily") return "每天";
    if (freq === "weekly") {
      const sorted = Array.from(
        new Set((plan.repeatWeekdays ?? []).filter((d) => d >= 1 && d <= 7))
      ).sort((a, b) => a - b);
      if (sorted.length === 0) return "每周";
      if (sorted.length === 7) return "每天";
      if (sorted.length === 1) return `每周${ISO_WEEKDAY_NAMES[sorted[0]]}`;
      if (sorted.length <= 3) {
        return `每周${sorted.map((d) => ISO_WEEKDAY_NAMES[d]).join("、")}`;
      }
      return `每周${sorted.map((d) => ISO_WEEKDAY_NAMES[d]).join("/")}`;
    }
    if (freq === "monthly") {
      const md = Math.min(31, Math.max(1, plan.repeatMonthDay ?? 1));
      return `每月 ${md} 号`;
    }
  }
  if (plan.startDate && plan.endDate) {
    return `${formatShortMD(plan.startDate)} ~ ${formatShortMD(plan.endDate)}`;
  }
  return "日期区间";
}

export function doesRepeatMatchDate(plan: PlanItem, viewDate: string): boolean {
  if (plan.kind !== "repeat") return false;
  if (viewDate < plan.createdDate) return false;
  if ((plan.skippedDates ?? []).includes(viewDate)) return false;

  const freq = plan.repeatFreq ?? "daily";
  if (freq === "daily") return true;
  if (freq === "weekly") {
    const isoDay = getIsoWeekday(viewDate);
    return (plan.repeatWeekdays ?? []).includes(isoDay);
  }
  if (freq === "monthly") {
    const [y, m, d] = viewDate.split("-").map(Number);
    if (!y || !m || !d) return false;
    const desired = Math.min(31, Math.max(1, plan.repeatMonthDay ?? 1));
    const effective = Math.min(desired, getDaysInMonth(y, m));
    return d === effective;
  }
  return false;
}

export function getVisiblePlanEntriesForDay(
  plans: PlanItem[] | undefined,
  viewDate: string,
  todayKey: string
): VisiblePlanEntry[] {
  if (!plans || plans.length === 0) return [];
  const entries: VisiblePlanEntry[] = [];

  for (const plan of plans) {
    if (plan.kind === "repeat") {
      if (!doesRepeatMatchDate(plan, viewDate)) continue;
      const doneAt = plan.doneDates?.[viewDate] ?? null;
      entries.push({
        plan,
        kind: "repeat",
        done: Boolean(plan.doneDates && Object.prototype.hasOwnProperty.call(plan.doneDates, viewDate)),
        doneAt,
        isDueToday: false,
        isOverdue: false,
        overdueDays: 0,
        label: formatPlanRuleLabel(plan),
      });
    } else if (plan.kind === "range") {
      if (plan.rangeDoneDate) {
        if (viewDate === plan.rangeDoneDate) {
          entries.push({
            plan,
            kind: "range",
            done: true,
            doneAt: plan.rangeDoneAt ?? null,
            isDueToday: false,
            isOverdue: false,
            overdueDays: 0,
            label: formatPlanRuleLabel(plan),
          });
        }
        continue;
      }

      if (!plan.startDate || !plan.endDate) continue;
      if (plan.startDate <= viewDate && viewDate <= plan.endDate) {
        entries.push({
          plan,
          kind: "range",
          done: false,
          doneAt: null,
          isDueToday: viewDate === plan.endDate,
          isOverdue: false,
          overdueDays: 0,
          label: formatPlanRuleLabel(plan),
        });
      } else if (viewDate === todayKey && todayKey > plan.endDate) {
        entries.push({
          plan,
          kind: "range",
          done: false,
          doneAt: null,
          isDueToday: false,
          isOverdue: true,
          overdueDays: Math.max(1, diffDays(todayKey, plan.endDate)),
          label: formatPlanRuleLabel(plan),
        });
      }
    }
  }

  return entries;
}

/** 方案 3 统计口径：普通 + 匹配周期 + 逾期区间/当日完成区间计入进度与角标，未逾期区间不卡庆祝 */
export function computeDayStats(
  dayTodos: TodoItem[],
  plans: PlanItem[] | undefined,
  viewDate: string,
  todayKey: string
): DayStats {
  const visiblePlans = getVisiblePlanEntriesForDay(plans, viewDate, todayKey);
  let countedPending = 0;
  let countedDone = 0;
  let activeRangeCount = 0;
  let hasDueToday = false;
  let hasOverdue = false;

  for (const t of dayTodos) {
    if (t.done) {
      countedDone += 1;
    } else if (!t.movedToDate) {
      countedPending += 1;
    }
  }

  for (const entry of visiblePlans) {
    if (entry.kind === "repeat") {
      if (entry.done) countedDone += 1;
      else countedPending += 1;
    } else {
      if (entry.done) {
        countedDone += 1;
      } else if (entry.isOverdue) {
        countedPending += 1;
        hasOverdue = true;
      } else if (entry.isDueToday) {
        countedPending += 1;
        hasDueToday = true;
      } else {
        activeRangeCount += 1;
      }
    }
  }

  const totalCount = countedPending + countedDone;
  const allDone = totalCount > 0 && countedPending === 0;
  const progressPct = totalCount > 0 ? Math.round((countedDone / totalCount) * 100) : 0;

  return {
    countedPending,
    countedDone,
    activeRangeCount,
    totalCount,
    allDone,
    hasDueToday,
    hasOverdue,
    progressPct,
    visiblePlans,
  };
}

/** 混排排序：已逾期区间 > 今日截止区间 > 标星 > 其余（同级按 createdOrder 升序） */
export function buildSortedDisplayRows(
  dayTodos: TodoItem[],
  visiblePlans: VisiblePlanEntry[]
): { activeRows: DisplayRow[]; doneRows: DisplayRow[] } {
  const activeRows: DisplayRow[] = [];
  const doneRows: DisplayRow[] = [];

  for (const item of dayTodos) {
    const row: DisplayRow = {
      source: "todo",
      key: item.id,
      item,
      isDueToday: false,
      isOverdue: false,
      starred: Boolean(item.starred),
      createdOrder: item.createdOrder || 0,
      done: Boolean(item.done),
    };
    if (item.done) doneRows.push(row);
    else activeRows.push(row);
  }

  for (const entry of visiblePlans) {
    const row: DisplayRow = {
      source: "plan",
      key: `plan:${entry.plan.id}`,
      entry,
      isDueToday: entry.isDueToday,
      isOverdue: entry.isOverdue,
      starred: Boolean(entry.plan.starred),
      createdOrder: entry.plan.createdOrder || 0,
      done: entry.done,
    };
    if (entry.done) doneRows.push(row);
    else activeRows.push(row);
  }

  activeRows.sort((a, b) => {
    if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
    if (a.isDueToday !== b.isDueToday) return a.isDueToday ? -1 : 1;
    if (a.starred !== b.starred) return a.starred ? -1 : 1;
    return a.createdOrder - b.createdOrder;
  });

  return { activeRows, doneRows };
}

export function createDraftFromPlan(plan: PlanItem, fallbackDate: string): PlanRuleDraft {
  return {
    repeatFreq: plan.repeatFreq ?? "daily",
    repeatWeekdays:
      plan.repeatWeekdays && plan.repeatWeekdays.length > 0
        ? [...plan.repeatWeekdays]
        : [getIsoWeekday(fallbackDate)],
    repeatMonthDay: plan.repeatMonthDay ?? getDayOfMonthFromKey(fallbackDate),
    startDate: plan.startDate ?? fallbackDate,
    endDate: plan.endDate ?? fallbackDate,
  };
}

export function getPlanRuleValidationError(
  kind: PlanKind,
  draft: PlanRuleDraft
): string | null {
  if (kind === "repeat") {
    if (draft.repeatFreq === "weekly") {
      const validDays = draft.repeatWeekdays.filter((d) => d >= 1 && d <= 7);
      if (validDays.length === 0) return "请至少选择一天";
    } else if (draft.repeatFreq === "monthly") {
      if (
        !Number.isFinite(draft.repeatMonthDay) ||
        draft.repeatMonthDay < 1 ||
        draft.repeatMonthDay > 31
      ) {
        return "日期需在 1~31 之间";
      }
    }
    return null;
  }

  if (!draft.startDate || !draft.endDate) return "请选择起止日期";
  if (draft.endDate < draft.startDate) return "结束日期不能早于开始日期";
  return null;
}

export function formatPlanDraftSummary(kind: PlanKind, draft: PlanRuleDraft): string {
  if (kind === "repeat") {
    const fakePlan: PlanItem = {
      id: "",
      kind: "repeat",
      text: "",
      note: "",
      starred: false,
      createdDate: "",
      createdOrder: 0,
      repeatFreq: draft.repeatFreq,
      repeatWeekdays: draft.repeatWeekdays,
      repeatMonthDay: draft.repeatMonthDay,
    };
    return formatPlanRuleLabel(fakePlan);
  }
  if (!draft.startDate || !draft.endDate) return "日期区间";
  if (draft.endDate < draft.startDate) return "日期范围无效";
  const span = diffDays(draft.endDate, draft.startDate) + 1;
  return `${formatShortMD(draft.startDate)} ~ ${formatShortMD(draft.endDate)}（${span} 天）`;
}
