import React from "react";
import { formatDateKey } from "../../../lib/dateUtils";
import { computeDayStats } from "../../../lib/planUtils";
import type { PlanItem, TodoItem } from "../../../types/todo";

interface MiniCalendarProps {
  year: number;
  month: number;
  selectedDate: string;
  todayKey: string;
  days: Record<string, TodoItem[]>;
  plans?: PlanItem[];
  onShiftMonth: (delta: number) => void;
  onSelectDate: (dateKey: string) => void;
}

export const MiniCalendar: React.FC<MiniCalendarProps> = ({
  year,
  month,
  selectedDate,
  todayKey,
  days,
  plans,
  onShiftMonth,
  onSelectDate,
}) => {
  const firstDay = new Date(year, month, 1);
  const startDow = firstDay.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells: Array<{ key: string; day: number } | null> = [];
  for (let i = 0; i < startDow; i++) cells.push(null);
  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = formatDateKey(new Date(year, month, day));
    cells.push({ key: dateKey, day });
  }

  return (
    <div className="calendar-panel">
      <div className="cal-head">
        <button
          type="button"
          className="icon-btn"
          title="上个月"
          onClick={() => onShiftMonth(-1)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <span className="cal-month-title">
          {year} 年 {month + 1} 月
        </span>
        <button
          type="button"
          className="icon-btn"
          title="下个月"
          onClick={() => onShiftMonth(1)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>

      <div className="cal-weekdays">
        <span>日</span>
        <span>一</span>
        <span>二</span>
        <span>三</span>
        <span>四</span>
        <span>五</span>
        <span>六</span>
      </div>

      <div className="cal-grid">
        {cells.map((cell, idx) => {
          if (!cell) return <div key={`empty-${idx}`} className="cal-cell empty" />;
          const items = days[cell.key] || [];
          const stats = computeDayStats(items, plans, cell.key, todayKey);
          const hasPending = stats.countedPending > 0 || stats.activeRangeCount > 0;
          const allDone = !hasPending && stats.allDone;
          const classes = [
            "cal-cell",
            cell.key === todayKey ? "is-today" : "",
            cell.key === selectedDate ? "is-selected" : "",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <button
              key={cell.key}
              type="button"
              className={classes}
              onClick={() => onSelectDate(cell.key)}
            >
              <span>{cell.day}</span>
              {hasPending && <span className="cal-dot pending" />}
              {!hasPending && allDone && <span className="cal-dot all-done" />}
            </button>
          );
        })}
      </div>

      <div className="cal-legend">
        <span>
          <i className="cal-dot pending" style={{ display: "inline-block" }} />
          有待办
        </span>
        <span>
          <i className="cal-dot all-done" style={{ display: "inline-block" }} />
          当日全完成
        </span>
      </div>
    </div>
  );
};
