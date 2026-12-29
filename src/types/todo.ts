export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
  doneAt: string | null;
  starred: boolean;
  note: string;
  fromDate?: string | null;
  movedToDate?: string | null;
  createdOrder: number;
}

export type PlanKind = "repeat" | "range";
export type RepeatFreq = "daily" | "weekly" | "monthly";

export interface PlanItem {
  id: string;
  kind: PlanKind;
  text: string;
  note: string;
  starred: boolean;
  createdDate: string; // YYYY-MM-DD
  createdOrder: number;
  repeatFreq?: RepeatFreq | null;
  repeatWeekdays?: number[]; // 1=周一 .. 7=周日（严格 ISO 星期）
  repeatMonthDay?: number | null; // 1..31
  startDate?: string | null; // YYYY-MM-DD
  endDate?: string | null; // YYYY-MM-DD
  doneDates?: Record<string, string>; // dateKey -> doneAt ("HH:mm")
  skippedDates?: string[];
  rangeDoneDate?: string | null;
  rangeDoneAt?: string | null;
}

export interface TodosData {
  version: number;
  dismissedRolloverFor: Record<string, boolean>;
  days: Record<string, TodoItem[]>;
  plans?: PlanItem[];
}

export interface OrbPosition {
  x: number;
  y: number;
  edge: "left" | "right" | null;
}

export type ThemeMode = "light" | "dark" | "system";
export type MotionSpeed = 0.35 | 0.45 | 0.55 | 1.0;

export interface SettingsData {
  version?: number;
  themeMode: ThemeMode;
  motionSpeed: MotionSpeed;
  autoStart: boolean;
  customDataDir: string | null;
  orbPosition: OrbPosition | null;
  seenStartGuide: boolean;
  seenCloseGuide: boolean;
  autoCheckUpdate?: boolean;
  ignoredUpdateVersion?: string | null;
}

export interface UpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion?: string | null;
  notes?: string | null;
  pubDate?: string | null;
  isPortable: boolean;
  portableWritable: boolean;
  releaseUrl: string;
  downloadUrl?: string | null;
}

export type UpdateStage =
  | "checking"
  | "downloading"
  | "verifying"
  | "extracting"
  | "backing_up"
  | "ready"
  | "error";

export interface UpdateProgress {
  stage: UpdateStage;
  percent: number;
  downloaded: number;
  total?: number | null;
  message?: string | null;
}

export interface CardLayoutInfo {
  x: number;
  y: number;
  originX: string;
  originY: string;
  launchDx: number;
  launchDy: number;
  openSide: "left" | "right";
  maxHeight: number;
}

export interface ImportPreview {
  totalDays: number;
  totalItems: number;
  totalPlans?: number;
}

export interface AppSnapshot {
  todos: TodosData;
  settings: SettingsData;
  dataDir: string;
  isPortable: boolean;
  todosLoadError?: string | null;
  settingsLoadError?: string | null;
}
