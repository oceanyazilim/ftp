import { PrismaClient } from "@prisma/client";

export * from "@prisma/client";

const globalForPrisma = globalThis as unknown as { __oceanPrisma?: PrismaClient };

/** Single PrismaClient per process (Next.js dev hot reload safe). */
export const prisma: PrismaClient =
  globalForPrisma.__oceanPrisma ??
  new PrismaClient({ log: process.env.PRISMA_LOG === "query" ? ["query", "warn", "error"] : ["warn", "error"] });

if (process.env.NODE_ENV !== "production") globalForPrisma.__oceanPrisma = prisma;

export type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
