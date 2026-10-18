type RuntimeDiagnosticValue = string | number | boolean | null | undefined;

function isAllowedRuntimeDiagnosticsHost(hostname: string): boolean {
  return hostname === "localhost" || hostname.startsWith("munjaz-staging");
}

export function runtimeDiagnosticsEnabled(): boolean {
  return (
    typeof window !== "undefined" &&
    isAllowedRuntimeDiagnosticsHost(window.location.hostname)
  );
}

export function runtimePageElapsedMs(): number | undefined {
  return typeof performance === "undefined" ? undefined : Math.round(performance.now());
}

export function logRuntimeDiagnostic(
  label: string,
  metric: Record<string, RuntimeDiagnosticValue>,
): void {
  if (!runtimeDiagnosticsEnabled()) return;
  console.info(label, JSON.stringify({
    activeRoute: window.location.pathname,
    pageElapsedMs: runtimePageElapsedMs(),
    ...metric,
  }));
}
