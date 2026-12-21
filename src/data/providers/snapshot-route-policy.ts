export type LegacySnapshotTrigger =
  | "initial"
  | "poll"
  | "focus"
  | "reminder"
  | "mutation";

const TARGETED_TASK_LIST_SUPPRESSED_TRIGGERS = new Set<LegacySnapshotTrigger>([
  "initial",
  "poll",
  "focus",
  "reminder",
]);

export function isExactTargetedTaskListRoute(pathname: string): boolean {
  return pathname === "/tasks";
}

export function isDirectTargetedTaskDetailRoute(pathname: string): boolean {
  const match = /^\/tasks\/([^/]+)$/.exec(pathname);
  return Boolean(match && match[1] !== "new");
}

export function isTargetedNewTaskRoute(pathname: string): boolean {
  return pathname === "/tasks/new";
}

export function isTargetedTaskEditRoute(pathname: string): boolean {
  const match = /^\/tasks\/([^/]+)\/edit$/.exec(pathname);
  return Boolean(match && match[1] !== "new");
}

export function isDirectTargetedGoalDetailRoute(pathname: string): boolean {
  const match = /^\/goals\/([^/]+)$/.exec(pathname);
  return Boolean(match && match[1] !== "new");
}

export function isTargetedTaskSnapshotSuppressedRoute(pathname: string): boolean {
  return (
    isExactTargetedTaskListRoute(pathname) ||
    isDirectTargetedTaskDetailRoute(pathname) ||
    isTargetedNewTaskRoute(pathname) ||
    isTargetedTaskEditRoute(pathname)
  );
}

export function isTargetedSnapshotSuppressedRoute(pathname: string): boolean {
  return (
    pathname === "/seasons" ||
    pathname === "/meeting-outputs" ||
    pathname === "/plan-setup" ||
    isTargetedTaskSnapshotSuppressedRoute(pathname) ||
    isDirectTargetedGoalDetailRoute(pathname)
  );
}

export function shouldRunLegacySnapshot(
  pathname: string,
  trigger: LegacySnapshotTrigger,
): boolean {
  return !(
    isTargetedSnapshotSuppressedRoute(pathname) &&
    TARGETED_TASK_LIST_SUPPRESSED_TRIGGERS.has(trigger)
  );
}
