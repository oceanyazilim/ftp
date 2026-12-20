import { NextResponse, type NextRequest } from "next/server";

/**
 * Edge middleware: Content-Security-Policy with a per-request nonce, request
 * ids, and a cheap redirect for requests without a session cookie. Real
 * authentication and authorization happen server-side in every page and API
 * handler (hiding menus is not a security mechanism).
 */
const PUBLIC = [/^\/login/, /^\/invite\//, /^\/api\/auth\//, /^\/api\/health$/, /^\/api\/invitations\//, /^\/_next\//, /^\/favicon\.ico$/, /^\/icon-/, /^\/brand\//, /^\/apple-touch-icon\.png$/, /^\/forbidden$/];

export function middleware(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV !== "production";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
  ].join("; ");

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("x-request-id", crypto.randomUUID());
  requestHeaders.set("Content-Security-Policy", csp);

  const path = req.nextUrl.pathname;
  const hasSession = req.cookies.has("od.session") || req.cookies.has("__Secure-od.session");
  // The first import validates a secret manifest against an operator-pinned digest.
  const firstImport = path === "/api/first-import" && req.method === "POST";
  if (!hasSession && !firstImport && !PUBLIC.some((r) => r.test(path))) {
    if (path.startsWith("/api/")) {
      return NextResponse.json({ error: { code: "unauthorized", message: "Authentication required." } }, { status: 401 });
    }
    // Standalone can see the internal container origin behind the reverse proxy.
    const url = process.env.APP_URL ? new URL(process.env.APP_URL) : req.nextUrl.clone();
    url.pathname = "/login";
    url.search = path !== "/" ? `?next=${encodeURIComponent(path)}` : "";
    return NextResponse.redirect(url);
  }
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
