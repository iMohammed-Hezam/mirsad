"use client";

import {
  Archive,
  Bell,
  Building2,
  Cable,
  CalendarDays,
  ChevronDown,
  ClipboardList,
  Database,
  FileBarChart,
  Goal,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelRightClose,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  UserRound,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useData } from "@/data/providers/data-provider";
import { formatArabicDate, getWeekLabel } from "@/lib/date-utils";
import { cn, initials } from "@/lib/utils";
import { canAccessRoute } from "@/lib/permissions";

type NavItem = {
  label: string;
  href: string;
  icon: typeof LayoutDashboard;
  exact?: boolean;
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

const titleMap: Record<string, string> = {
  dashboard: "لوحة الإدارة العامة",
  department: "لوحة القسم",
  goals: "الأهداف",
  weekly: "المهام الأسبوعية",
  tasks: "جميع المهام",
  calendar: "التقويم",
  reports: "التقارير",
  archive: "الأرشيف",
  profile: "الملف الشخصي",
  employee: "لوحة الموظف",
  "my-tasks": "مهامي",
  users: "إدارة المستخدمين",
  departments: "إدارة الأقسام",
  settings: "إعدادات النظام",
  "goal-limits": "إعدادات حدود الأهداف",
  setup: "إعداد وتشغيل النظام",
  database: "حالة الاتصال",
  integrations: "التكاملات المستقبلية",
};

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

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { currentUser, isAuthenticated, isLoading, logout, settings, departments } = useData();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [sidebarCompact, setSidebarCompact] = useState(false);

  const pageKey = pathname.split("/").filter(Boolean).at(-1) ?? "dashboard";
  const pageTitle = titleMap[pageKey] ?? titleMap[pathname.split("/")[1] ?? "dashboard"] ?? "مِرصد";

  const supervisorDepartment = useMemo(
    () => departments.find((department) => department.id === currentUser?.departmentId),
    [currentUser?.departmentId, departments],
  );

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated || !currentUser) {
      router.replace("/login");
      return;
    }
    if (!canAccessRoute(currentUser, pathname)) {
      router.replace(
        currentUser.role === "employee"
          ? "/employee"
          : currentUser.role === "department_supervisor"
            ? "/department"
            : "/dashboard",
      );
      return;
    }
    if (pathname.startsWith("/admin") && currentUser.role !== "admin") {
      router.replace(currentUser.role === "department_supervisor" ? "/department" : "/dashboard");
      return;
    }
    if (currentUser.role === "department_supervisor" && pathname === "/dashboard") {
      router.replace("/department");
      return;
    }
    if (
      currentUser.role === "management" &&
      (/\/(new|edit)$/.test(pathname) || pathname.includes("/edit/"))
    ) {
      router.replace(pathname.startsWith("/tasks") ? "/tasks" : "/goals");
    }
  }, [currentUser, isAuthenticated, isLoading, pathname, router]);

  if (isLoading || !isAuthenticated || !currentUser) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#F6F8FB]">
        <div className="text-center">
          <span className="mx-auto grid h-14 w-14 animate-pulse place-items-center rounded-2xl bg-[#123F5D] text-white">
            <Target className="h-7 w-7" />
          </span>
          <p className="mt-4 text-sm font-bold text-[#123F5D]">جارٍ تجهيز مساحة العمل...</p>
        </div>
      </div>
    );
  }

  const roleLabel =
    currentUser.role === "admin"
      ? "مدير النظام"
      : currentUser.role === "management"
        ? "الإدارة العامة"
        : currentUser.role === "department_supervisor"
          ? `مشرف ${supervisorDepartment?.name ?? "القسم"}`
          : "موظف";
  const visibleMainNav =
    currentUser.role === "employee"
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
      : mainNav;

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
            {visibleMainNav.map((item) => (
              <SidebarLink key={item.href} item={item} pathname={pathname} onNavigate={() => setMobileOpen(false)} />
            ))}
          </div>
        </div>

        {currentUser.role === "admin" ? (
          <div>
            {!sidebarCompact ? <p className="mb-2 px-3 text-[9px] font-bold tracking-wider text-white/30">إدارة النظام</p> : null}
            <div className="space-y-1">
              {adminNav.map((item) => (
                <SidebarLink key={item.href} item={item} pathname={pathname} onNavigate={() => setMobileOpen(false)} />
              ))}
            </div>
          </div>
        ) : null}
      </nav>

      <div className="border-t border-white/10 p-3">
        <Link
          className="focus-ring flex items-center gap-3 rounded-xl bg-white/[0.06] p-2.5 transition hover:bg-white/10"
          href="/profile"
          onClick={() => setMobileOpen(false)}
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#2F80ED] text-xs font-black text-white">
            {initials(currentUser.fullName)}
          </span>
          {!sidebarCompact ? (
            <span className="min-w-0">
              <span className="block truncate text-xs font-black text-white">{currentUser.fullName}</span>
              <span className="mt-0.5 block truncate text-[9px] text-white/45">{roleLabel}</span>
            </span>
          ) : null}
        </Link>
      </div>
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

      <div className={cn("min-h-screen transition-[margin] duration-300 lg:mr-[276px]", sidebarCompact && "lg:mr-[82px]")}>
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
            <p className="truncate text-sm font-black text-[#123F5D] sm:text-base">{pageTitle}</p>
            <p className="mt-0.5 hidden text-[10px] text-slate-400 sm:block">{getWeekLabel(new Date())}</p>
          </div>

          <div className="mr-auto flex items-center gap-2 sm:gap-3">
            <span className="hidden rounded-lg bg-slate-50 px-3 py-2 text-[10px] font-bold text-slate-500 xl:inline-flex">
              {formatArabicDate(new Date(), "EEEE، d MMMM")}
            </span>
            <button
              aria-label="الإشعارات — قريبًا"
              className="focus-ring relative rounded-xl border border-slate-200 p-2.5 text-slate-500 hover:bg-slate-50"
              title="الإشعارات ستتوفر في مرحلة لاحقة"
              type="button"
            >
              <Bell className="h-4.5 w-4.5" />
              <span className="absolute left-2 top-2 h-1.5 w-1.5 rounded-full bg-[#D99A1E] ring-2 ring-white" />
            </button>

            <div className="relative">
              <button
                aria-expanded={userOpen}
                className="focus-ring flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-1.5 pl-2.5 text-right hover:bg-slate-50"
                onClick={() => setUserOpen((value) => !value)}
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
          </div>
        </header>

        <main className="page-enter mx-auto w-full max-w-[1700px] p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
