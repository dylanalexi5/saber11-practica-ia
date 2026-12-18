import { NextResponse } from "next/server";
import { COOKIE, passHash } from "@/lib/auth";

export async function POST(req: Request) {
  const { passcode } = (await req.json().catch(() => ({}))) as { passcode?: string };
  const expected = process.env.APP_PASSCODE;
  if (!expected || passcode !== expected) {
    // M-3: Freno de ~1 s en el fallo para mitigar fuerza bruta
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return NextResponse.json({ error: "Código incorrecto" }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, await passHash(expected), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 90,
  });
  return res;
}
