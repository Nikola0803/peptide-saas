import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { ALLOWED_API_PATHS, BLOCKED_API_PREFIXES, BLOCKED_PAGE_PREFIXES, matchesPrefix } from "@/lib/features";

// Pages a COLD_CALLER login may open. Everything else in the CRM sends them
// back to /pos. requireOrg() in src/lib/session.ts does the same server-side
// (and for every server action); this is the first line of defence.
const COLD_CALLER_PAGE_PREFIXES = ["/pos", "/pay", "/login", "/blocked"];
// Staff-only API routes that check the session, not a store key. Cold
// callers get a 403 there. Public storefront APIs (/api/store, /api/t, ...)
// stay open as they are for everyone.
const COLD_CALLER_BLOCKED_API_PREFIXES = [
  "/api/invoices",
  "/api/workspace",
  "/api/orders",
  "/api/push",
  "/api/heroes-discount-proof",
  "/api/instagram",
];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Switched-off modules (see src/lib/features.ts): API calls get a 403,
  // pages (including their server actions) show the block page.
  if (matchesPrefix(pathname, BLOCKED_API_PREFIXES) && !ALLOWED_API_PATHS.includes(pathname)) {
    return NextResponse.json({ error: "ACCESS_REVOKED" }, { status: 403 });
  }
  if (matchesPrefix(pathname, BLOCKED_PAGE_PREFIXES)) {
    return NextResponse.rewrite(new URL("/blocked", request.url), { status: 403 });
  }

  // Cold callers see the POS and nothing else.
  if (request.cookies.getAll().some((c) => c.name.includes("next-auth.session-token"))) {
    const token = await getToken({ req: request }).catch(() => null);
    if (token?.role === "COLD_CALLER") {
      if (pathname.startsWith("/api/")) {
        if (matchesPrefix(pathname, COLD_CALLER_BLOCKED_API_PREFIXES)) {
          return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
        }
      } else if (!matchesPrefix(pathname, COLD_CALLER_PAGE_PREFIXES)) {
        return NextResponse.redirect(new URL("/pos", request.url));
      }
    }
  }

  const response = NextResponse.next();
  response.headers.set("x-pathname", pathname);
  return response;
}

export const config = {
  matcher: "/((?!_next/static|_next/image|favicon.ico).*)",
};
