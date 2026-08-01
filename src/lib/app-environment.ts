export const APP_ENVIRONMENTS = ["development", "staging", "production"] as const;

export type AppEnvironment = (typeof APP_ENVIRONMENTS)[number];

export function normalizeAppEnvironment(value?: string): AppEnvironment {
  const normalized = value?.trim().toLowerCase();
  return APP_ENVIRONMENTS.includes(normalized as AppEnvironment)
    ? (normalized as AppEnvironment)
    : "development";
}

export function getAppEnvironment(): AppEnvironment {
  return normalizeAppEnvironment(process.env.NEXT_PUBLIC_APP_ENV);
}

export function isStagingEnvironment(): boolean {
  return getAppEnvironment() === "staging";
}
