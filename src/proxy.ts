import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic route protection for the product: no session cookie → sign in. The cookie is
 * verified by the Django backend on every data request and by the app layout (via /api/auth/me).
 */
export function proxy(request: NextRequest) {
  if (request.cookies.get("mashura_session")?.value) return NextResponse.next();
  const url = new URL("/sign-in", request.url);
  url.searchParams.set("next", request.nextUrl.pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/app/:path*", "/onboarding"],
};
