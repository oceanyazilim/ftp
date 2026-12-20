import { NextResponse } from "next/server";
import { prisma } from "@ocean/database";

export const dynamic = "force-dynamic";

/** Liveness/readiness probe for Docker/Dokploy. Reveals no configuration details. */
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ status: "degraded" }, { status: 503 });
  }
}
