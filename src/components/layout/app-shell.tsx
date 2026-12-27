"use client";

import {
  Archive,
  Bell,
  Building2,
  Cable,
  CalendarDays,
  CheckCheck,
  ChevronDown,
  ClipboardCheck,
  ClipboardList,
  Database,
  FileBarChart,
  FileClock,
  Goal,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelRightClose,
  Route,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  UserRound,
  Users,
  BriefcaseBusiness,
  X,
} from "lucide-react";
import { useApplicationSeasons, useSeasonsManagementDecision } from "@/features/seasons/application-provider";
import { canManageSeasons } from "@/features/seasons/data-source";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useData } from "@/data/providers/data-provider";
import {
  getDashboardContentGate,
  useDashboardCoreState,
} from "@/data/providers/dashboard-core-state";
import { formatArabicDate, getWeekLabel } from "@/lib/date-utils";
import { getNotificationHref } from "@/lib/notification-routing";
import { cn, initials } from "@/lib/utils";
import { useGoalApprovalAccess, useGoalApprovalDecision } from "@/data/providers/goal-approval-access";
import { canAccessRoute, getDefaultRouteForUser } from "@/lib/permissions";
import {
  getWorkspaceRestorationPhase,
  WorkspaceRestorationScreen,
} from "@/features/auth/workspace-restoration";
import { Card, CardContent } from "@/components/ui";
import { ROLE_LABELS } from "@/types";

type NavItem = {
  label: string;
  href: string;
  icon: typeof LayoutDashboard;
  exact?: boolean;
};

const deletionAuditNav: NavItem = {
  label: "سجلات الحذف",
  href: "/deletion-logs",
  icon: FileClock,
};

const mainNav: NavItem[] = [
  { label: "لوحة الإدارة", href: "/dashboard", icon: LayoutDashboard, exact: true },
  { label: "لوحة القسم", href: "/department", icon: Building2 },
  { label: "الأهداف", href: "/goals", icon: Goal },
  { label: "المهام الأسبوعية", href: "/weekly", icon: CalendarDays },
  { label: "جميع المهام", href: "/tasks", icon: ClipboardList },
  { label: "التقويم", href: "/calendar", icon: CalendarDays },
  { label: "التقارير", href: "/reports", icon: FileBarChart },
  { label: "الأرشيف", href: "/archive", icon: Archive },
];

const adminNav: NavItem[] = [
  { label: "إدارة المستخدمين", href: "/admin/users", icon: Users },
  { label: "الأقسام والهيكل", href: "/admin/departments", icon: Building2 },
  { label: "إعدادات النظام", href: "/admin/settings", icon: Settings },
  { label: "حدود الأهداف", href: "/admin/goal-limits", icon: SlidersHorizontal },
  { label: "إعداد النظام", href: "/admin/setup", icon: ShieldCheck },
  { label: "حالة قاعدة البيانات", href: "/admin/database", icon: Database },
  { label: "التكاملات", href: "/admin/integrations", icon: Cable },
];

const platformNav: NavItem[] = [
  { label: "إدارة المنصة", href: "/platform", icon: ShieldCheck, exact: true },
  { label: "إدارة المستخدمين", href: "/admin/users", icon: Users },
  { label: "الموارد البشرية", href: "/hr", icon: BriefcaseBusiness },
  deletionAuditNav,
];

const userAdminNav: NavItem[] = [
  { label: "إدارة المستخدمين", href: "/admin/users", icon: Users, exact: true },
  { label: "الأقسام والهيكل", href: "/admin/departments", icon: Building2 },
  { label: "حدود الأهداف", href: "/admin/goal-limits", icon: SlidersHorizontal },
  { label: "الملف الشخصي", href: "/profile", icon: UserRound },
];

const hrNav: NavItem[] = [
  { label: "الموارد البشرية", href: "/hr", icon: BriefcaseBusiness, exact: true },
  { label: "الملف الشخصي", href: "/profile", icon: UserRound },
];

const employeeNav: NavItem[] = [
  { label: "لوحتي", href: "/employee", icon: LayoutDashboard, exact: true },
  { label: "مهامي", href: "/my-tasks", icon: ClipboardList },
  { label: "تقويم مهامي", href: "/calendar", icon: CalendarDays },
  { label: "الملف الشخصي", href: "/profile", icon: UserRound },
];

