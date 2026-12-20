import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodTypeAny, type z } from "zod";
import { Prisma } from "@ocean/database";
import { can, type Permission } from "@ocean/auth";
import { AppError, isAppError, redact, type ApiErrorBody } from "@ocean/shared";
import { auditDenied, toJson, type ServiceContext } from "@ocean/services";
import { getAppSession, type AppSession } from "./session";
import { appUrl } from "./env";

type Params = Record<string, string>;

export interface ApiContext {
  req: NextRequest;
  params: Params;
  session: AppSession;
  ctx: ServiceContext;
}

interface Options<S extends ZodTypeAny | undefined> {
  permission?: Permission;
  body?: S;
  /** Allow requests without a session (login-adjacent endpoints). */
  public?: boolean;
}

/** CSRF defence for cookie-authenticated mutations: same-origin + custom header. */
function assertSameOrigin(req: NextRequest): void {
  const origin = req.headers.get("origin");
  const expected = new URL(appUrl()).origin;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const allowed = origin === expected || (origin !== null && host !== null && new URL(origin).host === host);
  if (!allowed) throw new AppError("csrf_origin", "Cross-site request rejected.", 403);
  if (req.headers.get("x-ocean-csrf") !== "1") throw new AppError("csrf_header", "Missing request header.", 403);
}

export function errorResponse(e: unknown, requestId?: string): NextResponse<ApiErrorBody> {
  let status = 500;
  let body: ApiErrorBody["error"];
  if (isAppError(e)) {
    status = e.status;
    body = { code: e.code, message: redact(e.message), details: e.details ? (toJson(e.details) as Record<string, unknown>) : undefined };
  } else if (e instanceof ZodError) {
    status = 422;
    body = { code: "validation_error", message: "Some fields are invalid.", details: { fields: e.flatten().fieldErrors } };
  } else if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
    status = 409;
    body = { code: "conflict", message: "A record with these values already exists." };
  } else if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") {
    status = 404;
    body = { code: "not_found", message: "Resource not found." };
  } else {
    // Unexpected: log a redacted message server-side, return nothing internal.
    console.error(`[api] ${requestId ?? ""} ${redact(e instanceof Error ? `${e.name}: ${e.message}` : String(e))}`);
    body = { code: "internal_error", message: "An unexpected error occurred." };
  }
  return NextResponse.json({ error: { ...body, requestId } }, { status, headers: { "Cache-Control": "no-store" } });
}

export function json(data: unknown, init?: ResponseInit): NextResponse {
  return NextResponse.json(toJson(data), { ...init, headers: { "Cache-Control": "no-store", ...(init?.headers ?? {}) } });
}

/**
 * Route handler wrapper: session → server-side tenant scope → permission →
 * CSRF (mutations) → Zod body validation → standard error format.
 */
export function route<S extends ZodTypeAny | undefined = undefined>(
  opts: Options<S>,
  fn: (a: ApiContext & { body: S extends ZodTypeAny ? z.infer<S> : undefined }) => Promise<unknown>,
) {
  return async (req: NextRequest, context: { params: Promise<Params> }) => {
    let requestId: string | undefined;
    let technical = false;
    try {
      const mutating = !["GET", "HEAD", "OPTIONS"].includes(req.method);
      if (mutating) assertSameOrigin(req);
      const session = await getAppSession();
      if (!session) throw AppError.unauthorized();
      requestId = session.ctx.requestId;
      technical = session.ctx.scope.isSuperAdmin;
      if (opts.permission && !can(session.ctx.scope, opts.permission)) {
        await auditDenied(session.ctx, `api.${req.method.toLowerCase()}`, req.nextUrl.pathname);
        throw AppError.forbidden();
      }
      let body: unknown = undefined;
      if (opts.body) {
        const raw = await req.json().catch(() => {
          throw AppError.validation("Request body must be JSON.");
        });
        body = (opts.body as ZodTypeAny).parse(raw);
      }
      const params = await context.params;
      const result = await fn({ req, params: params ?? {}, session, ctx: session.ctx, body: body as never });
      if (result instanceof Response) return result;
      if (!session.ctx.scope.isSuperAdmin && result != null) {
        return NextResponse.json(publicResult(toJson(result)), { headers: { "Cache-Control": "no-store" } });
      }
      return json(result ?? { ok: true });
    } catch (e) {
      if (!technical && isAppError(e) && /zvonko|sftp|host key|remote directory|partner rule|fingerprint|DDEX/i.test(e.message)) {
        return errorResponse(new AppError("distribution_unavailable", "Distribution unavailable", e.status), requestId);
      }
      return errorResponse(e, requestId);
    }
  };
}

export function pageParams(sp: URLSearchParams | Record<string, string | string[] | undefined>, defaults = { pageSize: 25 }) {
  const get = (k: string) => (sp instanceof URLSearchParams ? sp.get(k) ?? undefined : (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined)));
  const page = Math.max(1, Math.min(100000, Number(get("page")) || 1));
  const ps = Number(get("pageSize"));
  return { page, pageSize: [25, 50, 100].includes(ps) ? ps : defaults.pageSize };
}

// Keep internal partner relations out of nested catalog and report responses.
function publicResult(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(publicResult);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !["partner", "partners", "defaultPartner", "partnerKey", "remoteDir", "remotePath", "ruleFingerprint", "hostKeyFingerprint"].includes(key))
    .map(([key, item]) => [key, typeof item === "string" && ["message", "source", "reason", "detail"].includes(key)
      ? item.replace(/zvonko(?:[ -]digital)?/gi, "Ocean") : publicResult(item)]));
}
