import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { acceptInvitation } from "@ocean/services";
import { AppError } from "@ocean/shared";
import { errorResponse } from "@/lib/server/api";
import { appUrl } from "@/lib/server/env";

const schema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/), password: z.string().min(12).max(256), displayName: z.string().trim().max(200).optional() });

/** Public endpoint (no session): the one-time token is the credential. */
export async function POST(req: NextRequest) {
  try {
    if (req.headers.get("origin") !== new URL(appUrl()).origin || req.headers.get("x-ocean-csrf") !== "1") throw new AppError("csrf_origin", "Cross-site request rejected.", 403);
    const body = schema.parse(await req.json());
    await acceptInvitation(body.token, body.password, body.displayName);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
