"use client";

import { createContext, useContext } from "react";

import type { DataContextValue } from "./types";

const DataContext = createContext<DataContextValue | undefined>(undefined);

export function useData(): DataContextValue {
  const context = useContext(DataContext);
  if (!context) throw new Error("يجب استخدام useData داخل DataProvider");
  return context;
}

export { DataContext };
