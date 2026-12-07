import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "./prisma.js";

export async function audit(entry: {
  action: string;
  tenantId?: string | null;
  userId?: string | null;
  entity?: string;
  entityId?: string;
  data?: Prisma.InputJsonValue;
}) {
  await prisma.auditLog.create({ data: entry });
}
