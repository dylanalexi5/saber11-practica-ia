import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, passHash } from "@/lib/auth";

// Next 16: `proxy` reemplaza a `middleware`. Todo requiere el passcode de familia salvo /login y /api/login.
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname === "/login" || pathname === "/api/login") return NextResponse.next();
  const pass = process.env.APP_PASSCODE;
  const ok = pass && req.cookies.get(COOKIE)?.value === (await passHash(pass));
  if (ok) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "no autorizado" }, { status: 401 });
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sw.js|manifest.webmanifest|\\.well-known/.*|icon-192.svg|icon-512.svg|icon-192.png|icon-512.png|icon-maskable-512.png|icon-monochrome-512.png|shortcut-rapida.png|shortcut-repaso.png|apple-icon.png).*)",
  ],
};
