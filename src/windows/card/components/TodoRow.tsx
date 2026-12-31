import React, { useEffect, useRef, useState } from "react";
import { formatShortMD } from "../../../lib/dateUtils";
import {
  createDraftFromPlan,
  type PlanRuleDraft,
  type VisiblePlanEntry,
} from "../../../lib/planUtils";
import type { PlanItem, TodoItem } from "../../../types/todo";
import { PlanRuleEditor } from "./PlanRuleEditor";

interface TodoRowProps {
  item: TodoItem;
  indexNumber?: number;
  isToday: boolean;
  isStriking: boolean;
  isUnchecking: boolean;
  isEntering: boolean;
  isLeaving: boolean;
  isHighlighted: boolean;
  isNoteOpen: boolean;
  isEditing: boolean;
  isStarPop: boolean;
  isDragging: boolean;
  dragOverEdge: "above" | "below" | null;
  planEntry?: VisiblePlanEntry;
  currentDate?: string;
  isPlanRuleOpen?: boolean;
  isDeleteConfirmOpen?: boolean;
  onToggleDone: (item: TodoItem) => void;
  onStartEdit: (id: string) => void;
  onCommitEdit: (id: string, nextText: string) => void;
  onCancelEdit: () => void;
  onToggleStar: (id: string) => void;
  onToggleNote: (id: string) => void;
  onChangeNote: (id: string, note: string) => void;
  onCopyToToday: (item: TodoItem) => void;
  onDelete: (id: string) => void;
  onDragPointerDown: (e: React.PointerEvent, id: string) => void;
  onTogglePlanRule?: (planId: string) => void;
  onSavePlanRule?: (planId: string, nextDraft: PlanRuleDraft) => void;
  onToggleDeleteConfirm?: (planId: string | null) => void;
  onSkipRepeatPlan?: (plan: PlanItem) => void;
  onDeletePlan?: (plan: PlanItem) => void;
  registerRef: (id: string, el: HTMLElement | null) => void;
}

