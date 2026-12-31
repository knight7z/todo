import type { ImportPreview, PlanItem, TodoItem, TodosData } from "../types/todo";
import {
  formatDateKey,
  formatWeekday,
  shiftDateKey,
  sortActiveItems,
} from "./dateUtils";
import {
  diffDays,
  formatPlanRuleLabel,
  getVisiblePlanEntriesForDay,
  type VisiblePlanEntry,
} from "./planUtils";

export type MdExportScope = "day" | "all" | "range";

export interface MdExportStats {
  days: number;
  items: number;
  plans: number;
}

export interface MdExportResult {
  markdown: string;
  stats: MdExportStats;
  fileName: string;
  error?: string;
}

export interface MdParseResult {
  data: TodosData;
  preview: ImportPreview;
  warnings: string[];
}

const MAX_RANGE_DAYS = 3660;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLANS_COMMENT_RE = /<!--\s*todo-plans-v1:\s*([\s\S]*?)\s*-->/;
const PLAN_OCCURRENCE_TAG_RE =
  /\s+\*\((?:每天|每周(?:[一二三四五六日、/]+)?|每月\s*\d{1,2}\s*号|\d{2}-\d{2}\s*~\s*\d{2}-\d{2}|日期区间)(?:\s*·\s*(?:已逾期\s*\d+\s*天|今日截止))?\)\*\s*$/;
