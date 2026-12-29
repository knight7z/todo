import React from "react";
import {
  ISO_WEEKDAY_NAMES,
  formatPlanDraftSummary,
  getPlanRuleValidationError,
  type PlanRuleDraft,
} from "../../../lib/planUtils";
import type { PlanKind, RepeatFreq } from "../../../types/todo";

interface PlanRuleEditorProps {
  mode: PlanKind;
  value: PlanRuleDraft;
  onChange: (next: PlanRuleDraft) => void;
  title?: string;
  showHeader?: boolean;
  onCancel?: () => void;
  onSave?: () => void;
  saveLabel?: string;
  textValue?: string;
  onTextChange?: (next: string) => void;
  error?: string | null;
}

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 7] as const;

export const PlanRuleEditor: React.FC<PlanRuleEditorProps> = ({
  mode,
  value,
  onChange,
  title,
  showHeader = true,
  onCancel,
  onSave,
  saveLabel = "保存规则",
  textValue,
  onTextChange,
  error,
}) => {
  const validationError = error ?? getPlanRuleValidationError(mode, value);
  const summary = formatPlanDraftSummary(mode, value);

  const toggleWeekday = (isoDay: number) => {
    const exists = value.repeatWeekdays.includes(isoDay);
    const nextDays = exists
      ? value.repeatWeekdays.filter((d) => d !== isoDay)
      : [...value.repeatWeekdays, isoDay].sort((a, b) => a - b);
    onChange({ ...value, repeatWeekdays: nextDays });
  };

  const shiftMonthDay = (delta: number) => {
    const next = Math.min(31, Math.max(1, value.repeatMonthDay + delta));
    onChange({ ...value, repeatMonthDay: next });
  };

  return (
    <div className={`plan-rule-box ${mode === "repeat" ? "is-repeat" : "is-range"}`}>
      {showHeader && (
        <div className="plan-rule-head">
          <span className="plan-rule-head-title">
            {mode === "repeat" ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="17 1 21 5 17 9" />
                <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                <polyline points="7 23 3 19 7 15" />
                <path d="M21 13v2a4 4 0 0 1-4 4H3" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
              </svg>
            )}
            <span>{title || (mode === "repeat" ? `周期重复 · ${summary}` : `日期区间 · ${summary}`)}</span>
          </span>
          {onCancel && !onSave && (
            <button
              type="button"
              className="plan-rule-cancel-link"
              onClick={onCancel}
            >
              取消
            </button>
          )}
        </div>
      )}

      {onTextChange !== undefined && (
        <input
          type="text"
          className="plan-rule-text-input"
          placeholder="计划标题..."
          value={textValue ?? ""}
          onChange={(e) => onTextChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              if (!validationError && onSave) onSave();
            } else if (e.key === "Escape" && onCancel) {
              e.preventDefault();
              e.stopPropagation();
              onCancel();
            }
          }}
        />
      )}

      {mode === "repeat" ? (
        <>
          <div className="plan-seg-row">
            {(
              [
                { id: "daily", label: "每天" },
                { id: "weekly", label: "每周几" },
                { id: "monthly", label: "每月几号" },
              ] as Array<{ id: RepeatFreq; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`plan-seg-btn ${value.repeatFreq === opt.id ? "active" : ""}`}
                onClick={() => onChange({ ...value, repeatFreq: opt.id })}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {value.repeatFreq === "weekly" && (
            <div className="plan-weekday-row" role="group" aria-label="选择每周重复日期">
              {WEEKDAY_ORDER.map((isoDay) => {
                const active = value.repeatWeekdays.includes(isoDay);
                return (
                  <button
                    key={isoDay}
                    type="button"
                    className={`plan-weekday-pill ${active ? "active" : ""}`}
                    aria-pressed={active}
                    onClick={() => toggleWeekday(isoDay)}
                  >
                    {ISO_WEEKDAY_NAMES[isoDay]}
                  </button>
                );
              })}
            </div>
          )}

          {value.repeatFreq === "monthly" && (
            <div className="plan-monthday-row">
              <span>每月执行日（小月自动对齐月末）</span>
              <div className="plan-day-stepper">
                <button
                  type="button"
                  aria-label="减一天"
                  onClick={() => shiftMonthDay(-1)}
                >
                  −
                </button>
                <span>{value.repeatMonthDay} 号</span>
                <button
                  type="button"
                  aria-label="加一天"
                  onClick={() => shiftMonthDay(1)}
                >
                  +
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="plan-range-inputs">
          <input
            type="date"
            aria-label="开始日期"
            value={value.startDate}
            onChange={(e) => onChange({ ...value, startDate: e.target.value })}
          />
          <span className="plan-range-sep">~</span>
          <input
            type="date"
            aria-label="结束日期"
            value={value.endDate}
            onChange={(e) => onChange({ ...value, endDate: e.target.value })}
          />
        </div>
      )}

      {validationError && <div className="plan-rule-error">{validationError}</div>}

      {onSave && (
        <div className="plan-rule-foot">
          {onCancel && (
            <button
              type="button"
              className="plan-foot-btn"
              onClick={onCancel}
            >
              取消
            </button>
          )}
          <button
            type="button"
            className={`plan-foot-btn primary ${mode === "repeat" ? "is-repeat" : "is-range"}`}
            disabled={Boolean(validationError) || (onTextChange !== undefined && !(textValue ?? "").trim())}
            onClick={onSave}
          >
            {saveLabel}
          </button>
        </div>
      )}
    </div>
  );
};