export const TodoRow: React.FC<TodoRowProps> = ({
  item,
  indexNumber,
  isToday,
  isStriking,
  isUnchecking,
  isEntering,
  isLeaving,
  isHighlighted,
  isNoteOpen,
  isEditing,
  isStarPop,
  isDragging,
  dragOverEdge,
  planEntry,
  currentDate,
  isPlanRuleOpen = false,
  isDeleteConfirmOpen = false,
  onToggleDone,
  onStartEdit,
  onCommitEdit,
  onCancelEdit,
  onToggleStar,
  onToggleNote,
  onChangeNote,
  onCopyToToday,
  onDelete,
  onDragPointerDown,
  onTogglePlanRule,
  onSavePlanRule,
  onToggleDeleteConfirm,
  onSkipRepeatPlan,
  onDeletePlan,
  registerRef,
}) => {
  const [draftText, setDraftText] = useState(item.text);
  const [ruleDraft, setRuleDraft] = useState<PlanRuleDraft | null>(null);
  const editInputRef = useRef<HTMLInputElement>(null);
  const cancelEditRef = useRef(false);

  const isPlan = Boolean(planEntry);
  const isDueToday = Boolean(planEntry?.isDueToday);
  const isOverdue = Boolean(planEntry?.isOverdue);

  useEffect(() => {
    if (isEditing) {
      cancelEditRef.current = false;
      setDraftText(item.text);
      window.setTimeout(() => {
        editInputRef.current?.focus();
        editInputRef.current?.select();
      }, 0);
    }
  }, [isEditing, item.text]);

  useEffect(() => {
    if (isPlanRuleOpen && planEntry) {
      setRuleDraft(createDraftFromPlan(planEntry.plan, currentDate || planEntry.plan.createdDate));
    }
  }, [isPlanRuleOpen, planEntry?.plan, currentDate]);

  const visuallyDone = (item.done && !isUnchecking) || isStriking;
  const classes = [
    "todo-item",
    visuallyDone ? "is-done" : "",
    isStriking ? "striking" : "",
    item.starred && !item.done ? "is-starred" : "",
    isOverdue && !item.done ? "is-overdue" : "",
    isDueToday && !isOverdue && !item.done ? "is-due-today" : "",
    isPlan ? `is-plan is-plan-${planEntry!.kind}` : "",
    item.movedToDate ? "is-moved" : "",
    isEditing ? "is-editing" : "",
    isEntering ? "entering" : "",
    isLeaving ? "leaving" : "",
    isHighlighted ? "highlight-pulse" : "",
    isDragging ? "is-dragging" : "",
    dragOverEdge === "above" ? "drag-over-above" : "",
    dragOverEdge === "below" ? "drag-over-below" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const hasMeta =
    Boolean(planEntry) ||
    Boolean(item.fromDate) ||
    Boolean(item.movedToDate) ||
    (item.done && Boolean(item.doneAt)) ||
    Boolean(item.note && item.note.trim());

  const handleDeleteClick = () => {
    if (planEntry && planEntry.kind === "repeat") {
      onToggleDeleteConfirm?.(isDeleteConfirmOpen ? null : planEntry.plan.id);
    } else if (planEntry && planEntry.kind === "range") {
      onDeletePlan?.(planEntry.plan);
    } else {
      onDelete(item.id);
    }
  };

  return (
    <div
      ref={(el) => registerRef(item.id, el)}
      className={classes}
      data-id={item.id}
    >
      <div className="todo-row">
        {!isPlan && !item.done && !item.movedToDate && (
          <button
            type="button"
            className="drag-handle"
            title="按住拖拽排序"
            aria-label="按住拖拽排序"
            onPointerDown={(e) => onDragPointerDown(e, item.id)}
          >
            <svg viewBox="0 0 12 20" fill="currentColor" aria-hidden="true">
              <circle cx="3.5" cy="5" r="1.15" />
              <circle cx="8.5" cy="5" r="1.15" />
              <circle cx="3.5" cy="10" r="1.15" />
              <circle cx="8.5" cy="10" r="1.15" />
              <circle cx="3.5" cy="15" r="1.15" />
              <circle cx="8.5" cy="15" r="1.15" />
            </svg>
          </button>
        )}

        <button
          type="button"
          className={`check-btn ${visuallyDone ? "checked" : ""} ${isStriking ? "burst" : ""}`}
          title={item.done ? "取消完成" : "勾选为已办"}
          onClick={() => onToggleDone(item)}
        >
          <span className="check-burst" />
          <svg viewBox="0 0 16 16">
            <path d="M3.2 8.4L6.6 11.8L12.8 4.5" />
          </svg>
        </button>

        {typeof indexNumber === "number" && (
          <span className="todo-index" aria-hidden="true">
            {indexNumber}.
          </span>
        )}

        <div className="todo-main">
          <div
            className="todo-title-wrap"
            title="双击编辑内容"
            onDoubleClick={() => {
              if (!isEditing) onStartEdit(item.id);
            }}
          >
            {isEditing ? (
              <input
                ref={editInputRef}
                type="text"
                className="todo-edit-input"
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    e.preventDefault();
                    cancelEditRef.current = false;
                    onCommitEdit(item.id, draftText);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    cancelEditRef.current = true;
                    onCancelEdit();
                  }
                }}
                onBlur={() => {
                  if (cancelEditRef.current) {
                    cancelEditRef.current = false;
                    return;
                  }
                  onCommitEdit(item.id, draftText);
                }}
              />
            ) : (
              <span className="todo-title-text">{item.text}</span>
            )}
          </div>

          {hasMeta && (
            <div className="todo-meta">
              {planEntry && planEntry.kind === "repeat" && (
                <button
                  type="button"
                  className="meta-badge plan-repeat-tag clickable"
                  title="点击编辑重复规则"
                  onClick={() => onTogglePlanRule?.(planEntry.plan.id)}
                >
                  ↻ {planEntry.label}
                </button>
              )}
              {planEntry && planEntry.kind === "range" && (
                <button
                  type="button"
                  className="meta-badge plan-range-tag clickable"
                  title="点击编辑日期区间"
                  onClick={() => onTogglePlanRule?.(planEntry.plan.id)}
                >
                  📅 {planEntry.label}
                </button>
              )}
              {planEntry && planEntry.isOverdue && !item.done && (
                <span className="meta-badge plan-overdue-tag">
                  ⚠ 已逾期 {planEntry.overdueDays} 天
                </span>
              )}
              {planEntry && planEntry.isDueToday && !planEntry.isOverdue && !item.done && (
                <span className="meta-badge plan-due-today-tag">
                  今日截止
                </span>
              )}
              {item.fromDate && (
                <span className="meta-badge from-past">
                  来自 {formatShortMD(item.fromDate)}
                </span>
              )}
              {item.movedToDate && (
                <span className="meta-badge moved-tag">
                  已转入 {item.movedToDate === formatShortMD(item.movedToDate) ? item.movedToDate : "今日"}
                </span>
              )}
              {item.done && item.doneAt && (
                <span className="meta-badge">✓ {item.doneAt}</span>
              )}
              {item.note && item.note.trim() && (
                <span
                  className="meta-badge has-note"
                  onClick={() => onToggleNote(item.id)}
                >
                  📝 备注
                </span>
              )}
            </div>
          )}
        </div>

        {item.starred && !item.done && !item.movedToDate && (
          <span className="star-indicator" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="currentColor">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
            </svg>
          </span>
        )}

        <div className="todo-actions">
          {!item.done && !item.movedToDate && (
            <button
              type="button"
              className={`row-act-btn star-btn ${item.starred ? "starred" : ""} ${
                isStarPop ? "star-pop" : ""
              }`}
              title={item.starred ? "取消置顶标星" : "标星置顶"}
              onClick={() => onToggleStar(item.id)}
            >
              <svg
                viewBox="0 0 24 24"
                fill={item.starred ? "currentColor" : "none"}
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
              </svg>
            </button>
          )}

          {!isPlan && !isToday && !item.done && !item.movedToDate && (
            <button
              type="button"
              className="row-act-btn"
              title="复制到今天"
              onClick={() => onCopyToToday(item)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
            </button>
          )}

          <button
            type="button"
            className="row-act-btn"
            title="展开/收起备注"
            onClick={() => onToggleNote(item.id)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line x1="8" y1="13" x2="16" y2="13" />
              <line x1="8" y1="17" x2="13" y2="17" />
            </svg>
          </button>

          <button
            type="button"
            className="row-act-btn danger"
            title={planEntry?.kind === "repeat" ? "跳过或停用周期计划" : "删除"}
            onClick={handleDeleteClick}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
              <path d="M10 11v6" />
              <path d="M14 11v6" />
            </svg>
          </button>
        </div>
      </div>

      {planEntry && planEntry.kind === "repeat" && (
        <div className={`plan-delete-bar-drawer ${isDeleteConfirmOpen ? "open" : ""}`}>
          <div className="plan-delete-bar-inner">
            <div className="plan-delete-bar">
              <span className="plan-delete-bar-label">删除周期任务：</span>
              <div className="plan-delete-bar-actions">
                <button
                  type="button"
                  className="plan-del-choice"
                  onClick={() => onSkipRepeatPlan?.(planEntry.plan)}
                >
                  {isToday ? "仅跳过今日" : "仅跳过当日"}
                </button>
                <button
                  type="button"
                  className="plan-del-choice danger"
                  onClick={() => onDeletePlan?.(planEntry.plan)}
                >
                  彻底停用
                </button>
                <button
                  type="button"
                  className="plan-del-cancel"
                  onClick={() => onToggleDeleteConfirm?.(null)}
                >
                  取消
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {planEntry && (
        <div className={`plan-inline-rule-drawer ${isPlanRuleOpen ? "open" : ""}`}>
          <div className="plan-inline-rule-inner">
            {isPlanRuleOpen && ruleDraft && (
              <div className="plan-inline-rule-wrap">
                <PlanRuleEditor
                  mode={planEntry.kind}
                  value={ruleDraft}
                  onChange={setRuleDraft}
                  onCancel={() => onTogglePlanRule?.(planEntry.plan.id)}
                  onSave={() => {
                    onSavePlanRule?.(planEntry.plan.id, ruleDraft);
                  }}
                />
              </div>
            )}
          </div>
        </div>
      )}

      <div className={`note-drawer ${isNoteOpen ? "open" : ""}`}>
        <div className="note-drawer-inner">
          <textarea
            className="note-textarea"
            placeholder="写一点简短备注（自动保存）..."
            value={item.note}
            onChange={(e) => onChangeNote(item.id, e.target.value)}
          />
        </div>
      </div>
    </div>
  );
};
