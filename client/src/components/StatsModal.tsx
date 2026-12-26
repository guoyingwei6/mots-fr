import { BarChart3, Loader2, LogOut, SlidersHorizontal, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { StatsDay, StatsResponse, ThemeMode } from "../lib/types";

interface StatsModalProps {
  open: boolean;
  stats: StatsResponse | null;
  loading: boolean;
  error: string | null;
  autoPlay: boolean;
  themeMode: ThemeMode;
  onToggleAutoPlay: () => void;
  onSetThemeMode: (mode: ThemeMode) => void;
  onRetry: () => void;
  onLogout: () => void;
  onClose: () => void;
}

type ModalTab = "stats" | "prefs";
type ChartType = "cumulative" | "daily" | "duration";
type TrendRange = 14 | 30 | 90 | "all";

const MODAL_TABS: { id: ModalTab; label: string }[] = [
  { id: "stats", label: "学习统计" },
  { id: "prefs", label: "偏好设置" },
];

const CHART_TYPES: { id: ChartType; label: string }[] = [
  { id: "cumulative", label: "累计曲线" },
  { id: "daily", label: "每日词数" },
  { id: "duration", label: "每日时长" },
];

const TREND_RANGES: TrendRange[] = [14, 30, 90, "all"];

const THEME_OPTIONS: { id: ThemeMode; label: string }[] = [
  { id: "system", label: "跟随系统" },
  { id: "light", label: "浅色" },
  { id: "dark", label: "夜读" },
];

const SHORTCUTS: { keys: string; desc: string }[] = [
  { keys: "J / ↓", desc: "下一词" },
  { keys: "K / ↑", desc: "上一词" },
  { keys: "Space", desc: "播音或揭晓闪卡" },
  { keys: "A/S/D · 1/2/3", desc: "忘了 / 模糊 / 记得" },
  { keys: "F / 4 / M", desc: "直接掌握 / 取消" },
  { keys: "Z / ⌘Z", desc: "撤销上一步评分或掌握" },
  { keys: "H", desc: "开关中文遮罩自测" },
  { keys: "R", desc: "切换 0.75× 原调慢速" },
  { keys: "/", desc: "打开并聚焦搜索" },
  { keys: "Esc", desc: "关闭抽屉或弹窗" },
];

const HEAT_WEEKS = 26;
const HEAT_WEEK_LABEL_W = 22;
const HEAT_MONTH_LABEL_H = 18;
const HEAT_CELL = 17;
const HEAT_GAP = 4;
const HEAT_STEP = HEAT_CELL + HEAT_GAP;
const HEAT_PAD_R = 4;
const HEAT_PAD_B = 4;
const HEAT_SVG_W =
  HEAT_WEEK_LABEL_W + HEAT_WEEKS * HEAT_STEP - HEAT_GAP + HEAT_PAD_R;
const HEAT_SVG_H = HEAT_MONTH_LABEL_H + 7 * HEAT_STEP - HEAT_GAP + HEAT_PAD_B;
const HEAT_WEEK_TICKS: { row: number; label: string }[] = [
  { row: 0, label: "一" },
  { row: 2, label: "三" },
  { row: 4, label: "五" },
  { row: 6, label: "日" },
];
const HEAT_LEGEND_ITEMS: { val: number; title: string }[] = [
  { val: 0, title: "0 词" },
  { val: 2, title: "1–4 词" },
  { val: 8, title: "5–12 词" },
  { val: 18, title: "13–24 词" },
  { val: 30, title: "25+ 词" },
];

const CHART_HEIGHT = 184;
const CHART_PAD_L = 48;
const CHART_PAD_R = 12;
const CHART_PAD_T = 14;
const CHART_PAD_B = 26;

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function dateKeyToDayIndex(dateKey: string): number {
  const m = DATE_KEY_RE.exec(dateKey);
  if (!m) return 0;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function dayIndexToDateKey(dayIdx: number): string {
  return new Date(dayIdx * 86_400_000).toISOString().slice(0, 10);
}

function dayIndexToWeekdayMon0(dayIdx: number): number {
  return (new Date(dayIdx * 86_400_000).getUTCDay() + 6) % 7;
}

function formatMonthDay(dateKey: string): string {
  if (DATE_KEY_RE.test(dateKey)) {
    return `${dateKey.slice(5, 7)}/${dateKey.slice(8, 10)}`;
  }
  return dateKey;
}

function formatMonthLabel(dateKey: string): string {
  if (!DATE_KEY_RE.test(dateKey)) return "";
  const month = Number(dateKey.slice(5, 7));
  return month >= 1 && month <= 12 ? `${month}月` : "";
}

function formatAxisDate(dateKey: string): string {
  if (!DATE_KEY_RE.test(dateKey)) return dateKey;
  return `${Number(dateKey.slice(5, 7))}/${Number(dateKey.slice(8, 10))}`;
}

function formatDurationCompact(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  if (safe === 0) return "0分钟";
  if (safe < 60) return "<1分钟";
  const totalMin = Math.round(safe / 60);
  if (totalMin < 60) return `${totalMin}分钟`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hours}小时${mins}分` : `${hours}小时`;
}

function formatDurationHeat(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  if (safe <= 0) return "";
  return formatDurationCompact(safe);
}

function formatDurationMinutes(sec: number): string {
  const mins = Math.max(0, Math.round(sec / 60));
  if (mins === 0) return "0";
  if (mins < 60) return `${mins}分`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hours}时${rem}分` : `${hours}时`;
}

function heatColor(count: number): string {
  if (count <= 0) return "var(--heat-0)";
  if (count <= 4) return "var(--heat-1)";
  if (count <= 12) return "var(--heat-2)";
  if (count <= 24) return "var(--heat-3)";
  return "var(--heat-4)";
}

function formatHeatReadout(day: StatsDay): string {
  const dur = formatDurationHeat(day.durationSec);
  const base = `${formatMonthDay(day.date)}：已学 ${day.count} 词（新学 ${day.newCount} · 复习 ${day.reviewCount}）`;
  return dur ? `${base} · ${dur}` : base;
}

function emptyDay(date: string): StatsDay {
  return {
    date,
    count: 0,
    newCount: 0,
    reviewCount: 0,
    durationSec: 0,
    cumulativeCount: 0,
  };
}

function niceAxisMax(rawMax: number, minMax: number): number {
  const target = Math.max(rawMax, minMax);
  if (target <= 4) return 4;
  if (target <= 8) return 8;
  if (target <= 10) return 10;
  const half = target / 2;
  const mag = 10 ** Math.floor(Math.log10(half));
  const norm = half / mag;
  let niceHalf: number;
  if (norm <= 1) niceHalf = 1 * mag;
  else if (norm <= 1.5) niceHalf = 1.5 * mag;
  else if (norm <= 2) niceHalf = 2 * mag;
  else if (norm <= 2.5) niceHalf = 2.5 * mag;
  else if (norm <= 3) niceHalf = 3 * mag;
  else if (norm <= 4) niceHalf = 4 * mag;
  else if (norm <= 5) niceHalf = 5 * mag;
  else if (norm <= 7.5) niceHalf = 7.5 * mag;
  else niceHalf = 10 * mag;
  return Math.max(minMax, Math.ceil(niceHalf) * 2);
}

function roundedTopRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): string {
  if (h <= 0 || w <= 0) return "";
  const r = Math.min(radius, w / 2, h);
  if (r <= 0.1) {
    return `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`;
  }
  return [
    `M ${x} ${y + h}`,
    `V ${y + r}`,
    `Q ${x} ${y} ${x + r} ${y}`,
    `H ${x + w - r}`,
    `Q ${x + w} ${y} ${x + w} ${y + r}`,
    `V ${y + h}`,
    "Z",
  ].join(" ");
}

