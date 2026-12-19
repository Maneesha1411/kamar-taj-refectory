import { NextRequest, NextResponse } from "next/server";
import { EdgeRole, verifyAuthTokenEdge } from "@/lib/jwt-edge";

const AUTH_COOKIE_NAME = "auth_token";

// Returns the required role for a protected route prefix, or null if the path is not role-gated.
function getRequiredRoleForPath(pathname: string): EdgeRole | null {
  if (pathname === "/student" || pathname.startsWith("/student/")) {
    return "STUDENT";
  }
  if (pathname === "/staff" || pathname.startsWith("/staff/")) {
    return "STAFF";
  }
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    return "ADMIN";
  }
  return null;
}

// Redirects unauthenticated or unauthorized users to /login before role-protected pages render.
export async function middleware(request: NextRequest): Promise<NextResponse> {
  const requiredRole = getRequiredRoleForPath(request.nextUrl.pathname);
  if (!requiredRole) {
    return NextResponse.next();
  }

  const token = request.cookies.get(AUTH_COOKIE_NAME)?.value;
  if (!token) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  const payload = await verifyAuthTokenEdge(token);
  if (!payload || payload.role !== requiredRole) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/student/:path*", "/staff/:path*", "/admin/:path*"],
};
