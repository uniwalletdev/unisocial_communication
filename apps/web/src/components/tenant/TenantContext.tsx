"use client";
import { createContext, useContext } from "react";
import type { Tenant } from "@/lib/types";

export const TenantContext = createContext<{ tenant: Tenant; reload: () => Promise<void> } | null>(null);
export const useTenant = () => useContext(TenantContext)!;
export const can = (tenant: Tenant, min: "VIEWER" | "APPROVER" | "MANAGER" | "OWNER") => {
  const rank = { VIEWER: 1, APPROVER: 2, MANAGER: 3, OWNER: 4 };
  return rank[tenant.myRole ?? "VIEWER"] >= rank[min];
};
