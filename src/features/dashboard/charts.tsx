"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3 } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { EmptyState } from "../../components/ui/empty-state";
import { cn } from "../../components/ui/utils";

export const CHART_COLORS = {
  navy: "#123F5D",
  blue: "#2F80ED",
  green: "#2E8B57",
  red: "#D64545",
  amber: "#D99A1E",
  slate: "#94A3B8",
  purple: "#7C5CE7",
} as const;

export interface ChartShellProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  height?: number;
  isEmpty?: boolean;
  emptyMessage?: string;
  action?: React.ReactNode;
}

export function ChartShell({
  title,
  description,
  children,
  className,
  contentClassName,
  height = 320,
  isEmpty = false,
  emptyMessage = "لا توجد بيانات كافية لعرض الرسم.",
  action,
}: ChartShellProps) {
  return (
    <Card className={cn("min-w-0 overflow-hidden", className)}>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div className="min-w-0">
          <CardTitle>{title}</CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </div>
        {action}
      </CardHeader>
      <CardContent className={cn("min-w-0", contentClassName)}>
        {isEmpty ? (
          <EmptyState
            compact
            title="لا توجد بيانات"
            description={emptyMessage}
            icon={<BarChart3 className="size-6" aria-hidden="true" />}
            style={{ minHeight: height }}
          />
        ) : (
          <div className="w-full" style={{ height }} dir="rtl">
            {children}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const commonTooltipProps = {
  contentStyle: {
    direction: "rtl" as const,
    border: "1px solid #E2E8F0",
    borderRadius: 12,
    boxShadow: "0 8px 24px rgba(15, 23, 42, 0.08)",
    fontFamily: "inherit",
    fontSize: 12,
  },
  labelStyle: { color: CHART_COLORS.navy, fontWeight: 700 },
  cursor: { fill: "rgba(47, 128, 237, 0.05)" },
};

const commonAxisProps = {
  axisLine: false,
  tickLine: false,
  tick: { fill: "#64748B", fontSize: 11 },
};

const commonLegendProps = {
  iconType: "circle" as const,
  iconSize: 8,
  wrapperStyle: { direction: "rtl" as const, fontSize: 12, paddingTop: 12 },
};

export interface DepartmentPerformanceData {
  department: string;
  goalAchievementRate: number;
  taskCompletionRate: number;
  onTimeRate?: number;
}

export interface DepartmentPerformanceChartProps {
  data: readonly DepartmentPerformanceData[];
  title?: React.ReactNode;
  description?: React.ReactNode;
  height?: number;
  className?: string;
  showOnTimeRate?: boolean;
}

/** مقارنة نسب تحقيق الأهداف وإنجاز المهام والالتزام بالموعد بين الأقسام. */
export function DepartmentPerformanceChart({
  data,
  title = "مقارنة أداء الأقسام",
  description = "النسب المئوية لتحقيق الأهداف وإنجاز المهام",
  height = 340,
  className,
  showOnTimeRate = true,
}: DepartmentPerformanceChartProps) {
  return (
    <ChartShell
      title={title}
      description={description}
      height={height}
      className={className}
      isEmpty={data.length === 0}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={[...data]} margin={{ top: 8, right: 0, left: 0, bottom: 6 }}>
          <CartesianGrid stroke="#E9EEF5" strokeDasharray="4 4" vertical={false} />
          <XAxis dataKey="department" {...commonAxisProps} interval={0} height={44} />
          <YAxis
            {...commonAxisProps}
            domain={[0, 100]}
            width={36}
            tickFormatter={(value: number) => `${value}%`}
          />
          <Tooltip {...commonTooltipProps} />
          <Legend {...commonLegendProps} />
          <Bar
            dataKey="goalAchievementRate"
            name="تحقيق الأهداف %"
            fill={CHART_COLORS.navy}
            radius={[5, 5, 0, 0]}
            maxBarSize={28}
          />
          <Bar
            dataKey="taskCompletionRate"
            name="إنجاز المهام %"
            fill={CHART_COLORS.blue}
            radius={[5, 5, 0, 0]}
            maxBarSize={28}
          />
          {showOnTimeRate ? (
            <Bar
              dataKey="onTimeRate"
              name="في الموعد %"
              fill={CHART_COLORS.green}
              radius={[5, 5, 0, 0]}
              maxBarSize={28}
            />
          ) : null}
        </BarChart>
      </ResponsiveContainer>
    </ChartShell>
  );
}

export interface TaskStatusData {
  status: string;
  value: number;
  color?: string;
}

export interface TaskStatusChartProps {
  data: readonly TaskStatusData[];
  title?: React.ReactNode;
  description?: React.ReactNode;
  height?: number;
  className?: string;
}

const taskStatusColors: Record<string, string> = {
  "لم تبدأ": CHART_COLORS.slate,
  "قيد التنفيذ": CHART_COLORS.blue,
  مكتملة: CHART_COLORS.green,
  متأخرة: CHART_COLORS.red,
  معلقة: CHART_COLORS.amber,
  ملغاة: "#CBD5E1",
};

/** توزيع المهام حسب الحالة في رسم دائري. */
export function TaskStatusChart({
  data,
  title = "توزيع المهام حسب الحالة",
  description = "إجمالي المهام الفعالة موزعة بحسب حالتها الحالية",
  height = 320,
  className,
}: TaskStatusChartProps) {
  const chartData = data.map((item, index) => ({
    ...item,
    fill:
      item.color ??
      taskStatusColors[item.status] ??
      Object.values(CHART_COLORS)[index % Object.values(CHART_COLORS).length],
  }));

  return (
    <ChartShell
      title={title}
      description={description}
      height={height}
      className={className}
      isEmpty={data.length === 0 || data.every((item) => item.value <= 0)}
    >
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={chartData}
            dataKey="value"
            nameKey="status"
            cx="50%"
            cy="45%"
            innerRadius="43%"
            outerRadius="70%"
            paddingAngle={2}
            stroke="#FFFFFF"
            strokeWidth={2}
          >
            {chartData.map((item) => (
              <Cell key={item.status} fill={item.fill} />
            ))}
          </Pie>
          <Tooltip {...commonTooltipProps} />
          <Legend {...commonLegendProps} verticalAlign="bottom" />
        </PieChart>
      </ResponsiveContainer>
    </ChartShell>
  );
}

export interface GoalTrendData {
  month: string;
  achievementRate: number;
  targetRate?: number;
}

export interface GoalTrendChartProps {
  data: readonly GoalTrendData[];
  title?: React.ReactNode;
  description?: React.ReactNode;
  height?: number;
  className?: string;
  showTarget?: boolean;
}

/** اتجاه نسبة إنجاز الأهداف خلال الأشهر. */
export function GoalTrendChart({
  data,
  title = "تطور إنجاز الأهداف",
  description = "اتجاه نسبة تحقيق الأهداف خلال الفترة المحددة",
  height = 320,
  className,
  showTarget = false,
}: GoalTrendChartProps) {
  return (
    <ChartShell
      title={title}
      description={description}
      height={height}
      className={className}
      isEmpty={data.length === 0}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={[...data]} margin={{ top: 12, right: 6, left: 0, bottom: 6 }}>
          <CartesianGrid stroke="#E9EEF5" strokeDasharray="4 4" vertical={false} />
          <XAxis dataKey="month" {...commonAxisProps} />
          <YAxis
            {...commonAxisProps}
            domain={[0, 100]}
            width={36}
            tickFormatter={(value: number) => `${value}%`}
          />
          <Tooltip {...commonTooltipProps} />
          <Legend {...commonLegendProps} />
          <Line
            type="monotone"
            dataKey="achievementRate"
            name="نسبة الإنجاز %"
            stroke={CHART_COLORS.blue}
            strokeWidth={3}
            dot={{ r: 4, fill: CHART_COLORS.blue, strokeWidth: 2, stroke: "#FFFFFF" }}
            activeDot={{ r: 6 }}
          />
          {showTarget ? (
            <Line
              type="monotone"
              dataKey="targetRate"
              name="المستهدف %"
              stroke={CHART_COLORS.amber}
              strokeWidth={2}
              strokeDasharray="6 5"
              dot={false}
            />
          ) : null}
        </LineChart>
      </ResponsiveContainer>
    </ChartShell>
  );
}

export interface DeadlineComplianceData {
  label: string;
  value: number;
  color?: string;
}

export interface DeadlineComplianceChartProps {
  data: readonly DeadlineComplianceData[];
  title?: React.ReactNode;
  description?: React.ReactNode;
  height?: number;
  className?: string;
}

/** مقارنة المهام المكتملة في الموعد وتلك المكتملة بعد الموعد. */
export function DeadlineComplianceChart({
  data,
  title = "الالتزام بموعد الإنجاز",
  description = "مقارنة المهام المكتملة في الموعد والمتأخرة",
  height = 300,
  className,
}: DeadlineComplianceChartProps) {
  const chartData = data.map((item, index) => ({
    ...item,
    fill:
      item.color ??
      (index === 0 ? CHART_COLORS.green : index === 1 ? CHART_COLORS.red : CHART_COLORS.amber),
  }));

  return (
    <ChartShell
      title={title}
      description={description}
      height={height}
      className={className}
      isEmpty={data.length === 0 || data.every((item) => item.value <= 0)}
    >
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={chartData}
            dataKey="value"
            nameKey="label"
            cx="50%"
            cy="45%"
            innerRadius="48%"
            outerRadius="73%"
            paddingAngle={3}
            stroke="#FFFFFF"
            strokeWidth={3}
          >
            {chartData.map((item) => (
              <Cell key={item.label} fill={item.fill} />
            ))}
          </Pie>
          <Tooltip {...commonTooltipProps} />
          <Legend {...commonLegendProps} verticalAlign="bottom" />
        </PieChart>
      </ResponsiveContainer>
    </ChartShell>
  );
}

export interface GoalsByDepartmentData {
  department: string;
  achieved: number;
  notAchieved: number;
  inProgress?: number;
}

export interface GoalsByDepartmentChartProps {
  data: readonly GoalsByDepartmentData[];
  title?: React.ReactNode;
  description?: React.ReactNode;
  height?: number;
  className?: string;
  showInProgress?: boolean;
}

/** أعداد الأهداف المحققة وغير المحققة بحسب القسم. */
export function GoalsByDepartmentChart({
  data,
  title = "حالة الأهداف حسب القسم",
  description = "عدد الأهداف المحققة وغير المحققة لكل قسم",
  height = 340,
  className,
  showInProgress = true,
}: GoalsByDepartmentChartProps) {
  return (
    <ChartShell
      title={title}
      description={description}
      height={height}
      className={className}
      isEmpty={data.length === 0}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={[...data]} margin={{ top: 8, right: 0, left: 0, bottom: 6 }}>
          <CartesianGrid stroke="#E9EEF5" strokeDasharray="4 4" vertical={false} />
          <XAxis dataKey="department" {...commonAxisProps} interval={0} height={44} />
          <YAxis {...commonAxisProps} allowDecimals={false} width={32} />
          <Tooltip {...commonTooltipProps} />
          <Legend {...commonLegendProps} />
          <Bar
            dataKey="achieved"
            name="محققة"
            stackId="goals"
            fill={CHART_COLORS.green}
            maxBarSize={42}
          />
          {showInProgress ? (
            <Bar
              dataKey="inProgress"
              name="قيد التنفيذ"
              stackId="goals"
              fill={CHART_COLORS.blue}
              maxBarSize={42}
            />
          ) : null}
          <Bar
            dataKey="notAchieved"
            name="غير محققة"
            stackId="goals"
            fill={CHART_COLORS.red}
            radius={[5, 5, 0, 0]}
            maxBarSize={42}
          />
        </BarChart>
      </ResponsiveContainer>
    </ChartShell>
  );
}

export interface DashboardChartsProps {
  departmentPerformance: readonly DepartmentPerformanceData[];
  taskStatuses: readonly TaskStatusData[];
  goalTrend: readonly GoalTrendData[];
  deadlineCompliance: readonly DeadlineComplianceData[];
  goalsByDepartment: readonly GoalsByDepartmentData[];
  className?: string;
}

/** تخطيط جاهز للرسوم الأساسية، مع بقاء كل رسم قابلًا للاستخدام منفردًا. */
export function DashboardCharts({
  departmentPerformance,
  taskStatuses,
  goalTrend,
  deadlineCompliance,
  goalsByDepartment,
  className,
}: DashboardChartsProps) {
  return (
    <div className={cn("grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-2", className)}>
      <DepartmentPerformanceChart
        data={departmentPerformance}
        className="xl:col-span-2"
      />
      <TaskStatusChart data={taskStatuses} />
      <GoalTrendChart data={goalTrend} />
      <DeadlineComplianceChart data={deadlineCompliance} />
      <GoalsByDepartmentChart data={goalsByDepartment} />
    </div>
  );
}
