"use client";

import { createContext, useContext } from "react";

import type { DashboardCoreRole } from "../supabase/dashboard-core";
import type { User } from "../../types";
import { isTargetedSnapshotSuppressedRoute } from "./snapshot-route-policy";

export type DashboardCoreStatus = "idle" | "pending" | "ready" | "error";

export interface DashboardCoreState {
  enabled: boolean;
  status: DashboardCoreStatus;
  userId: string | null;
  role: DashboardCoreRole | null;
  error: string | null;
  operationalStatus: DashboardCoreStatus;
  operationalError: string | null;
  secondaryStatus?: DashboardCoreStatus;
  secondaryError?: string | null;
  retry: () => void;
  retryOperational: () => void;
  retrySecondary?: () => void;
}

export type DashboardContentGate = {
  source:
    | "dashboard-core"
    | "supervisor-bootstrap"
    | "operational-dashboard"
    | "full-snapshot";
  status: "pending" | "ready" | "error";
  error: string | null;
};

const disabledDashboardCoreState: DashboardCoreState = {
  enabled: false,
  status: "idle",
  userId: null,
  role: null,
  error: null,
  operationalStatus: "idle",
  operationalError: null,
  secondaryStatus: "idle",
  secondaryError: null,
  retry: () => undefined,
  retryOperational: () => undefined,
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

export function getWorkspaceRestorationContentGate(
  contentGate: DashboardContentGate | null,
  dashboardCore: DashboardCoreState,
): DashboardContentGate | null {
  if (contentGate?.source !== "operational-dashboard") return contentGate;
  return {
    source: "supervisor-bootstrap",
    status: dashboardCore.status === "error"
      ? "error"
      : dashboardCore.status === "ready"
        ? "ready"
        : "pending",
    error: dashboardCore.error,
  };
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
  const belongsToCurrentUser =
    dashboardCore.userId === currentUser.id &&
    dashboardCore.role === currentUser.role;
  const supervisorTargetedRoute =
    currentUser.role === "department_supervisor" &&
    isTargetedDashboardCoreRoute(pathname);
  const supervisorOperationalRoute =
    currentUser.role === "department_supervisor" && pathname === "/department";

  if (dashboardCore.enabled && supervisorTargetedRoute) {
    if (!belongsToCurrentUser || dashboardCore.status === "idle" || dashboardCore.status === "pending") {
      return { source: "supervisor-bootstrap", status: "pending", error: null };
    }
    if (dashboardCore.status === "error") {
      return {
        source: "supervisor-bootstrap",
        status: "error",
        error: dashboardCore.error,
      };
    }
    return { source: "supervisor-bootstrap", status: "ready", error: null };
  }

  if (dashboardCore.enabled && supervisorOperationalRoute) {
    if (!belongsToCurrentUser || ["idle", "pending"].includes(dashboardCore.status)) {
      return { source: "operational-dashboard", status: "pending", error: null };
    }
    if (dashboardCore.status === "error") {
      return {
        source: "operational-dashboard",
        status: "error",
        error: dashboardCore.error,
      };
    }
    if (dashboardCore.operationalStatus === "error") {
      return {
        source: "operational-dashboard",
        status: "error",
        error: dashboardCore.operationalError,
      };
    }
    return dashboardCore.operationalStatus === "ready"
      ? { source: "operational-dashboard", status: "ready", error: null }
      : { source: "operational-dashboard", status: "pending", error: null };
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