const supervisorExecutionNav: NavItem = {
  label: "مهامي",
  href: "/my-tasks",
  icon: ClipboardList,
};

const goalApprovalNav: NavItem = {
  label: "اعتماد الأهداف",
  href: "/goal-approvals",
  icon: ClipboardCheck,
};

const taskApprovalNav: NavItem = {
  label: "اعتماد المهام",
  href: "/task-approvals",
  icon: ClipboardCheck,
};

const taskRoutingNav: NavItem = {
  label: "توجيه المهام",
  href: "/task-routing",
  icon: Route,
};

const titleMap: Record<string, string> = {
  dashboard: "لوحة الإدارة العامة",
  seasons: "إدارة المواسم",
  department: "لوحة القسم",
  goals: "الأهداف",
  weekly: "المهام الأسبوعية",
  "meeting-outputs": "مخرجات الاجتماعات",
  tasks: "جميع المهام",
  calendar: "التقويم",
  reports: "التقارير",
  archive: "الأرشيف",
  profile: "الملف الشخصي",
  employee: "لوحة الموظف",
  "my-tasks": "مهامي",
  "goal-approvals": "اعتماد الأهداف",
  "task-approvals": "اعتماد المهام",
  "task-routing": "توجيه المهام المشتركة",
  "deletion-logs": "سجلات الحذف",
  users: "إدارة المستخدمين",
  departments: "إدارة الأقسام",
  settings: "إعدادات النظام",
  "goal-limits": "إعدادات حدود الأهداف",
  setup: "إعداد وتشغيل النظام",
  database: "حالة الاتصال",
  integrations: "التكاملات المستقبلية",
  platform: "إدارة المنصة",
  hr: "الموارد البشرية",
};

function notificationTone(type: string) {
  if (["goal_rejected", "task_rejected"].includes(type)) {
    return { card: "border-red-200 bg-red-50/70 hover:bg-red-50", icon: "bg-red-100 text-red-700", dot: "bg-red-500" };
  }
  if (["goal_changes_requested", "task_changes_requested", "task_returned_internal", "task_routing_submitted", "task_reminder"].includes(type)) {
    return { card: "border-amber-200 bg-amber-50/70 hover:bg-amber-50", icon: "bg-amber-100 text-amber-700", dot: "bg-amber-500" };
  }
  if (["goal_approved", "task_approved", "task_internal_activated", "task_completed"].includes(type)) {
    return { card: "border-emerald-200 bg-emerald-50/70 hover:bg-emerald-50", icon: "bg-emerald-100 text-emerald-700", dot: "bg-emerald-500" };
  }
  if (["task_routed_external", "task_routed_direct", "task_mentioned"].includes(type)) {
    return { card: "border-violet-200 bg-violet-50/70 hover:bg-violet-50", icon: "bg-violet-100 text-violet-700", dot: "bg-violet-500" };
  }
  return { card: "border-blue-100 bg-blue-50/55 hover:bg-blue-50", icon: "bg-blue-100 text-[#2F80ED]", dot: "bg-[#2F80ED]" };
}

async function playNotificationChime(): Promise<void> {
  const AudioContextConstructor = window.AudioContext ??
    (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextConstructor) return;
  const context = new AudioContextConstructor();
  try {
    if (context.state === "suspended") await context.resume();
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.34);
    gain.connect(context.destination);

    for (const [frequency, delay] of [[740, 0], [988, 0.13]] as const) {
      const oscillator = context.createOscillator();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, context.currentTime + delay);
      oscillator.connect(gain);
      oscillator.start(context.currentTime + delay);
      oscillator.stop(context.currentTime + delay + 0.18);
    }
    window.setTimeout(() => void context.close(), 500);
  } catch {
    void context.close();
  }
}

