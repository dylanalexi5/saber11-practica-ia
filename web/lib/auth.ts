// Passcode de familia: la cookie guarda sha256(passcode), nunca el passcode. Usable en proxy (edge) y en rutas (node).
export const COOKIE = "icfes_auth";

export async function passHash(pass: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`icfes:${pass}`));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