const MOVED_TAG_RE = /\s+\*\(已转入\s+(\d{4}-\d{2}-\d{2})\)\*\s*$/;
const DONE_TIME_RE = /\s+\((\d{1,2}:\d{2})\)\s*$/;
const HEADING_DATE_RE = /^(#{1,3})\s*(\d{4}-\d{2}-\d{2})\b/;
const HEADING_PLANS_RE = /^#{1,3}\s*计划规则\b/;
const HEADING_ACTIVE_RE = /^#{2,4}\s*待办\b/;
const HEADING_DONE_RE = /^#{2,4}\s*已办\b/;
const TASK_LINE_RE = /^[-*]\s+\[([ xX])\]\s*(.*)$/;
const NOTE_LINE_RE = /^\s{0,4}>\s?(.*)$/;

function isValidDateKey(value: string | undefined): value is string {
  if (!value || !DATE_KEY_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function formatNoteBlock(note: string | null | undefined): string {
  if (!note) return "";
  const normalized = note.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!normalized.trim()) return "";
  return normalized
    .split("\n")
    .map((line) => `\n  > ${line}`)
    .join("");
}

function formatDayTaskLines(
  items: TodoItem[],
  planEntries: VisiblePlanEntry[]
): { activeLines: string[]; doneLines: string[] } {
  const activeTodos = sortActiveItems(items.filter((t) => !t.done));
  const doneTodos = items.filter((t) => t.done);
  const activePlans = [...planEntries.filter((p) => !p.done)].sort((a, b) => {
    if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
    if (a.isDueToday !== b.isDueToday) return a.isDueToday ? -1 : 1;
    if (a.plan.starred !== b.plan.starred) return a.plan.starred ? -1 : 1;
    return (a.plan.createdOrder || 0) - (b.plan.createdOrder || 0);
  });
  const donePlans = planEntries.filter((p) => p.done);

  const activeLines = [
    ...activePlans.map((entry) => {
      const tag = entry.isOverdue
        ? ` *(${entry.label} · 已逾期 ${entry.overdueDays} 天)*`
        : entry.isDueToday
        ? ` *(${entry.label} · 今日截止)*`
        : ` *(${entry.label})*`;
      const note = formatNoteBlock(entry.plan.note);
      return `- [ ] ${entry.plan.starred ? "⭐ " : ""}${entry.plan.text}${tag}${note}`;
    }),
    ...activeTodos.map(
      (t) =>
        `- [ ] ${t.starred ? "⭐ " : ""}${t.text}${
          t.movedToDate ? ` *(已转入 ${t.movedToDate})*` : ""
        }${formatNoteBlock(t.note)}`
    ),
  ];

  const doneLines = [
    ...donePlans.map((entry) => {
      const note = formatNoteBlock(entry.plan.note);
      return `- [x] ${entry.plan.starred ? "⭐ " : ""}~~${entry.plan.text}~~ *(${entry.label})*${
        entry.doneAt ? ` (${entry.doneAt})` : ""
      }${note}`;
    }),
    ...doneTodos.map((t) => {
      const note = formatNoteBlock(t.note);
      return `- [x] ${t.starred ? "⭐ " : ""}~~${t.text}~~${
        t.doneAt ? ` (${t.doneAt})` : ""
      }${note}`;
    }),
  ];

  return { activeLines, doneLines };
}

function serializePlansComment(plans: PlanItem[]): string {
  const safeJson = JSON.stringify(plans)
    .replace(/-->/g, "--\\u003e")
    .replace(/<!--/g, "\\u003c!--");
  return `<!-- todo-plans-v1: ${safeJson} -->`;
}

function formatPlansSection(plans: PlanItem[]): string[] {
  if (plans.length === 0) return [];
  const summaryLines = plans.map((p) => {
    const label = formatPlanRuleLabel(p);
    const star = p.starred ? "⭐ " : "";
    const status =
      p.kind === "range" && p.rangeDoneDate
        ? ` · 已完成于 ${p.rangeDoneDate}`
        : "";
    return `- ${star}${p.text} *(${label}${status})*${formatNoteBlock(p.note)}`;
  });
  return ["", "## 计划规则", ...summaryLines, "", serializePlansComment(plans)];
}

export function buildMarkdownForDay(
  dateKey: string,
  items: TodoItem[],
  planEntries: VisiblePlanEntry[] = []
): string {
  const { activeLines, doneLines } = formatDayTaskLines(items, planEntries);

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

function collectAllDateKeys(todos: TodosData): string[] {
  const set = new Set<string>();
  for (const [dk, items] of Object.entries(todos.days || {})) {
    if (isValidDateKey(dk) && items && items.length > 0) {
      set.add(dk);
    }
  }
  for (const plan of todos.plans || []) {
    if (plan.doneDates) {
      for (const dk of Object.keys(plan.doneDates)) {
        if (isValidDateKey(dk)) set.add(dk);
      }
    }
    if (plan.rangeDoneDate && isValidDateKey(plan.rangeDoneDate)) {
      set.add(plan.rangeDoneDate);
    }
  }
  return Array.from(set).sort();
}

export function buildMarkdownExport(
  todos: TodosData,
  opts: {
    scope: MdExportScope;
    currentDate: string;
    startDate?: string;
    endDate?: string;
    todayKey?: string;
  }
): MdExportResult {
  const todayKey =
    opts.todayKey && isValidDateKey(opts.todayKey)
      ? opts.todayKey
      : formatDateKey(new Date());
  const allPlans = todos.plans ?? [];

  if (opts.scope === "day") {
    const dayItems = todos.days[opts.currentDate] || [];
    const visiblePlans = getVisiblePlanEntriesForDay(
      allPlans,
      opts.currentDate,
      todayKey
    );
    return {
      markdown: buildMarkdownForDay(opts.currentDate, dayItems, visiblePlans),
      stats: {
        days: 1,
        items: dayItems.length,
        plans: visiblePlans.length,
      },
      fileName: `todo-${opts.currentDate}.md`,
    };
  }

  if (opts.scope === "all") {
    const dateKeys = collectAllDateKeys(todos);
    let totalItems = 0;
    const sections: string[] = [];

    for (const dk of dateKeys) {
      const items = todos.days[dk] || [];
      const visiblePlans = getVisiblePlanEntriesForDay(allPlans, dk, todayKey);
      if (items.length === 0 && visiblePlans.length === 0) continue;
      totalItems += items.length;
      const { activeLines, doneLines } = formatDayTaskLines(items, visiblePlans);
      sections.push(
        "",
        `## ${dk} (${formatWeekday(dk)})`,
        "",
        "### 待办",
        ...(activeLines.length ? activeLines : ["- （无）"]),
        "",
        "### 已办",
        ...(doneLines.length ? doneLines : ["- （无）"])
      );
    }

    const spanText =
      dateKeys.length > 0
        ? `${dateKeys[0]} ~ ${dateKeys[dateKeys.length - 1]}`
        : "暂无记录";
    const statsParts = [
      `共 ${dateKeys.length} 天`,
      `${totalItems} 条待办`,
      ...(allPlans.length > 0 ? [`${allPlans.length} 条计划规则`] : []),
    ];

    const lines = [
      "# 全部待办复盘",
      "",
      `> 时间范围：${spanText} · ${statsParts.join(" · ")}`,
      ...(sections.length > 0 ? sections : ["", "（暂无待办记录）"]),
      ...formatPlansSection(allPlans),
    ];

    return {
      markdown: lines.join("\n"),
      stats: {
        days: dateKeys.length,
        items: totalItems,
        plans: allPlans.length,
      },
      fileName: `todo-all-${todayKey}.md`,
    };
  }

  // scope === "range"
  const startDate = opts.startDate ?? "";
  const endDate = opts.endDate ?? "";
  if (!isValidDateKey(startDate) || !isValidDateKey(endDate)) {
    return {
      markdown: "",
      stats: { days: 0, items: 0, plans: 0 },
      fileName: "",
      error: "请选择有效的起止日期",
    };
  }
  if (startDate > endDate) {
    return {
      markdown: "",
      stats: { days: 0, items: 0, plans: 0 },
      fileName: "",
      error: "结束日期不能早于开始日期",
    };
  }
  const spanDays = diffDays(endDate, startDate) + 1;
  if (spanDays > MAX_RANGE_DAYS) {
    return {
      markdown: "",
      stats: { days: 0, items: 0, plans: 0 },
      fileName: "",
      error: `日期区间不能超过 ${MAX_RANGE_DAYS} 天`,
    };
  }

  const sections: string[] = [];
  const matchedPlanIds = new Set<string>();
  let dayCount = 0;
  let totalItems = 0;

  let cursor = startDate;
  for (let i = 0; i < spanDays; i += 1) {
    const items = todos.days[cursor] || [];
    const visiblePlans = getVisiblePlanEntriesForDay(allPlans, cursor, todayKey);
    if (items.length > 0 || visiblePlans.length > 0) {
      dayCount += 1;
      totalItems += items.length;
      for (const entry of visiblePlans) {
        matchedPlanIds.add(entry.plan.id);
      }
      const { activeLines, doneLines } = formatDayTaskLines(items, visiblePlans);
      sections.push(
        "",
        `## ${cursor} (${formatWeekday(cursor)})`,
        "",
        "### 待办",
        ...(activeLines.length ? activeLines : ["- （无）"]),
        "",
        "### 已办",
        ...(doneLines.length ? doneLines : ["- （无）"])
      );
    }
    if (cursor === endDate) break;
    cursor = shiftDateKey(cursor, 1);
  }

  for (const plan of allPlans) {
    if (matchedPlanIds.has(plan.id)) continue;
    if (plan.kind === "range") {
      if (
        (plan.startDate &&
          plan.endDate &&
          plan.startDate <= endDate &&
          plan.endDate >= startDate) ||
        (plan.rangeDoneDate &&
          plan.rangeDoneDate >= startDate &&
          plan.rangeDoneDate <= endDate)
      ) {
        matchedPlanIds.add(plan.id);
      }
    } else if (plan.doneDates) {
      if (
        Object.keys(plan.doneDates).some(
          (dk) => dk >= startDate && dk <= endDate
        )
      ) {
        matchedPlanIds.add(plan.id);
      }
    }
  }

  const matchingPlans = allPlans.filter((p) => matchedPlanIds.has(p.id));
  const statsParts = [
    `共 ${dayCount} 天`,
    `${totalItems} 条待办`,
    ...(matchingPlans.length > 0 ? [`${matchingPlans.length} 条计划规则`] : []),
  ];

  const lines = [
    `# 待办复盘 (${startDate} ~ ${endDate})`,
    "",
    `> 时间范围：${startDate} ~ ${endDate} · ${statsParts.join(" · ")}`,
    ...(sections.length > 0 ? sections : ["", "（该日期区间内暂无记录）"]),
    ...formatPlansSection(matchingPlans),
  ];

  return {
    markdown: lines.join("\n"),
    stats: {
      days: dayCount,
      items: totalItems,
      plans: matchingPlans.length,
    },
    fileName: `todo-${startDate}_to_${endDate}.md`,
  };
}

function makeMdTodoId(dateKey: string, text: string, occurrence: number): string {
  let h = 2166136261;
  const input = `${dateKey}|${text}|${occurrence}`;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `md_${dateKey.replace(/-/g, "")}_${(h >>> 0).toString(36)}`;
}

function sanitizeParsedPlans(raw: unknown): PlanItem[] | null {
  if (!Array.isArray(raw)) return null;
  const result: PlanItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return null;
    const obj = entry as Record<string, unknown>;
    if (
      typeof obj.id !== "string" ||
      !obj.id.trim() ||
      (obj.kind !== "repeat" && obj.kind !== "range") ||
      typeof obj.text !== "string" ||
      !obj.text.trim() ||
      typeof obj.createdDate !== "string" ||
      !isValidDateKey(obj.createdDate)
    ) {
      return null;
    }

    const doneDates: Record<string, string> = {};
    if (obj.doneDates && typeof obj.doneDates === "object" && !Array.isArray(obj.doneDates)) {
      for (const [k, v] of Object.entries(obj.doneDates as Record<string, unknown>)) {
        if (isValidDateKey(k) && typeof v === "string") {
          doneDates[k] = v;
        }
      }
    }

    const skippedDates = Array.isArray(obj.skippedDates)
      ? obj.skippedDates.filter((d): d is string => typeof d === "string" && isValidDateKey(d))
      : [];

    const repeatWeekdays = Array.isArray(obj.repeatWeekdays)
      ? obj.repeatWeekdays.filter(
          (d): d is number => typeof d === "number" && Number.isInteger(d) && d >= 1 && d <= 7
        )
      : undefined;

    const repeatFreq =
      obj.repeatFreq === "daily" ||
      obj.repeatFreq === "weekly" ||
      obj.repeatFreq === "monthly"
        ? obj.repeatFreq
        : undefined;

    result.push({
      id: obj.id,
      kind: obj.kind,
      text: obj.text,
      note: typeof obj.note === "string" ? obj.note : "",
      starred: Boolean(obj.starred),
      createdDate: obj.createdDate,
      createdOrder:
        typeof obj.createdOrder === "number" && Number.isFinite(obj.createdOrder)
          ? obj.createdOrder
          : 0,
      repeatFreq: obj.kind === "repeat" ? repeatFreq ?? "daily" : null,
      repeatWeekdays: obj.kind === "repeat" ? repeatWeekdays ?? [] : undefined,
      repeatMonthDay:
        typeof obj.repeatMonthDay === "number" &&
        Number.isInteger(obj.repeatMonthDay) &&
        obj.repeatMonthDay >= 1 &&
        obj.repeatMonthDay <= 31
          ? obj.repeatMonthDay
          : null,
      startDate:
        typeof obj.startDate === "string" && isValidDateKey(obj.startDate)
          ? obj.startDate
          : null,
      endDate:
        typeof obj.endDate === "string" && isValidDateKey(obj.endDate)
          ? obj.endDate
          : null,
      doneDates,
      skippedDates,
      rangeDoneDate:
        typeof obj.rangeDoneDate === "string" && isValidDateKey(obj.rangeDoneDate)
          ? obj.rangeDoneDate
          : null,
      rangeDoneAt: typeof obj.rangeDoneAt === "string" ? obj.rangeDoneAt : null,
    });
  }
  return result;
}

export function parseMarkdownToTodos(
  markdown: string,
  fallbackDateKey: string
): MdParseResult {
  const safeFallback = isValidDateKey(fallbackDateKey)
    ? fallbackDateKey
    : formatDateKey(new Date());
  const cleaned = markdown
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  const warnings: string[] = [];
  let parsedPlans: PlanItem[] = [];
  let hasPlansMetadata = false;

  const commentMatch = cleaned.match(PLANS_COMMENT_RE);
  if (commentMatch) {
    try {
      const jsonObj = JSON.parse(commentMatch[1]);
      const validated = sanitizeParsedPlans(jsonObj);
      if (validated) {
        parsedPlans = validated;
        hasPlansMetadata = validated.length > 0;
      } else {
        warnings.push("检测到计划规则元数据但格式无效，已跳过计划规则恢复");
      }
    } catch {
      warnings.push("检测到计划规则元数据但解析失败，已跳过计划规则恢复");
    }
  }

  const contentWithoutComment = cleaned.replace(PLANS_COMMENT_RE, "");
  const lines = contentWithoutComment.split("\n");

  const days: Record<string, TodoItem[]> = {};
  const dayCounters: Record<string, number> = {};
  const dayTextCounts: Record<string, Record<string, number>> = {};

  let activeDateKey = safeFallback;
  let inPlansSection = false;
  let lastItem: TodoItem | null = null;
  let lastItemHasNote = false;
  let skippedPlanRows = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (HEADING_PLANS_RE.test(trimmed)) {
      inPlansSection = true;
      lastItem = null;
      lastItemHasNote = false;
      continue;
    }

    const headingDate = trimmed.match(HEADING_DATE_RE);
    if (headingDate && isValidDateKey(headingDate[2])) {
      activeDateKey = headingDate[2];
      inPlansSection = false;
      lastItem = null;
      lastItemHasNote = false;
      continue;
    }

    if (HEADING_ACTIVE_RE.test(trimmed) || HEADING_DONE_RE.test(trimmed)) {
      inPlansSection = false;
      lastItem = null;
      lastItemHasNote = false;
      continue;
    }

    if (inPlansSection) {
      continue;
    }

    if (!trimmed) {
      lastItem = null;
      lastItemHasNote = false;
      continue;
    }

    const noteMatch = rawLine.match(NOTE_LINE_RE);
    if (noteMatch) {
      if (lastItem) {
        const noteContent = noteMatch[1];
        lastItem.note = lastItemHasNote
          ? `${lastItem.note}\n${noteContent}`
          : noteContent;
        lastItemHasNote = true;
      }
      continue;
    }

    const taskMatch = trimmed.match(TASK_LINE_RE);
    if (!taskMatch) {
      lastItem = null;
      lastItemHasNote = false;
      continue;
    }

    const done = taskMatch[1].toLowerCase() === "x";
    let rest = taskMatch[2].trim();
    if (!rest) {
      lastItem = null;
      lastItemHasNote = false;
      continue;
    }

    let doneAt: string | null = null;
    if (done) {
      const timeMatch = rest.match(DONE_TIME_RE);
      if (timeMatch) {
        doneAt = timeMatch[1];
        rest = rest.slice(0, timeMatch.index).trim();
      }
    }

    // If plans metadata is present, skip rendered plan occurrence rows to avoid duplicating them as ordinary todos
    if (hasPlansMetadata && PLAN_OCCURRENCE_TAG_RE.test(rest)) {
      skippedPlanRows += 1;
      lastItem = null;
      lastItemHasNote = false;
      continue;
    }

    let movedToDate: string | null = null;
    const movedMatch = rest.match(MOVED_TAG_RE);
    if (movedMatch) {
      movedToDate = movedMatch[1];
      rest = rest.slice(0, movedMatch.index).trim();
    }

    let starred = false;
    if (rest.startsWith("⭐")) {
      starred = true;
      rest = rest.slice("⭐".length).trim();
    }

    const strikeMatch = rest.match(/^~~([\s\S]*)~~$/);
    if (strikeMatch) {
      rest = strikeMatch[1].trim();
      if (!starred && rest.startsWith("⭐")) {
        starred = true;
        rest = rest.slice("⭐".length).trim();
      }
    }

    if (!rest) {
      lastItem = null;
      lastItemHasNote = false;
      continue;
    }

    if (!days[activeDateKey]) {
      days[activeDateKey] = [];
      dayCounters[activeDateKey] = 0;
      dayTextCounts[activeDateKey] = {};
    }
    const order = (dayCounters[activeDateKey] += 1);
    const occurrence = (dayTextCounts[activeDateKey][rest] =
      (dayTextCounts[activeDateKey][rest] || 0) + 1);

    const item: TodoItem = {
      id: makeMdTodoId(activeDateKey, rest, occurrence),
      text: rest,
      done,
      doneAt,
      starred,
      note: "",
      movedToDate,
      createdOrder: order,
    };
    days[activeDateKey].push(item);
    lastItem = item;
    lastItemHasNote = false;
  }

  const totalDays = Object.keys(days).length;
  const totalItems = Object.values(days).reduce((acc, arr) => acc + arr.length, 0);

  if (totalItems === 0 && parsedPlans.length === 0) {
    throw new Error("未在 Markdown 文件中找到有效的待办条目或计划规则");
  }

  if (hasPlansMetadata && skippedPlanRows > 0) {
    warnings.push(`已识别 ${skippedPlanRows} 条计划实例并由计划规则无损恢复（不重复生成普通待办）`);
  }

  const data: TodosData = {
    version: 1,
    dismissedRolloverFor: {},
    days,
    plans: parsedPlans,
  };

  return {
    data,
    preview: {
      totalDays,
      totalItems,
      totalPlans: parsedPlans.length,
    },
    warnings,
  };
}
