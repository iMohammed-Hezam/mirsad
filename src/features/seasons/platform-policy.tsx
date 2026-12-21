"use client";

import { createContext, useContext } from "react";
import type { DelegateUser, PolicyChange, SeasonsPolicy } from "./policy";

export interface PlatformSeasonsPolicy {
  ownerKey: string;
  settings: SeasonsPolicy;
  labels: ReadonlyMap<string, string>;
  searchUsers: (query: string, signal: AbortSignal) => Promise<DelegateUser[]>;
  change: (change: PolicyChange, signal: AbortSignal) => Promise<void>;
}

export const PlatformPolicyContext = createContext<PlatformSeasonsPolicy | null>(null);
export const usePlatformSeasonsPolicy = () => useContext(PlatformPolicyContext);
