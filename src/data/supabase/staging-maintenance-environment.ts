export type StagingMaintenanceEnvironment = {
  NEXT_PUBLIC_APP_ENV?: string;
  NEXT_PUBLIC_DATA_MODE?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
  STAGING_SUPABASE_PROJECT_REF?: string;
};

const projectRefPattern = /^[a-z0-9]{10,40}$/;

/**
 * Verifies the public runtime markers against a private, server-configured
 * Staging project reference. This function deliberately does not read a
 * privileged credential.
 */
export function isVerifiedStagingMaintenanceRuntime(
  environment: StagingMaintenanceEnvironment = process.env as StagingMaintenanceEnvironment,
): boolean {
  const appEnvironment = environment.NEXT_PUBLIC_APP_ENV?.trim().toLowerCase();
  const dataMode = environment.NEXT_PUBLIC_DATA_MODE?.trim().toLowerCase();
  const projectRef = environment.STAGING_SUPABASE_PROJECT_REF?.trim().toLowerCase();
  const rawUrl = environment.NEXT_PUBLIC_SUPABASE_URL?.trim();

  if (
    appEnvironment !== "staging" ||
    dataMode !== "supabase" ||
    !projectRef ||
    !projectRefPattern.test(projectRef) ||
    projectRef.includes("production") ||
    !rawUrl
  ) {
    return false;
  }

  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && url.hostname === `${projectRef}.supabase.co`;
  } catch {
    return false;
  }
}