interface HeatCell {
  col: number;
  row: number;
  dayIdx: number;
  date: string;
  data: StatsDay;
}

interface HeatMonthLabel {
  col: number;
  x: number;
  label: string;
  isFirstOfMonth: boolean;
}

export function StatsModal({
  open,
  stats,
  loading,
  error,
  autoPlay,
  themeMode,
  onToggleAutoPlay,
  onSetThemeMode,
  onRetry,
  onLogout,
  onClose,
}: StatsModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTab>("stats");
  const [chartType, setChartType] = useState<ChartType>("cumulative");
  const [trendRange, setTrendRange] = useState<TrendRange>(30);
  const [selectedHeatDate, setSelectedHeatDate] = useState<string | null>(null);
  const [hoveredHeatDate, setHoveredHeatDate] = useState<string | null>(null);
  const [selectedTrendIdx, setSelectedTrendIdx] = useState<number | null>(null);
  const [hoveredTrendIdx, setHoveredTrendIdx] = useState<number | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(540);

  const wasOpenRef = useRef(false);
  const tabRefs = useRef<Partial<Record<ModalTab, HTMLButtonElement | null>>>({});
  const themeRadioRefs = useRef<
    Partial<Record<ThemeMode, HTMLButtonElement | null>>
  >({});
  const heatScrollRef = useRef<HTMLDivElement | null>(null);
  const heatCellRefs = useRef<Map<string, SVGRectElement>>(new Map());
  const chartContainerRef = useRef<HTMLDivElement | null>(null);

  const uid = useId();
  const titleId = `${uid}-title`;
  const statsTabId = `${uid}-tab-stats`;
  const prefsTabId = `${uid}-tab-prefs`;
  const statsPanelId = `${uid}-panel-stats`;
  const prefsPanelId = `${uid}-panel-prefs`;
  const areaGradId = `${uid}-cum-area`;
  const autoPlayLabelId = `${uid}-autoplay-label`;
  const autoPlayDescId = `${uid}-autoplay-desc`;

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setActiveTab("stats");
      setHoveredHeatDate(null);
      setSelectedHeatDate(null);
      setHoveredTrendIdx(null);
      setSelectedTrendIdx(null);
    }
    wasOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    setHoveredTrendIdx(null);
    setSelectedTrendIdx(null);
  }, [trendRange, chartType]);

  // Build 26-week Monday-aligned heatmap grid ending with the latest week in stats.days.
  const heatmap = useMemo(() => {
    const rawDays = stats?.days ?? [];
    if (rawDays.length === 0) {
      return {
        columns: [] as (HeatCell | null)[][],
        monthLabels: [] as HeatMonthLabel[],
        cellMap: new Map<string, HeatCell>(),
        startIdx: 0,
        endIdx: 0,
        latestDate: null as string | null,
        firstDate: null as string | null,
      };
    }

    const dayMap = new Map<string, StatsDay>();
    let endIdx = -Infinity;
    for (const day of rawDays) {
      if (!DATE_KEY_RE.test(day.date)) continue;
      dayMap.set(day.date, day);
      const idx = dateKeyToDayIndex(day.date);
      if (idx > endIdx) endIdx = idx;
    }

    if (!Number.isFinite(endIdx)) {
      return {
        columns: [] as (HeatCell | null)[][],
        monthLabels: [] as HeatMonthLabel[],
        cellMap: new Map<string, HeatCell>(),
        startIdx: 0,
        endIdx: 0,
        latestDate: null as string | null,
        firstDate: null as string | null,
      };
    }

    const endWeekMondayIdx = endIdx - dayIndexToWeekdayMon0(endIdx);
    const startIdx = endWeekMondayIdx - (HEAT_WEEKS - 1) * 7;
    const columns: (HeatCell | null)[][] = [];
    const cellMap = new Map<string, HeatCell>();

    for (let col = 0; col < HEAT_WEEKS; col++) {
      const colCells: (HeatCell | null)[] = [];
      for (let row = 0; row < 7; row++) {
        const dayIdx = startIdx + col * 7 + row;
        if (dayIdx > endIdx) {
          colCells.push(null);
          continue;
        }
        const date = dayIndexToDateKey(dayIdx);
        const cell: HeatCell = {
          col,
          row,
          dayIdx,
          date,
          data: dayMap.get(date) ?? emptyDay(date),
        };
        colCells.push(cell);
        cellMap.set(date, cell);
      }
      columns.push(colCells);
    }

    const monthLabels: HeatMonthLabel[] = [];
    for (let col = 0; col < HEAT_WEEKS; col++) {
      const colCells = columns[col];
      const firstOfMonth = colCells.find((c) => c && c.date.endsWith("-01"));
      const candidate =
        firstOfMonth ?? (col === 0 ? colCells.find(Boolean) ?? null : null);
      if (!candidate) continue;
      const x = HEAT_WEEK_LABEL_W + col * HEAT_STEP;
      const label = formatMonthLabel(candidate.date);
      if (!label) continue;
      const isFirstOfMonth = Boolean(firstOfMonth);
      const prev = monthLabels[monthLabels.length - 1];
      if (!prev) {
        monthLabels.push({ col, x, label, isFirstOfMonth });
      } else if (x - prev.x >= 32) {
        monthLabels.push({ col, x, label, isFirstOfMonth });
      } else if (isFirstOfMonth && !prev.isFirstOfMonth) {
        monthLabels[monthLabels.length - 1] = {
          col,
          x,
          label,
          isFirstOfMonth,
        };
      }
    }

    return {
      columns,
      monthLabels,
      cellMap,
      startIdx,
      endIdx,
      latestDate: dayIndexToDateKey(endIdx),
      firstDate: dayIndexToDateKey(startIdx),
    };
  }, [stats?.days]);

  // Auto-scroll heatmap container to latest week when modal opens, tab activates, or stats update.
  useEffect(() => {
    if (!open || activeTab !== "stats" || heatmap.columns.length === 0) return;
    const el = heatScrollRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollLeft = el.scrollWidth;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, activeTab, heatmap.columns.length, stats]);

  // Measure trend chart container width so SVG labels and bars render crisply across mobile/desktop.
  useEffect(() => {
    if (!open || activeTab !== "stats" || !stats) return;
    const el = chartContainerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const next = Math.round(el.clientWidth);
      if (next > 0) {
        setChartWidth(Math.max(260, Math.min(620, next)));
      }
    };

    updateWidth();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, activeTab, stats, chartType, trendRange]);

  const activeHeatDate =
    (hoveredHeatDate && heatmap.cellMap.has(hoveredHeatDate)
      ? hoveredHeatDate
      : null) ??
    (selectedHeatDate && heatmap.cellMap.has(selectedHeatDate)
      ? selectedHeatDate
      : null) ??
    heatmap.latestDate;
  const activeHeatCell = activeHeatDate
    ? heatmap.cellMap.get(activeHeatDate) ?? null
    : null;
  const rovingHeatDate =
    (selectedHeatDate && heatmap.cellMap.has(selectedHeatDate)
      ? selectedHeatDate
      : null) ?? heatmap.latestDate;

  const handleHeatKeyDown = useCallback(
    (e: ReactKeyboardEvent<SVGRectElement>, cell: HeatCell) => {
      let nextIdx: number | null = null;
      if (e.key === "ArrowLeft") nextIdx = cell.dayIdx - 7;
      else if (e.key === "ArrowRight") nextIdx = cell.dayIdx + 7;
      else if (e.key === "ArrowUp") nextIdx = cell.dayIdx - 1;
      else if (e.key === "ArrowDown") nextIdx = cell.dayIdx + 1;
      else if (e.key === "Home") nextIdx = heatmap.startIdx;
      else if (e.key === "End") nextIdx = heatmap.endIdx;
      else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setSelectedHeatDate(cell.date);
        setHoveredHeatDate(null);
        return;
      }

      if (nextIdx === null) return;
      e.preventDefault();
      if (nextIdx < heatmap.startIdx || nextIdx > heatmap.endIdx) return;
      const targetDate = dayIndexToDateKey(nextIdx);
      if (!heatmap.cellMap.has(targetDate)) return;
      setSelectedHeatDate(targetDate);
      setHoveredHeatDate(null);
      const node = heatCellRefs.current.get(targetDate);
      if (node) {
        node.focus();
        if (typeof node.scrollIntoView === "function") {
          node.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      }
    },
    [heatmap.cellMap, heatmap.endIdx, heatmap.startIdx],
  );

  const handleTabKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const idx = MODAL_TABS.findIndex((t) => t.id === activeTab);
    let nextIdx = idx;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % MODAL_TABS.length;
    else if (e.key === "ArrowLeft")
      nextIdx = (idx - 1 + MODAL_TABS.length) % MODAL_TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = MODAL_TABS.length - 1;
    else return;

    e.preventDefault();
    const target = MODAL_TABS[nextIdx].id;
    setActiveTab(target);
    tabRefs.current[target]?.focus();
  };

  const handleThemeRadioKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const idx = THEME_OPTIONS.findIndex((t) => t.id === themeMode);
    let nextIdx = idx;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIdx = (idx + 1) % THEME_OPTIONS.length;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIdx = (idx - 1 + THEME_OPTIONS.length) % THEME_OPTIONS.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = THEME_OPTIONS.length - 1;
    } else {
      return;
    }

    e.preventDefault();
    const target = THEME_OPTIONS[nextIdx].id;
    onSetThemeMode(target);
    themeRadioRefs.current[target]?.focus();
  };

  const trend = useMemo(() => {
    const allDays = stats?.days ?? [];
    let series: StatsDay[];
    if (trendRange === "all") {
      const firstDate = stats?.firstStudyDate;
      if (!firstDate) {
        series = [];
      } else {
        const startIdx = allDays.findIndex((d) => d.date >= firstDate);
        series = startIdx >= 0 ? allDays.slice(startIdx) : allDays;
      }
    } else {
      series = allDays.slice(-trendRange);
    }
    let sumNew = 0;
    let sumReview = 0;
    let sumDurationSec = 0;
    let maxDailyCount = 0;
    let maxCumulative = 0;
    let maxDurationMin = 0;

    for (const day of series) {
      sumNew += day.newCount;
      sumReview += day.reviewCount;
      sumDurationSec += day.durationSec;
      if (day.count > maxDailyCount) maxDailyCount = day.count;
      if (day.cumulativeCount > maxCumulative) {
        maxCumulative = day.cumulativeCount;
      }
      const mins = day.durationSec / 60;
      if (mins > maxDurationMin) maxDurationMin = mins;
    }

    const firstCum = series.length > 0 ? series[0].cumulativeCount : 0;
    const lastCum =
      series.length > 0 ? series[series.length - 1].cumulativeCount : 0;
    const startBaseCum =
      series.length > 0
        ? Math.max(0, firstCum - Math.max(0, series[0].newCount))
        : 0;
    const netGain = Math.max(0, lastCum - startBaseCum);

    return {
      series,
      sumNew,
      sumReview,
      sumDurationSec,
      maxDailyCount,
      maxCumulative,
      maxDurationMin,
      firstCum,
      lastCum,
      startBaseCum,
      netGain,
    };
  }, [stats?.days, stats?.firstStudyDate, trendRange]);

  const activeTrendIdx =
    trend.series.length === 0
      ? null
      : hoveredTrendIdx !== null && hoveredTrendIdx < trend.series.length
        ? hoveredTrendIdx
        : selectedTrendIdx !== null && selectedTrendIdx < trend.series.length
          ? selectedTrendIdx
          : trend.series.length - 1;
  const activeTrendDay =
    activeTrendIdx !== null ? trend.series[activeTrendIdx] ?? null : null;

  const plotW = Math.max(140, chartWidth - CHART_PAD_L - CHART_PAD_R);
  const plotH = CHART_HEIGHT - CHART_PAD_T - CHART_PAD_B;
  const seriesLen = trend.series.length;

  const showFullDates =
    trendRange === "all" ||
    (trend.series.length >= 2 &&
      trend.series[0].date.slice(0, 4) !==
        trend.series[trend.series.length - 1].date.slice(0, 4));
  const rangeLabel = trendRange === "all" ? "全部时间" : `近 ${trendRange} 天`;

  const chartHasData =
    seriesLen > 0 &&
    (chartType === "daily"
      ? trend.maxDailyCount > 0
      : chartType === "cumulative"
        ? trend.maxCumulative > 0
        : trend.sumDurationSec > 0);

  const yMax =
    chartType === "daily"
      ? niceAxisMax(trend.maxDailyCount, 4)
      : chartType === "cumulative"
        ? niceAxisMax(trend.maxCumulative, 4)
        : niceAxisMax(trend.maxDurationMin, 10);

  const xAxisTickIndices = useMemo(() => {
    if (seriesLen === 0) return [] as number[];
    if (seriesLen === 1) return [0];
    const minLabelW = showFullDates ? 86 : 58;
    const maxLabels = Math.max(2, Math.floor(plotW / minLabelW));
    const step = Math.max(1, Math.ceil((seriesLen - 1) / (maxLabels - 1)));
    const indices: number[] = [];
    for (let i = 0; i < seriesLen; i += step) {
      indices.push(i);
    }
    if (indices[indices.length - 1] !== seriesLen - 1) {
      const lastX =
        chartType === "cumulative"
          ? CHART_PAD_L + plotW
          : CHART_PAD_L + ((seriesLen - 0.5) / seriesLen) * plotW;
      const prevIdx = indices[indices.length - 1];
      const prevX =
        chartType === "cumulative"
          ? CHART_PAD_L + (prevIdx / (seriesLen - 1)) * plotW
          : CHART_PAD_L + ((prevIdx + 0.5) / seriesLen) * plotW;
      if (lastX - prevX < (showFullDates ? 68 : 40)) {
        indices[indices.length - 1] = seriesLen - 1;
      } else {
        indices.push(seriesLen - 1);
      }
    }
    return indices;
  }, [chartType, plotW, seriesLen, showFullDates]);

  const pointIndexFromPointer = (
    e: ReactPointerEvent<SVGSVGElement>,
  ): number | null => {
    if (seriesLen === 0) return null;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const svgX = ((e.clientX - rect.left) / rect.width) * chartWidth;
    const relX = svgX - CHART_PAD_L;
    if (chartType === "cumulative") {
      if (seriesLen === 1) return 0;
      const ratio = Math.max(0, Math.min(1, relX / plotW));
      return Math.round(ratio * (seriesLen - 1));
    }
    const idx = Math.floor((relX / plotW) * seriesLen);
    return Math.max(0, Math.min(seriesLen - 1, idx));
  };

  const handleChartKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!chartHasData || seriesLen === 0) return;
    const cur = activeTrendIdx ?? seriesLen - 1;
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = Math.max(0, cur - 1);
    else if (e.key === "ArrowRight") next = Math.min(seriesLen - 1, cur + 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = seriesLen - 1;
    if (next === null) return;
    e.preventDefault();
    setHoveredTrendIdx(null);
    setSelectedTrendIdx(next);
  };

  if (!open) return null;

  const yTicks = [0, yMax / 2, yMax];
  const slotW = seriesLen > 0 ? plotW / seriesLen : plotW;
  const barGap =
    seriesLen <= 14
      ? Math.min(8, slotW * 0.28)
      : seriesLen <= 30
        ? Math.min(4, slotW * 0.24)
        : seriesLen <= 90
          ? Math.max(0.8, slotW * 0.18)
          : Math.max(0.2, slotW * 0.16);
  const barW =
    seriesLen > 90
      ? Math.max(0.5, slotW - barGap)
      : Math.max(1.5, slotW - barGap);
  const barRadius = barW >= 6 ? 2.5 : barW >= 3 ? 1.5 : 0;

  const getPointX = (idx: number): number => {
    if (seriesLen <= 1) return CHART_PAD_L + plotW / 2;
    return CHART_PAD_L + (idx / (seriesLen - 1)) * plotW;
  };
  const getCumY = (val: number): number =>
    CHART_PAD_T + plotH - (Math.max(0, val) / yMax) * plotH;

  const linePath =
    chartType === "cumulative" && chartHasData
      ? trend.series
          .map(
            (d, i) =>
              `${i === 0 ? "M" : "L"} ${getPointX(i).toFixed(2)} ${getCumY(d.cumulativeCount).toFixed(2)}`,
          )
          .join(" ")
      : "";
  const areaPath =
    chartType === "cumulative" && chartHasData && seriesLen > 1
      ? `${linePath} L ${getPointX(seriesLen - 1).toFixed(2)} ${(CHART_PAD_T + plotH).toFixed(2)} L ${getPointX(0).toFixed(2)} ${(CHART_PAD_T + plotH).toFixed(2)} Z`
      : "";

  const metricCards = stats
    ? [
        {
          label: "今日已学",
          value: String(stats.todayDone),
          sub: `新学 ${stats.todayNew} · 复习 ${stats.todayReview}`,
          tone: "text-[var(--accent)]",
        },
        {
          label: "今日专注",
          value: formatDurationCompact(stats.todayDurationSec),
          sub: "活跃计时 · 04:00 换日",
          tone: "text-[var(--fg)]",
        },
        {
          label: "待复习",
          value: String(stats.globalDueCount),
          sub: `复习队列 ${stats.totalLearning} 词`,
          tone:
            stats.globalDueCount > 0 ? "text-[var(--fem)]" : "text-[var(--fg)]",
        },
        {
          label: "连续学习",
          value: `${stats.streakDays} 天`,
          sub: `累计打卡 ${stats.totalStudyDays} 天`,
          tone: "text-[var(--fg)]",
        },
        {
          label: "累计已学",
          value: String(stats.totalStudied),
          sub: `已掌握 ${stats.totalMastered} · 复习 ${stats.totalReviewActions} 次`,
          tone: "text-[var(--fg)]",
        },
        {
          label: "累计专注",
          value: formatDurationCompact(stats.totalDurationSec),
          sub: "有效交互时长累计",
          tone: "text-[var(--fg)]",
        },
      ]
    : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        className="fixed inset-0 bg-[rgba(14,17,23,0.48)] anim-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-[660px] max-h-[calc(100dvh-1.5rem)] sm:max-h-[88dvh] bg-[var(--surface)] border border-[var(--border)] rounded-[14px] shadow-[var(--shadow-lg)] flex flex-col overflow-hidden anim-panel-in">
        {/* Header with embedded accessible tablist */}
        <div className="shrink-0 px-5 pt-4 border-b border-[var(--border)] bg-[var(--surface)]">
          <div className="flex items-center justify-between gap-3">
            <h2
              id={titleId}
              className="text-[18px] font-semibold text-[var(--fg)] tracking-[-0.01em]"
            >
              统计与偏好
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭统计与偏好"
              className="w-9 h-9 rounded-[8px] inline-flex items-center justify-center text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] cursor-pointer transition-[background-color,color] duration-150"
            >
              <X className="w-4 h-4" strokeWidth={1.8} />
            </button>
          </div>

          <div
            role="tablist"
            aria-label="统计与偏好页签"
            onKeyDown={handleTabKeyDown}
            className="flex items-center gap-5 mt-2.5 -mb-px"
          >
            {MODAL_TABS.map((tab) => {
              const selected = activeTab === tab.id;
              const isStats = tab.id === "stats";
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  id={isStats ? statsTabId : prefsTabId}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={isStats ? statsPanelId : prefsPanelId}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 pb-2.5 pt-1 text-[14px] font-medium border-b-2 cursor-pointer transition-[color,border-color] duration-150 whitespace-nowrap ${
                    selected
                      ? "border-[var(--accent)] text-[var(--accent)]"
                      : "border-transparent text-[var(--muted)] hover:text-[var(--fg)]"
                  }`}
                >
                  {isStats ? (
                    <BarChart3 className="w-4 h-4" strokeWidth={1.8} />
                  ) : (
                    <SlidersHorizontal className="w-4 h-4" strokeWidth={1.8} />
                  )}
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto mots-scroll px-5 py-5">
          {activeTab === "stats" ? (
            <div
              id={statsPanelId}
              role="tabpanel"
              aria-labelledby={statsTabId}
              className="space-y-5"
            >
              {loading && !stats ? (
                <div className="py-12 flex items-center justify-center gap-2 text-[var(--muted)]">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                  <span className="text-[15px]">正在读取学习记录</span>
                </div>
              ) : error && !stats ? (
                <div className="py-10 text-center">
                  <p className="text-[15px] text-[var(--danger)]">{error}</p>
                  <button
                    type="button"
                    onClick={onRetry}
                    className="mt-3 h-9 px-3.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-[13px] font-medium text-[var(--fg)] cursor-pointer transition-[background-color] duration-150"
                  >
                    重试
                  </button>
                </div>
              ) : !stats ? (
                <div className="py-10 text-center rounded-[10px] border border-dashed border-[var(--border)] bg-[var(--bg)] px-4">
                  <p className="text-[14px] text-[var(--muted)]">
                    暂无学习统计记录，开始背词后这里会逐步生成你的学习档案。
                  </p>
                </div>
              ) : (
                <>
                  {error && (
                    <div
                      className="flex items-center justify-between gap-3 rounded-[8px] border bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger)]"
                      style={{
                        borderColor:
                          "color-mix(in srgb, var(--danger) 30%, transparent)",
                      }}
                    >
                      <span className="min-w-0">刷新统计失败：{error}</span>
                      <button
                        type="button"
                        onClick={onRetry}
                        className="shrink-0 h-7 px-2.5 rounded-[6px] border bg-[var(--surface)] text-[12px] font-medium text-[var(--danger)] cursor-pointer hover:bg-[var(--danger-soft)] transition-[background-color] duration-150"
                        style={{
                          borderColor:
                            "color-mix(in srgb, var(--danger) 40%, transparent)",
                        }}
                      >
                        重试
                      </button>
                    </div>
                  )}

                  {/* 6 Overview metric cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {metricCards.map((card) => (
                      <div
                        key={card.label}
                        className="rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 sm:px-3.5 sm:py-3 flex flex-col justify-between min-w-0"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[12.5px] font-medium text-[var(--muted)]">
                            {card.label}
                          </span>
                        </div>
                        <div
                          className={`mt-1 text-[20px] sm:text-[22px] font-semibold leading-tight tabular-nums ${card.tone}`}
                        >
                          {card.value}
                        </div>
                        <div className="mt-1 text-[12px] text-[var(--muted)] leading-snug tabular-nums break-words">
                          {card.sub}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* 26-week Seine-blue SVG heatmap */}
                  <section className="rounded-[12px] border border-[var(--border)] bg-[var(--bg)] p-3.5 sm:p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 mb-2.5">
                      <div className="flex items-center gap-2 shrink-0">
                        <h3 className="text-[14px] font-semibold text-[var(--fg)]">
                          近 26 周学习热力
                        </h3>
                        {loading && (
                          <Loader2
                            className="w-3.5 h-3.5 animate-spin text-[var(--muted)]"
                            aria-label="正在刷新"
                          />
                        )}
                      </div>
                      <div
                        className="text-[12px] text-[var(--muted)] tabular-nums leading-snug"
                        aria-live="polite"
                      >
                        {activeHeatCell
                          ? formatHeatReadout(activeHeatCell.data)
                          : "悬停或点击格子查看当日详情"}
                      </div>
                    </div>

                    {heatmap.columns.length > 0 ? (
                      <>
                        <div
                          ref={heatScrollRef}
                          className="overflow-x-auto mots-scroll pb-1.5"
                          onMouseLeave={() => setHoveredHeatDate(null)}
                        >
                          <svg
                            width={HEAT_SVG_W}
                            height={HEAT_SVG_H}
                            viewBox={`0 0 ${HEAT_SVG_W} ${HEAT_SVG_H}`}
                            role="group"
                            aria-label="近 26 周每日学习热力图，可使用方向键切换日期"
                            className="block select-none"
                          >
                            {/* Month axis */}
                            {heatmap.monthLabels.map((m) => (
                              <text
                                key={`${m.col}-${m.label}`}
                                x={m.x}
                                y={12}
                                fontSize={11}
                                fill="var(--muted)"
                                className="tabular-nums"
                              >
                                {m.label}
                              </text>
                            ))}

                            {/* Weekday axis (Mon/Wed/Fri/Sun) */}
                            {HEAT_WEEK_TICKS.map((w) => (
                              <text
                                key={w.row}
                                x={0}
                                y={
                                  HEAT_MONTH_LABEL_H +
                                  w.row * HEAT_STEP +
                                  HEAT_CELL / 2
                                }
                                fontSize={11}
                                fill="var(--muted)"
                                dominantBaseline="central"
                              >
                                {w.label}
                              </text>
                            ))}

                            {/* Day cells */}
                            {heatmap.columns.map((colCells, colIdx) =>
                              colCells.map((cell) => {
                                if (!cell) return null;
                                const x =
                                  HEAT_WEEK_LABEL_W + colIdx * HEAT_STEP;
                                const y =
                                  HEAT_MONTH_LABEL_H + cell.row * HEAT_STEP;
                                const isRoving = rovingHeatDate === cell.date;
                                const isSelected =
                                  activeHeatCell?.date === cell.date;
                                return (
                                  <rect
                                    key={cell.date}
                                    ref={(el) => {
                                      if (el) {
                                        heatCellRefs.current.set(cell.date, el);
                                      } else {
                                        heatCellRefs.current.delete(cell.date);
                                      }
                                    }}
                                    x={x}
                                    y={y}
                                    width={HEAT_CELL}
                                    height={HEAT_CELL}
                                    rx={3}
                                    fill={heatColor(cell.data.count)}
                                    tabIndex={isRoving ? 0 : -1}
                                    role="button"
                                    aria-label={formatHeatReadout(cell.data)}
                                    aria-pressed={isSelected}
                                    onMouseEnter={() =>
                                      setHoveredHeatDate(cell.date)
                                    }
                                    onFocus={() =>
                                      setSelectedHeatDate(cell.date)
                                    }
                                    onClick={() => {
                                      setSelectedHeatDate(cell.date);
                                      setHoveredHeatDate(null);
                                    }}
                                    onKeyDown={(e) =>
                                      handleHeatKeyDown(e, cell)
                                    }
                                    className="cursor-pointer outline-none"
                                  >
                                    <title>{formatHeatReadout(cell.data)}</title>
                                  </rect>
                                );
                              }),
                            )}

                            {/* Active stroke rendered on top so neighbor cells never clip it */}
                            {activeHeatCell && (
                              <rect
                                pointerEvents="none"
                                x={
                                  HEAT_WEEK_LABEL_W +
                                  activeHeatCell.col * HEAT_STEP -
                                  0.75
                                }
                                y={
                                  HEAT_MONTH_LABEL_H +
                                  activeHeatCell.row * HEAT_STEP -
                                  0.75
                                }
                                width={HEAT_CELL + 1.5}
                                height={HEAT_CELL + 1.5}
                                rx={3.5}
                                fill="none"
                                stroke="var(--fg)"
                                strokeWidth={1.75}
                              />
                            )}
                          </svg>
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--muted)]">
                          <span className="tabular-nums">
                            {heatmap.firstDate && heatmap.latestDate
                              ? `${formatMonthDay(heatmap.firstDate)} – ${formatMonthDay(heatmap.latestDate)}`
                              : "按 04:00 换日"}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span>少</span>
                            {HEAT_LEGEND_ITEMS.map((item) => (
                              <span
                                key={item.val}
                                title={item.title}
                                className="w-3 h-3 rounded-[2.5px]"
                                style={{ backgroundColor: heatColor(item.val) }}
                                aria-hidden="true"
                              />
                            ))}
                            <span>多</span>
                          </div>
                        </div>
                      </>
                    ) : (
                      <p className="py-4 text-[13px] text-[var(--muted)]">
                        暂无近半年学习记录。
                      </p>
                    )}
                  </section>

                  {/* Interactive learning trend chart */}
                  <section className="rounded-[12px] border border-[var(--border)] bg-[var(--bg)] p-3.5 sm:p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div
                        role="group"
                        aria-label="趋势图指标类型"
                        className="inline-flex items-center p-0.5 rounded-[8px] bg-[var(--surface-subtle)] border border-[var(--border)]"
                      >
                        {CHART_TYPES.map((opt) => {
                          const active = chartType === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setChartType(opt.id)}
                              className={`h-7 px-2.5 rounded-[6px] text-[12.5px] font-medium cursor-pointer whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 ${
                                active
                                  ? "bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow-sm)]"
                                  : "text-[var(--muted)] hover:text-[var(--fg)]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>

                      <div
                        role="group"
                        aria-label="趋势图时间范围"
                        className="inline-flex items-center p-0.5 rounded-[8px] bg-[var(--surface-subtle)] border border-[var(--border)]"
                      >
                        {TREND_RANGES.map((range) => {
                          const active = trendRange === range;
                          return (
                            <button
                              key={range}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setTrendRange(range)}
                              className={`h-7 px-2.5 rounded-[6px] text-[12.5px] font-medium tabular-nums cursor-pointer whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 ${
                                active
                                  ? "bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow-sm)]"
                                  : "text-[var(--muted)] hover:text-[var(--fg)]"
                              }`}
                            >
                              {range === "all" ? "全部" : `${range}天`}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Info readout & legend bar */}
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 min-h-[20px] text-[12px] tabular-nums">
                      <div className="text-[var(--fg)]" aria-live="polite">
                        {chartHasData && activeTrendDay ? (
                          chartType === "daily" ? (
                            <>
                              <span className="font-medium">
                                {showFullDates
                                  ? activeTrendDay.date
                                  : formatMonthDay(activeTrendDay.date)}
                              </span>
                              <span className="text-[var(--muted)]">
                                {` · 已学 ${activeTrendDay.count} 词（新学 ${activeTrendDay.newCount} · 复习 ${activeTrendDay.reviewCount}）`}
                              </span>
                            </>
                          ) : chartType === "cumulative" ? (
                            <>
                              <span className="font-medium">
                                {showFullDates
                                  ? activeTrendDay.date
                                  : formatMonthDay(activeTrendDay.date)}
                              </span>
                              <span className="text-[var(--muted)]">
                                {` · 累计 ${activeTrendDay.cumulativeCount} 词`}
                              </span>
                            </>
                          ) : (
                            <>
                              <span className="font-medium">
                                {showFullDates
                                  ? activeTrendDay.date
                                  : formatMonthDay(activeTrendDay.date)}
                              </span>
                              <span className="text-[var(--muted)]">
                                {` · 专注 ${formatDurationCompact(activeTrendDay.durationSec)}`}
                              </span>
                            </>
                          )
                        ) : (
                          <span className="text-[var(--muted)]">
                            {rangeLabel}趋势
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--muted)]">
                        {chartType === "daily" ? (
                          <>
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-[2px] inline-block"
                                style={{ backgroundColor: "var(--accent)" }}
                                aria-hidden="true"
                              />
                              新学 {trend.sumNew}
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-[2px] inline-block"
                                style={{
                                  backgroundColor: "var(--chart-review)",
                                }}
                                aria-hidden="true"
                              />
                              复习 {trend.sumReview}
                            </span>
                          </>
                        ) : chartType === "cumulative" ? (
                          <span>
                            {trend.startBaseCum} → {trend.lastCum} 词（净增 +
                            {trend.netGain} 词）
                          </span>
                        ) : (
                          <span>
                            区间共 {formatDurationCompact(trend.sumDurationSec)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Chart canvas */}
                    <div
                      ref={chartContainerRef}
                      tabIndex={chartHasData ? 0 : -1}
                      role="group"
                      aria-label={`${rangeLabel}${
                        chartType === "daily"
                          ? "每日词数"
                          : chartType === "cumulative"
                            ? "累计词数曲线"
                            : "每日专注时长"
                      }，可使用左右方向键切换日期`}
                      onKeyDown={handleChartKeyDown}
                      className="w-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] rounded-[8px]"
                    >
                      {!chartHasData ? (
                        <div className="h-[156px] flex items-center justify-center rounded-[8px] border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 text-center">
                          <p className="text-[13px] text-[var(--muted)]">
                            {chartType === "daily"
                              ? `${rangeLabel}暂无学习词数记录，完成一次评分后这里会自动更新。`
                              : chartType === "cumulative"
                                ? `${rangeLabel}暂无累计学习记录。`
                                : `${rangeLabel}暂无专注时长记录。`}
                          </p>
                        </div>
                      ) : (
                        <svg
                          width="100%"
                          height={CHART_HEIGHT}
                          viewBox={`0 0 ${chartWidth} ${CHART_HEIGHT}`}
                          className="block select-none touch-pan-y cursor-crosshair"
                          onPointerMove={(e) => {
                            const idx = pointIndexFromPointer(e);
                            if (idx !== null) setHoveredTrendIdx(idx);
                          }}
                          onPointerLeave={() => setHoveredTrendIdx(null)}
                          onPointerDown={(e) => {
                            const idx = pointIndexFromPointer(e);
                            if (idx !== null) {
                              setSelectedTrendIdx(idx);
                              setHoveredTrendIdx(null);
                            }
                          }}
                        >
                          <defs>
                            <linearGradient
                              id={areaGradId}
                              x1="0"
                              y1="0"
                              x2="0"
                              y2="1"
                            >
                              <stop
                                offset="0%"
                                stopColor="var(--accent)"
                                stopOpacity="0.24"
                              />
                              <stop
                                offset="100%"
                                stopColor="var(--accent)"
                                stopOpacity="0.02"
                              />
                            </linearGradient>
                          </defs>

                          {/* Horizontal gridlines + Y labels */}
                          {yTicks.map((tick, idx) => {
                            const y =
                              CHART_PAD_T + plotH - (tick / yMax) * plotH;
                            const label =
                              chartType === "duration"
                                ? formatDurationMinutes(tick * 60)
                                : String(Math.round(tick));
                            return (
                              <g key={`${tick}-${idx}`}>
                                <line
                                  x1={CHART_PAD_L}
                                  y1={y}
                                  x2={CHART_PAD_L + plotW}
                                  y2={y}
                                  stroke="var(--border)"
                                  strokeDasharray={idx === 0 ? undefined : "3 3"}
                                  strokeWidth={1}
                                />
                                <text
                                  x={CHART_PAD_L - 6}
                                  y={y}
                                  textAnchor="end"
                                  dominantBaseline="central"
                                  fontSize={11}
                                  fill="var(--muted)"
                                  className="tabular-nums"
                                >
                                  {label}
                                </text>
                              </g>
                            );
                          })}

                          {/* Daily stacked bars */}
                          {chartType === "daily" && (
                            <>
                              {activeTrendIdx !== null && (
                                <rect
                                  x={CHART_PAD_L + activeTrendIdx * slotW}
                                  y={CHART_PAD_T}
                                  width={slotW}
                                  height={plotH}
                                  rx={3}
                                  fill="var(--accent-soft)"
                                />
                              )}
                              {trend.series.map((d, i) => {
                                if (d.count <= 0) return null;
                                const x =
                                  CHART_PAD_L +
                                  i * slotW +
                                  (slotW - barW) / 2;
                                const totalH = Math.min(
                                  plotH,
                                  Math.max(2, (d.count / yMax) * plotH),
                                );
                                const newH =
                                  d.newCount > 0
                                    ? (d.newCount / d.count) * totalH
                                    : 0;
                                const revH = Math.max(0, totalH - newH);
                                const baseY = CHART_PAD_T + plotH;
                                const newTopY = baseY - newH;
                                const totalTopY = baseY - totalH;
                                const isActive = activeTrendIdx === i;

                                return (
                                  <g
                                    key={d.date}
                                    opacity={
                                      activeTrendIdx === null || isActive
                                        ? 1
                                        : 0.78
                                    }
                                  >
                                    {newH > 0 &&
                                      (revH > 0.2 ? (
                                        <rect
                                          x={x}
                                          y={newTopY}
                                          width={barW}
                                          height={newH}
                                          fill="var(--accent)"
                                        />
                                      ) : (
                                        <path
                                          d={roundedTopRectPath(
                                            x,
                                            newTopY,
                                            barW,
                                            newH,
                                            barRadius,
                                          )}
                                          fill="var(--accent)"
                                        />
                                      ))}
                                    {revH > 0.2 && (
                                      <path
                                        d={roundedTopRectPath(
                                          x,
                                          totalTopY,
                                          barW,
                                          revH,
                                          barRadius,
                                        )}
                                        fill="var(--chart-review)"
                                      />
                                    )}
                                  </g>
                                );
                              })}
                            </>
                          )}

                          {/* Cumulative area + line */}
                          {chartType === "cumulative" && (
                            <>
                              {areaPath && (
                                <path d={areaPath} fill={`url(#${areaGradId})`} />
                              )}
                              {linePath && (
                                <path
                                  d={linePath}
                                  fill="none"
                                  stroke="var(--accent)"
                                  strokeWidth={2}
                                  strokeLinejoin="round"
                                  strokeLinecap="round"
                                />
                              )}
                              {activeTrendIdx !== null && activeTrendDay && (
                                <>
                                  <line
                                    x1={getPointX(activeTrendIdx)}
                                    y1={CHART_PAD_T}
                                    x2={getPointX(activeTrendIdx)}
                                    y2={CHART_PAD_T + plotH}
                                    stroke="var(--border-strong)"
                                    strokeDasharray="3 3"
                                    strokeWidth={1}
                                  />
                                  <circle
                                    cx={getPointX(activeTrendIdx)}
                                    cy={getCumY(activeTrendDay.cumulativeCount)}
                                    r={6}
                                    fill="var(--accent-soft)"
                                  />
                                  <circle
                                    cx={getPointX(activeTrendIdx)}
                                    cy={getCumY(activeTrendDay.cumulativeCount)}
                                    r={3.5}
                                    fill="var(--surface)"
                                    stroke="var(--accent)"
                                    strokeWidth={2}
                                  />
                                </>
                              )}
                            </>
                          )}

                          {/* Duration bar chart */}
                          {chartType === "duration" && (
                            <>
                              {activeTrendIdx !== null && (
                                <rect
                                  x={CHART_PAD_L + activeTrendIdx * slotW}
                                  y={CHART_PAD_T}
                                  width={slotW}
                                  height={plotH}
                                  rx={3}
                                  fill="var(--accent-soft)"
                                />
                              )}
                              {trend.series.map((d, i) => {
                                const mins = d.durationSec / 60;
                                if (mins <= 0) return null;
                                const x =
                                  CHART_PAD_L +
                                  i * slotW +
                                  (slotW - barW) / 2;
                                const h = Math.min(
                                  plotH,
                                  Math.max(2, (mins / yMax) * plotH),
                                );
                                const y = CHART_PAD_T + plotH - h;
                                const isActive = activeTrendIdx === i;
                                return (
                                  <path
                                    key={d.date}
                                    d={roundedTopRectPath(
                                      x,
                                      y,
                                      barW,
                                      h,
                                      barRadius,
                                    )}
                                    fill="var(--accent)"
                                    opacity={
                                      activeTrendIdx === null || isActive
                                        ? 1
                                        : 0.78
                                    }
                                  />
                                );
                              })}
                            </>
                          )}

                          {/* X-axis date ticks */}
                          {xAxisTickIndices.map((idx, pos) => {
                            const day = trend.series[idx];
                            if (!day) return null;
                            const x =
                              chartType === "cumulative"
                                ? getPointX(idx)
                                : CHART_PAD_L + idx * slotW + slotW / 2;
                            const isFirst = pos === 0;
                            const isLast = pos === xAxisTickIndices.length - 1;
                            const edgeAnchorThreshold = showFullDates ? 34 : 18;
                            const anchor =
                              xAxisTickIndices.length === 1
                                ? "middle"
                                : isFirst && x - CHART_PAD_L < edgeAnchorThreshold
                                  ? "start"
                                  : isLast &&
                                      CHART_PAD_L + plotW - x <
                                        edgeAnchorThreshold
                                    ? "end"
                                    : "middle";
                            return (
                              <text
                                key={`${day.date}-${idx}`}
                                x={x}
                                y={CHART_HEIGHT - 8}
                                textAnchor={anchor}
                                fontSize={11}
                                fill="var(--muted)"
                                className="tabular-nums"
                              >
                                {showFullDates
                                  ? day.date
                                  : formatAxisDate(day.date)}
                              </text>
                            );
                          })}
                        </svg>
                      )}
                    </div>
                  </section>
                </>
              )}
            </div>
          ) : (
            <div
              id={prefsPanelId}
              role="tabpanel"
              aria-labelledby={prefsTabId}
              className="space-y-6"
            >
              {/* Preferences */}
              <section className="space-y-4">
                <h3 className="text-[15px] font-semibold text-[var(--fg)]">
                  学习与外观
                </h3>

                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div
                      id={autoPlayLabelId}
                      className="text-[15px] text-[var(--fg)]"
                    >
                      切词自动播音
                    </div>
                    <div
                      id={autoPlayDescId}
                      className="text-[13px] text-[var(--muted)]"
                    >
                      切换词条或进入下一张闪卡时自动朗读
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoPlay}
                    aria-labelledby={autoPlayLabelId}
                    aria-describedby={autoPlayDescId}
                    onClick={onToggleAutoPlay}
                    className={`relative w-11 h-6 rounded-full cursor-pointer transition-[background-color] duration-150 shrink-0 ${
                      autoPlay
                        ? "bg-[var(--accent)]"
                        : "bg-[var(--border-strong)]"
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-[var(--surface)] shadow-[var(--shadow-sm)] transition-[transform] duration-150 ${
                        autoPlay ? "translate-x-[22px]" : "translate-x-[2px]"
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-[15px] text-[var(--fg)]">外观主题</div>
                  <div
                    role="radiogroup"
                    aria-label="外观主题"
                    onKeyDown={handleThemeRadioKeyDown}
                    className="inline-flex items-center p-0.5 rounded-[8px] bg-[var(--surface-subtle)] border border-[var(--border)]"
                  >
                    {THEME_OPTIONS.map((opt) => {
                      const checked = themeMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          ref={(el) => {
                            themeRadioRefs.current[opt.id] = el;
                          }}
                          type="button"
                          role="radio"
                          aria-checked={checked}
                          tabIndex={checked ? 0 : -1}
                          onClick={() => onSetThemeMode(opt.id)}
                          className={`h-7 px-2.5 rounded-[6px] text-[13px] font-medium cursor-pointer transition-[background-color,color,box-shadow] duration-150 whitespace-nowrap ${
                            checked
                              ? "bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow-sm)]"
                              : "text-[var(--muted)] hover:text-[var(--fg)]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Keyboard shortcuts */}
              <section className="pt-5 border-t border-[var(--border)]">
                <h3 className="text-[15px] font-semibold text-[var(--fg)] mb-2.5">
                  键盘快捷键
                </h3>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 divide-y sm:divide-y-0 divide-[var(--border)]">
                  {SHORTCUTS.map((sc, idx) => (
                    <div
                      key={sc.keys}
                      className={`flex items-center justify-between gap-3 py-2 sm:border-b sm:border-[var(--border)] ${
                        idx === SHORTCUTS.length - 1
                          ? "border-b-0 sm:border-b-0"
                          : ""
                      }`}
                    >
                      <dt className="text-[13px] text-[var(--muted)]">
                        {sc.desc}
                      </dt>
                      <dd className="m-0 shrink-0">
                        <kbd className="inline-block px-2 py-0.5 rounded-[5px] bg-[var(--surface-subtle)] border border-[var(--border)] text-[13px] font-medium text-[var(--fg)]">
                          {sc.keys}
                        </kbd>
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>

              {/* Open-source attribution */}
              <section className="pt-5 border-t border-[var(--border)] space-y-1.5 text-[13px] text-[var(--muted)]">
                <h3 className="text-[15px] font-semibold text-[var(--fg)] mb-2">
                  开源数据署名
                </h3>
                <p>
                  法语词汇、例句与录音来源：
                  <a
                    href="https://github.com/bonorca/the-only-french-deck"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[var(--accent)] hover:underline underline-offset-4"
                  >
                    bonorca/the-only-french-deck
                  </a>
                  （CC BY-NC-SA 4.0）。
                </p>
                <p>
                  词汇插画来源：
                  <a
                    href="https://github.com/designfuchen/word-atlas"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[var(--accent)] hover:underline underline-offset-4"
                  >
                    designfuchen/word-atlas
                  </a>
                  （CC BY 4.0）。
                </p>
              </section>
            </div>
          )}
        </div>

        {/* Footer with iOS safe-area bottom inset */}
        <div className="shrink-0 px-5 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] border-t border-[var(--border)] flex items-center justify-between bg-[var(--surface)]">
          <button
            type="button"
            onClick={onLogout}
            className="h-9 px-3.5 rounded-[8px] text-[15px] font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] inline-flex items-center gap-1.5 cursor-pointer transition-[background-color] duration-150"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.8} />
            退出登录
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-[15px] font-medium text-[var(--fg)] cursor-pointer transition-[background-color] duration-150"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
