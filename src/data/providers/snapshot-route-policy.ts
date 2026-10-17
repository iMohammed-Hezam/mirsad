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

export function shouldRunLegacySnapshot(
  pathname: string,
  trigger: LegacySnapshotTrigger,
): boolean {
  return !(
    isExactTargetedTaskListRoute(pathname) &&
    TARGETED_TASK_LIST_SUPPRESSED_TRIGGERS.has(trigger)
  );
}