function SidebarLink({ item, pathname, onNavigate }: { item: NavItem; pathname: string; onNavigate: () => void }) {
  const active = item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
  const Icon = item.icon;
  return (
    <Link
      className={cn(
        "focus-ring group flex h-10 items-center gap-3 rounded-xl px-3 text-[13px] font-bold transition",
        active ? "bg-white text-[#123F5D] shadow-sm" : "text-white/65 hover:bg-white/[0.07] hover:text-white",
      )}
      href={item.href}
      onClick={onNavigate}
    >
      <Icon className={cn("h-4.5 w-4.5 shrink-0", active ? "text-[#2F80ED]" : "text-white/45 group-hover:text-white/75")} />
      <span className="truncate">{item.label}</span>
      {active ? <span className="mr-auto h-1.5 w-1.5 rounded-full bg-[#2F80ED]" /> : null}
    </Link>
  );
}

function SeasonsSidebarLink({ pathname, onNavigate }: { pathname: string; onNavigate: () => void }) {
  const seasons = useApplicationSeasons();
  if (!seasons || !canManageSeasons(seasons.scope)) return null;
  return <SidebarLink item={{ label: "إدارة المواسم", href: "/seasons", icon: CalendarDays }} pathname={pathname} onNavigate={onNavigate}/>;
}

