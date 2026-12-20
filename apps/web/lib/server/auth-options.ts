import "server-only";
import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { authenticate, revokeSession } from "@ocean/services";
import { appUrl } from "./env";

const secure = appUrl().startsWith("https://");
const cookiePrefix = secure ? "__Secure-" : "";

/**
 * Auth.js (next-auth) configuration.
 * - Credentials only; public registration is disabled (users are invited).
 * - The JWT carries just the user id and a server-side session id; every
 *   request re-validates that session in PostgreSQL (revocation, idle timeout).
 * - Cookies: HttpOnly, Secure (https), SameSite=Lax.
 */
export const authOptions: NextAuthOptions = {
  secret: process.env.AUTH_SECRET,
  session: { strategy: "jwt", maxAge: Number(process.env.SESSION_MAX_AGE_DAYS || 7) * 86400 },
  pages: { signIn: "/login", error: "/login" },
  useSecureCookies: secure,
  cookies: {
    sessionToken: { name: `${cookiePrefix}od.session`, options: { httpOnly: true, sameSite: "lax", path: "/", secure } },
    csrfToken: { name: `${secure ? "__Host-" : ""}od.csrf`, options: { httpOnly: true, sameSite: "lax", path: "/", secure } },
    callbackUrl: { name: `${cookiePrefix}od.callback`, options: { httpOnly: true, sameSite: "lax", path: "/", secure } },
  },
  providers: [
    CredentialsProvider({
      name: "Email and password",
      credentials: { email: { label: "Email", type: "email" }, password: { label: "Password", type: "password" } },
      async authorize(credentials, req) {
        const email = credentials?.email?.trim() ?? "";
        const password = credentials?.password ?? "";
        if (!email || !password || email.length > 320 || password.length > 256) return null;
        const headers = (req?.headers ?? {}) as Record<string, string | undefined>;
        const ip = (headers["x-forwarded-for"] ?? "").split(",")[0]?.trim() || headers["x-real-ip"] || null;
        const res = await authenticate(email, password, { ip, userAgent: headers["user-agent"] ?? null });
        if (!res) return null;
        return { id: res.userId, sid: res.sessionId } as { id: string; sid: string };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.uid = user.id;
        token.sid = (user as unknown as { sid: string }).sid;
      }
      return token;
    },
    async session({ session, token }) {
      return { ...session, uid: token.uid, sid: token.sid } as typeof session;
    },
  },
  events: {
    async signOut({ token }) {
      if (token?.sid) await revokeSession(String(token.sid), "logout");
    },
  },
};
