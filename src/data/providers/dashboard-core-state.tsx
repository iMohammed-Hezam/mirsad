"use client";

import { createContext, useContext } from "react";

import type { DashboardCoreRole } from "../supabase/dashboard-core";
import type { User } from "../../types";
import { isTargetedNewTaskRoute, isTargetedTaskEditRoute, isTargetedSnapshotSuppressedRoute } from "./snapshot-route-policy";

export type DashboardCoreStatus = "idle" | "pending" | "ready" | "error";

export interface DashboardCoreState {
  enabled: boolean;
  status: DashboardCoreStatus;
  userId: string | null;
  role: DashboardCoreRole | null;
  error: string | null;
  secondaryStatus?: DashboardCoreStatus;
  secondaryError?: string | null;
  refreshRevision?: number;
  supervisorList?: { key: string | null; ready: boolean; error?: string; check: (pageIds: string[]) => Promise<void>; retry: () => void };
  supervisorFormScope?: string | null;
  hasFormWorkspace?: boolean;
  checkingSupervisorWorkspace?: boolean;
  retry: () => void;
  retrySecondary?: () => void;
}

export type DashboardContentGate = {
  source: "dashboard-core" | "full-snapshot" | "supervisor-form" | "supervisor-list";
  status: "pending" | "ready" | "error";
  error: string | null;
};

const disabledDashboardCoreState: DashboardCoreState = {
  enabled: false,
  status: "idle",
  userId: null,
  role: null,
  error: null,
  secondaryStatus: "idle",
  secondaryError: null,
  retry: () => undefined,
  retrySecondary: () => undefined,
};

const DashboardCoreStateContext = createContext<DashboardCoreState>(
  disabledDashboardCoreState,
);

export function DashboardCoreStateProvider({
  value,
  children,
}: {
  value: DashboardCoreState;
  children: React.ReactNode;
}) {
  return (
    <DashboardCoreStateContext.Provider value={value}>
      {children}
    </DashboardCoreStateContext.Provider>
  );
}

export function useDashboardCoreState(): DashboardCoreState {
  return useContext(DashboardCoreStateContext);
}

export function isDashboardCoreLandingRoute(
  user: User,
  pathname: string,
): boolean {
  return (
    (user.role === "admin" && pathname === "/admin/users") ||
    (user.role === "hr" && pathname === "/hr") ||
    (user.role === "super_admin" && pathname === "/platform") ||
    (user.role === "management" && pathname === "/dashboard") ||
    (user.role === "department_supervisor" && pathname === "/department") ||
    (user.role === "employee" && pathname === "/employee")
  );
}

export function isTargetedDashboardCoreRoute(pathname: string): boolean {
  return isTargetedSnapshotSuppressedRoute(pathname);
}

export function isSupervisorFormRoute(role: User["role"] | null, pathname: string): boolean {
  return role === "department_supervisor" && (isTargetedNewTaskRoute(pathname) || isTargetedTaskEditRoute(pathname));
}

export function getDashboardContentGate({
  currentUser,
  pathname,
  dashboardCore,
  fullSnapshotReady,
  fullSnapshotError,
}: {
  currentUser: User;
  pathname: string;
  dashboardCore: DashboardCoreState;
  fullSnapshotReady: boolean;
  fullSnapshotError: string | null;
}): DashboardContentGate {
  if (dashboardCore.enabled && currentUser.role === "department_supervisor" && pathname === "/tasks" && dashboardCore.supervisorList) {
    return dashboardCore.supervisorList.key
      ? { source: "supervisor-list", status: "ready", error: null }
      : { source: "supervisor-list", status: "error", error: "تعذّر التحقق من عضوية القسم." };
  }
  if (dashboardCore.enabled && isSupervisorFormRoute(currentUser.role, pathname)) {
    if (!currentUser.departmentId || !currentUser.departmentIds.includes(currentUser.departmentId)) {
      return { source: "supervisor-form", status: "error", error: "تعذر التحقق من عضوية القسم." };
    }
    return { source: "supervisor-form", status: dashboardCore.supervisorFormScope ? "ready" : "pending", error: null };
  }
  const useDashboardCore =
    dashboardCore.enabled && (
      isDashboardCoreLandingRoute(currentUser, pathname) ||
      isTargetedDashboardCoreRoute(pathname)
    );

  if (!useDashboardCore) {
    return fullSnapshotReady
      ? { source: "full-snapshot", status: "ready", error: null }
      : fullSnapshotError
        ? { source: "full-snapshot", status: "error", error: fullSnapshotError }
        : { source: "full-snapshot", status: "pending", error: null };
  }

  const belongsToCurrentUser =
    dashboardCore.userId === currentUser.id &&
    dashboardCore.role === currentUser.role;
  if (!belongsToCurrentUser) {
    return { source: "dashboard-core", status: "pending", error: null };
  }
  if (dashboardCore.status === "ready") {
    return { source: "dashboard-core", status: "ready", error: null };
  }
  if (dashboardCore.status === "error") {
    return {
      source: "dashboard-core",
      status: "error",
      error: dashboardCore.error,
    };
  }
  return { source: "dashboard-core", status: "pending", error: null };
}