export function AppShell({ children, title }: { children: React.ReactNode; title?: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const dashboardCoreState = useDashboardCoreState();
  const canShowGoalApprovals = useGoalApprovalAccess();
  const goalDecision = useGoalApprovalDecision();
  const {
    sessionAccess,
    isAuthenticated,
    isLoading: initialLoading,
    isHydrated: fullSnapshotReady,
    error: dataError,
    logout,
    settings,
    departments,
    notifications,
    unreadNotificationCount,
    notificationLoadStatus,
    notificationLoadError,
    retryNotifications,
    markNotificationRead,
    markAllNotificationsRead,
    activeSupportSession,
  } = useData();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [sidebarCompact, setSidebarCompact] = useState(false);
  const [sessionRestoreActive, setSessionRestoreActive] = useState(initialLoading);
  const notificationMenuRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const pendingNotificationReadsRef = useRef(new Set<string>());
  const latestNotificationIdRef = useRef<string | null>(null);
  const notificationSoundReadyRef = useRef(false);
  const notificationReady = notificationLoadStatus === "ready";
  const notificationPending =
    notificationLoadStatus === "idle" || notificationLoadStatus === "pending";
  const notificationFailed = notificationLoadStatus === "error";

  const seasonsDecision = useSeasonsManagementDecision();
  const seasonsRuntime = useApplicationSeasons();
  const seasonsPending = pathname === "/seasons" &&
    (seasonsDecision === null || (seasonsDecision && !seasonsRuntime));
  const currentUser = sessionAccess.user;
  const sessionAllowed = sessionAccess.status === "allowed" && isAuthenticated && !!currentUser;
  let redirect: string | null = null;
  if (sessionAccess.status === "unauthenticated" || sessionAccess.status === "denied") {
    redirect = "/login";
  } else if (sessionAllowed && !seasonsPending) {
    if (!canAccessRoute(currentUser, pathname, seasonsDecision === true)) redirect = getDefaultRouteForUser(currentUser);
    else if (currentUser.role === "department_supervisor" && pathname === "/dashboard") redirect = "/department";
    else if (currentUser.role === "management" && (/\/(new|edit)$/.test(pathname) || pathname.includes("/edit/"))) {
      redirect = pathname.startsWith("/tasks") ? "/tasks" : "/goals";
    }
  }
  const approvalRoute = pathname === "/goal-approvals";
  const routeAllowed = sessionAllowed && !seasonsPending && !redirect && (!approvalRoute || canShowGoalApprovals);
  const goalDenied = sessionAllowed && approvalRoute && goalDecision.status === "denied";
  const checkingWorkspace = pathname === "/department" && dashboardCoreState.checkingSupervisorWorkspace;
  const pageKey = pathname.split("/").filter(Boolean).at(-1) ?? "dashboard";
  const planningTitle = currentUser?.role === "management" ? "خطط الأقسام" : "وضع الخطة";
  const pageTitle = title ?? (pathname === "/plan-setup" ? planningTitle : undefined) ?? titleMap[pageKey] ?? titleMap[pathname.split("/")[1] ?? "dashboard"] ?? "الرئيسية";
  const systemName = settings.systemName?.trim() || "مُنجز";

  useLayoutEffect(() => {
    document.title = routeAllowed && !checkingWorkspace ? `${pageTitle} | ${systemName}` : "مُنجز";
    return () => { document.title = "مُنجز"; };
  }, [pageTitle, routeAllowed, systemName, checkingWorkspace]);

  useEffect(() => {
    if (!notificationReady) return;
    const latestNotification = [...notifications].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    )[0];
    const latestId = latestNotification?.id ?? null;
    if (!notificationSoundReadyRef.current) {
      notificationSoundReadyRef.current = true;
      latestNotificationIdRef.current = latestId;
      return;
    }
    if (latestId && latestId !== latestNotificationIdRef.current && !latestNotification?.readAt) {
      void playNotificationChime();
    }
    latestNotificationIdRef.current = latestId;
  }, [notificationReady, notifications]);

  useEffect(() => {
    const pendingForSession = new Set<string>();
    pendingNotificationReadsRef.current = pendingForSession;
    latestNotificationIdRef.current = null;
    notificationSoundReadyRef.current = false;
    return () => pendingForSession.clear();
  }, [currentUser?.id, currentUser?.role, currentUser?.departmentId, currentUser?.isActive]);

  const supervisorDepartment = useMemo(
    () => departments.find((department) => department.id === currentUser?.departmentId),
    [currentUser?.departmentId, departments],
  );

  useEffect(() => {
    if (redirect) router.replace(redirect);
  }, [redirect, router]);

  const contentGate = currentUser
    ? getDashboardContentGate({
        currentUser,
        pathname,
        dashboardCore: dashboardCoreState,
        fullSnapshotReady,
        fullSnapshotError: dataError,
      })
    : null;
  const restorationPhase = getWorkspaceRestorationPhase({
    active: sessionRestoreActive,
    authLoading: initialLoading,
    isAuthenticated,
    currentUserId: currentUser?.id ?? null,
    contentGate,
  });

  if (sessionRestoreActive && restorationPhase === "ready") {
    setSessionRestoreActive(false);
  }

  useEffect(() => {
    if (!notificationOpen && !userOpen) return;

    function closeOpenMenusOnOutsidePress(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (notificationOpen && !notificationMenuRef.current?.contains(target)) {
        setNotificationOpen(false);
      }
      if (userOpen && !userMenuRef.current?.contains(target)) {
        setUserOpen(false);
      }
    }

    function closeOpenMenusOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setNotificationOpen(false);
      setUserOpen(false);
    }

    document.addEventListener("pointerdown", closeOpenMenusOnOutsidePress);
    document.addEventListener("keydown", closeOpenMenusOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOpenMenusOnOutsidePress);
      document.removeEventListener("keydown", closeOpenMenusOnEscape);
    };
  }, [notificationOpen, userOpen]);

  if (redirect) return null;
  if (!routeAllowed && !goalDenied) {
    return <WorkspaceRestorationScreen
      failed={sessionAccess.status === "error" || (sessionAllowed && goalDecision.status === "error")}
      systemName={systemName}
      onRetry={sessionAllowed && approvalRoute ? () => goalDecision.retry?.() : sessionAccess.retry}
    />;
  }
  if (restorationPhase !== "ready" && !goalDenied) {
    return (
      <WorkspaceRestorationScreen
        failed={restorationPhase === "restore-error"}
        onRetry={() => {
          if (contentGate?.source === "dashboard-core") {
            dashboardCoreState.retry();
          } else {
            window.location.reload();
          }
        }}
        systemName={systemName}
      />
    );
  }

  if (initialLoading || !isAuthenticated || !currentUser) {
    return null;
  }

  if (!contentGate) {
    return null;
  }
  const dashboardCoreLoadingLabel = currentUser.role === "management"
    ? "جارٍ تحميل لوحة الإدارة"
    : currentUser.role === "department_supervisor"
      ? "جارٍ تحميل لوحة القسم"
      : currentUser.role === "employee"
        ? "جارٍ تحميل لوحة الموظف"
        : "جارٍ تحميل بيانات لوحة البداية";

  const roleLabel = currentUser.role === "department_supervisor"
    ? `مشرف ${supervisorDepartment?.name ?? "القسم"}`
    : ROLE_LABELS[currentUser.role];
  const roleMainNav = currentUser.role === "super_admin"
    ? activeSupportSession ? mainNav : []
    : currentUser.role === "admin"
      ? userAdminNav
      : currentUser.role === "hr"
        ? hrNav
        : currentUser.role === "employee"
      ? employeeNav
      : currentUser.role === "department_supervisor"
      ? mainNav
          .filter((item) => item.href !== "/dashboard")
          .flatMap((item) => item.href === "/department" ? [item, supervisorExecutionNav] : [item])
          .map((item) =>
            item.href === "/reports"
              ? { ...item, href: "/reports/department", label: "تقرير القسم" }
              : item,
          )
      : currentUser.role === "management"
        ? [...mainNav, deletionAuditNav]
        : mainNav;
  const planningNav = canAccessRoute(currentUser, "/plan-setup")
    ? roleMainNav.flatMap(item => item.href === "/weekly" ? [{ label: planningTitle, href: "/plan-setup", icon: CalendarDays }, item] : [item])
    : roleMainNav;
  const meetingNav = canAccessRoute(currentUser, "/meeting-outputs")
    ? planningNav.flatMap(item => item.href === "/weekly" ? [item, { label: "مخرجات الاجتماعات", href: "/meeting-outputs", icon: ClipboardList }] : [item])
    : planningNav;
  const visibleMainNav = canShowGoalApprovals
    ? [...meetingNav.slice(0, 1), goalApprovalNav, ...meetingNav.slice(1)]
    : meetingNav;
  const navigationWithTaskApprovals = (currentUser.role === "super_admin" && Boolean(activeSupportSession)) || currentUser.role === "department_supervisor"
    ? visibleMainNav.flatMap((item, index) => index === 0 ? [item, taskApprovalNav] : [item])
    : visibleMainNav;
  const navigation = (currentUser.role === "super_admin" && Boolean(activeSupportSession)) || currentUser.role === "management"
    ? navigationWithTaskApprovals.flatMap((item, index) => index === 0 ? [item, taskRoutingNav] : [item])
    : navigationWithTaskApprovals;

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-[78px] items-center gap-3 border-b border-white/10 px-5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/10 ring-1 ring-white/15">
          <Target className="h-5 w-5 text-[#70B0FF]" />
        </span>
        {!sidebarCompact ? (
          <div className="min-w-0">
            <p className="truncate text-xl font-black text-white">{settings.systemName}</p>
            <p className="truncate text-[9px] text-white/45">متابعة أهداف ومهام الأقسام</p>
          </div>
        ) : null}
        <button
          aria-label="إغلاق القائمة"
          className="focus-ring mr-auto rounded-lg p-2 text-white/60 hover:bg-white/10 lg:hidden"
          onClick={() => setMobileOpen(false)}
          type="button"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="hide-scrollbar flex-1 space-y-6 overflow-y-auto px-3 py-5" aria-label="التنقل الرئيسي">
        <div>
          {!sidebarCompact ? <p className="mb-2 px-3 text-[9px] font-bold tracking-wider text-white/30">مساحة العمل</p> : null}
          <div className="space-y-1">
            {currentUser.role === "super_admin" ? platformNav.map((item) => (
              <SidebarLink key={item.href} item={item} pathname={pathname} onNavigate={() => setMobileOpen(false)} />
            )) : null}
            {(checkingWorkspace ? navigation.filter(item => item.href === "/tasks") : navigation).map((item) => (
              <SidebarLink key={item.href} item={item} pathname={pathname} onNavigate={() => setMobileOpen(false)} />
            ))}
            {!checkingWorkspace && <SeasonsSidebarLink pathname={pathname} onNavigate={() => setMobileOpen(false)}/>}
          </div>
        </div>

        {currentUser.role === "super_admin" ? (
          <div>
            {!sidebarCompact ? <p className="mb-2 px-3 text-[9px] font-bold tracking-wider text-white/30">إدارة النظام</p> : null}
            <div className="space-y-1">
              {adminNav.filter((item) => item.href !== "/admin/users").map((item) => (
                <SidebarLink key={item.href} item={item} pathname={pathname} onNavigate={() => setMobileOpen(false)} />
              ))}
            </div>
          </div>
        ) : null}
      </nav>

    </div>
  );

  return (
    <div className="min-h-screen bg-[#F6F8FB]">
      {mobileOpen ? (
        <button
          aria-label="إغلاق القائمة الجانبية"
          className="fixed inset-0 z-40 bg-slate-950/35 backdrop-blur-[2px] lg:hidden"
          onClick={() => setMobileOpen(false)}
          type="button"
        />
      ) : null}

      <aside
        className={cn(
          "fixed inset-y-0 right-0 z-50 w-[276px] bg-[#123F5D] shadow-2xl transition-transform duration-300 lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "translate-x-full",
          sidebarCompact && "lg:w-[82px]",
        )}
      >
        {sidebar}
      </aside>

      <div className={cn("min-h-screen lg:mr-[276px] lg:transition-[margin] lg:duration-300", sidebarCompact && "lg:mr-[82px]")}>
        <header data-app-header className="sticky top-0 z-30 flex h-[78px] items-center border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur-xl sm:px-6 lg:px-8">
          <button
            aria-label="فتح القائمة"
            className="focus-ring ml-3 rounded-xl border border-slate-200 p-2.5 text-[#123F5D] lg:hidden"
            onClick={() => setMobileOpen(true)}
            type="button"
          >
            <Menu className="h-5 w-5" />
          </button>
          <button
            aria-label="تصغير القائمة"
            className="focus-ring ml-4 hidden rounded-xl border border-slate-200 p-2.5 text-slate-500 hover:bg-slate-50 lg:block"
            onClick={() => setSidebarCompact((value) => !value)}
            type="button"
          >
            <PanelRightClose className={cn("h-4.5 w-4.5 transition-transform", sidebarCompact && "rotate-180")} />
          </button>

          <div className="min-w-0">
            <p className="truncate text-sm font-black text-[#123F5D] sm:text-base">{routeAllowed && !checkingWorkspace ? pageTitle : systemName}</p>
            <p className="mt-0.5 hidden text-[10px] text-slate-400 sm:block">{getWeekLabel(new Date())}</p>
          </div>

          {!checkingWorkspace && <div className="mr-auto flex items-center gap-2 sm:gap-3">
            {activeSupportSession ? (
              <Link
                className="hidden items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-[10px] font-black text-amber-800 ring-1 ring-amber-200 sm:inline-flex"
                href="/platform"
                title={`سبب الدخول: ${activeSupportSession.reason}`}
              >
                <ShieldCheck className="h-3.5 w-3.5" /> وضع الدعم نشط
              </Link>
            ) : null}
            <span className="hidden rounded-lg bg-slate-50 px-3 py-2 text-[10px] font-bold text-slate-500 xl:inline-flex">
              {formatArabicDate(new Date(), "EEEE، d MMMM")}
            </span>
            <div className="relative" ref={notificationMenuRef}>
              <button
                aria-expanded={notificationOpen}
                aria-label={notificationReady
                  ? `الإشعارات${unreadNotificationCount ? `، ${unreadNotificationCount} غير مقروءة` : ""}`
                  : notificationFailed
                    ? "الإشعارات، تعذر التحميل"
                    : "الإشعارات، جارٍ التحميل"}
                className="focus-ring relative rounded-xl border border-slate-200 p-2.5 text-slate-500 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-50"
                disabled={notificationPending}
                onClick={() => {
                  setNotificationOpen((value) => !value);
                  setUserOpen(false);
                }}
                title={notificationFailed ? "تعذر تحميل الإشعارات — اضغط لإعادة المحاولة" : "الإشعارات"}
                type="button"
              >
                <Bell className="h-4.5 w-4.5" />
                {notificationReady && unreadNotificationCount ? (
                  <span className="absolute -left-1.5 -top-1.5 grid min-h-5 min-w-5 place-items-center rounded-full bg-[#D64545] px-1 text-[8px] font-black text-white ring-2 ring-white">
                    {unreadNotificationCount > 99 ? "+99" : unreadNotificationCount}
                  </span>
                ) : null}
              </button>

              {notificationOpen ? (
                <div className="absolute left-0 top-[calc(100%+8px)] z-50 w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                    <div>
                      <p className="text-xs font-black text-[#123F5D]">الإشعارات</p>
                      <p className="mt-0.5 text-[9px] text-slate-400">
                        {notificationReady
                          ? `${unreadNotificationCount} غير مقروءة`
                          : notificationFailed
                            ? "تعذر تحميل الإشعارات"
                            : "جارٍ تحميل الإشعارات"}
                      </p>
                    </div>
                    {notificationReady && unreadNotificationCount ? (
                      <button
                        className="focus-ring inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[9px] font-bold text-[#2F80ED] hover:bg-blue-50"
                        onClick={() => { void Promise.resolve(markAllNotificationsRead()).catch(() => undefined); }}
                        type="button"
                      >
                        <CheckCheck className="h-3.5 w-3.5" /> تحديد الكل كمقروء
                      </button>
                    ) : null}
                  </div>
                  <div className="max-h-[420px] overflow-y-auto p-2">
                    {notificationFailed ? (
                      <div className="px-4 py-8 text-center">
                        <Bell className="mx-auto h-6 w-6 text-rose-300" />
                        <p className="mt-3 text-xs font-bold text-slate-600">
                          تعذر تحميل الإشعارات
                        </p>
                        <p className="mt-1 text-[9px] leading-5 text-slate-400">
                          {notificationLoadError ?? "تحقق من الاتصال ثم أعد المحاولة."}
                        </p>
                        <button
                          className="focus-ring mt-4 rounded-lg bg-[#EAF3FF] px-3 py-2 text-[9px] font-black text-[#2F80ED] hover:bg-blue-100"
                          onClick={retryNotifications}
                          type="button"
                        >
                          إعادة المحاولة
                        </button>
                      </div>
                    ) : !notificationReady ? (
                      <div aria-label="جارٍ تحميل الإشعارات" className="space-y-2 p-2">
                        {[0, 1, 2].map((item) => (
                          <div className="h-16 animate-pulse rounded-xl bg-slate-100" key={item} />
                        ))}
                      </div>
                    ) : notifications.length ? notifications.slice(0, 10).map((notification) => {
                      const tone = notificationTone(notification.type);
                      const notificationHref = getNotificationHref(notification);
                      return <Link
                        key={notification.id}
                        className={cn(
                          "focus-ring mb-1 block rounded-xl border p-3 transition last:mb-0",
                          notification.readAt
                            ? "border-transparent bg-white hover:bg-slate-50"
                            : tone.card,
                        )}
                        href={notificationHref}
                        onClick={(event) => {
                          setNotificationOpen(false);
                          if (notification.readAt) return;

                          event.preventDefault();
                          if (pendingNotificationReadsRef.current.has(notification.id)) return;
                          const pendingForSession = pendingNotificationReadsRef.current;
                          pendingForSession.add(notification.id);
                          void (async () => {
                            try {
                              await Promise.resolve(markNotificationRead(notification.id));
                            } catch {
                              // The provider exposes the operation error; navigation remains available.
                            } finally {
                              // A read from the previous session must not navigate the new one.
                              if (pendingForSession.delete(notification.id)) router.push(notificationHref);
                            }
                          })();
                        }}
                      >
                        <div className="flex items-start gap-3">
                          <span className={cn("mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg", tone.icon)}>
                            <Bell className="h-4 w-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2">
                              <span className="truncate text-[11px] font-black text-[#123F5D]">{notification.title}</span>
                              {!notification.readAt ? <span className={cn("h-2 w-2 shrink-0 rounded-full", tone.dot)} /> : null}
                            </span>
                            <span className="mt-1 block line-clamp-2 text-[9px] leading-5 text-slate-500">{notification.message}</span>
                            <span className="mt-1.5 block text-[8px] text-slate-400">{formatArabicDate(notification.createdAt, "d MMM، HH:mm")}</span>
                          </span>
                        </div>
                      </Link>;
                    }) : (
                      <div className="px-4 py-10 text-center">
                        <Bell className="mx-auto h-6 w-6 text-slate-300" />
                        <p className="mt-3 text-xs font-bold text-slate-500">لا توجد إشعارات بعد</p>
                        <p className="mt-1 text-[9px] text-slate-400">ستظهر هنا تحديثات اعتماد الأهداف والمهام.</p>
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="relative" ref={userMenuRef}>
              <button
                aria-expanded={userOpen}
                aria-label="قائمة المستخدم"
                className="focus-ring flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-1.5 pl-2.5 text-right hover:bg-slate-50"
                onClick={() => {
                  setUserOpen((value) => !value);
                  setNotificationOpen(false);
                }}
                type="button"
              >
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EAF3FF] text-[10px] font-black text-[#2F80ED]">
                  {initials(currentUser.fullName)}
                </span>
                <span className="hidden max-w-28 sm:block">
                  <span className="block truncate text-[11px] font-black text-[#123F5D]">{currentUser.fullName}</span>
                  <span className="block truncate text-[8px] text-slate-400">{roleLabel}</span>
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              </button>
              {userOpen ? (
                <div className="absolute left-0 top-[calc(100%+8px)] w-52 overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                  <Link className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50" href="/profile" onClick={() => setUserOpen(false)}>
                    <UserRound className="h-4 w-4" /> الملف الشخصي
                  </Link>
                  <button className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50" type="button">
                    <HelpCircle className="h-4 w-4" /> المساعدة
                  </button>
                  <div className="my-1 h-px bg-slate-100" />
                  <button
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-xs font-bold text-[#D64545] hover:bg-red-50"
                    onClick={async () => {
                      try {
                        await logout();
                        router.replace("/login");
                      } catch {
                        router.replace("/login");
                      }
                    }}
                    type="button"
                  >
                    <LogOut className="h-4 w-4" /> تسجيل الخروج
                  </button>
                </div>
              ) : null}
            </div>
          </div>}
        </header>

        <main className="page-enter mx-auto w-full max-w-[1700px] p-4 sm:p-6 lg:p-8">
          {goalDenied ? (
            <Card>
              <CardContent className="py-20 text-center">
                <ShieldCheck className="mx-auto h-11 w-11 text-slate-300" />
                <h1 className="mt-4 text-lg font-black text-[#123F5D]">لا تملك صلاحية اعتماد الأهداف</h1>
                <p className="mt-2 text-sm text-slate-500">يحدد مدير النظام جهة الاعتماد من إعدادات النظام.</p>
              </CardContent>
            </Card>
          ) : contentGate.status === "ready" ? children : contentGate.status === "error" ? (
            <div className="mx-auto mt-10 max-w-xl rounded-2xl border border-red-100 bg-white p-8 text-center shadow-sm">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-red-50 text-[#D64545]">
                <Database className="h-5 w-5" />
              </span>
              <h1 className="mt-4 text-lg font-black text-[#123F5D]">
                {contentGate.source === "supervisor-list" ? "تعذّر التحقق من صلاحية قائمة المهام" : contentGate.source === "dashboard-core"
                  ? "تعذر تحميل بيانات لوحة البداية"
                  : "تعذر تحميل بيانات مساحة العمل"}
              </h1>
              <p className="mt-2 text-xs leading-6 text-slate-500">
                ما زال حسابك مسجلًا بأمان. تحقق من الاتصال ثم أعد المحاولة.
              </p>
              <button
                className="focus-ring mt-5 rounded-xl bg-[#123F5D] px-5 py-2.5 text-xs font-black text-white hover:bg-[#0d334d]"
                onClick={() => {
                  if (contentGate.source === "supervisor-list") {
                    dashboardCoreState.supervisorList?.retry();
                  } else if (contentGate.source === "dashboard-core") {
                    dashboardCoreState.retry();
                  } else {
                    window.location.reload();
                  }
                }}
                type="button"
              >
                إعادة المحاولة
              </button>
            </div>
          ) : (
            <div
              aria-label={
                contentGate.source === "dashboard-core"
                  ? dashboardCoreLoadingLabel
                  : "جارٍ تحميل بيانات مساحة العمل"
              }
              className="animate-pulse space-y-5"
            >
              <div className="h-24 rounded-2xl border border-slate-100 bg-white shadow-sm" />
              {contentGate.source === "dashboard-core" ? (
                <p className="text-center text-xs font-bold text-slate-400">
                  {dashboardCoreLoadingLabel}...
                </p>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {Array.from({ length: 4 }, (_, index) => (
                  <div className="h-32 rounded-2xl border border-slate-100 bg-white shadow-sm" key={index} />
                ))}
              </div>
              <div className="h-80 rounded-2xl border border-slate-100 bg-white shadow-sm" />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
