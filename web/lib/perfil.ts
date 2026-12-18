import "server-only";
import { cookies } from "next/headers";
import { rest, restWrite } from "@/lib/supabase";
import { escaparIlike, coincideExacto, esArchivado, nombreArchivado } from "@/lib/perfilNombre";

export const COOKIE_PERFIL = "icfes_perfil";
const UN_ANO = 60 * 60 * 24 * 365;

export type Perfil = { id: string; name: string; role: string };

export async function perfilActual(): Promise<Perfil | null> {
  const id = (await cookies()).get(COOKIE_PERFIL)?.value;
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return null;
  const [p] = await rest<Perfil[]>(`profiles?select=id,name,role&id=eq.${id}`);
  return p && !esArchivado(p.name) ? p : null;
}

export { escaparIlike, coincideExacto };

/** Crea el perfil con ese nombre o devuelve el que ya existe (el nombre es único, sin distinguir mayúsculas). */
export async function crearOBuscarPerfil(nombre: string): Promise<Perfil> {
  const name = nombre.trim().slice(0, 40);
  const busqueda = escaparIlike(name);
  const candidatos = await rest<Perfil[]>(`profiles?select=id,name,role&name=ilike.${encodeURIComponent(busqueda)}`);
  const existe = candidatos.find((c) => coincideExacto(name, c.name));
  if (existe) return existe;
  const [creado] = await restWrite<Perfil[]>("profiles", [{ name }]);
  return creado;
}

/**
 * Archiva el perfil con todo su progreso y abre uno vacío con el mismo nombre. Si el nuevo no se puede
 * crear, devuelve el nombre al de antes: nunca queda sin perfil.
 * ponytail: el cupo diario del tutor se cuenta por perfil, así que empieza de nuevo; pasarlo si se abusa.
 */
export async function reiniciarPerfil(p: Perfil): Promise<Perfil> {
  const renombrar = (name: string) => restWrite("profiles", [{ name }], { metodo: "PATCH", filtro: `id=eq.${p.id}` });
  await renombrar(nombreArchivado(p.name, new Date()));
  try {
    const [nuevo] = await restWrite<Perfil[]>("profiles", [{ name: p.name, role: p.role }]);
    return nuevo;
  } catch (e) {
    await renombrar(p.name);
    throw e;
  }
}

export async function recordarPerfil(id: string): Promise<void> {
  (await cookies()).set(COOKIE_PERFIL, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: UN_ANO,
  });
}
