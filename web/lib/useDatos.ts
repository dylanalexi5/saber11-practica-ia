"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { edad, leer, pedir, suscribir } from "./datos";

/**
 * Datos de una ruta GET: primero lo último conocido, después lo nuevo. `error` solo si no hay nada que
 * mostrar. Se vuelve a pedir al entrar a la pantalla y al volver a la app, si pasó más de `frescoMs`.
 */
export function useDatos<T>(ruta: string | null, frescoMs = 0): { v: T | undefined; error: boolean } {
  const v = useSyncExternalStore(suscribir, () => (ruta ? leer<T>(ruta) : undefined), () => undefined);
  const [fallo, setFallo] = useState(false);
  useEffect(() => {
    if (!ruta) return;
    let vivo = true;
    const actualizar = () => {
      if (document.visibilityState === "hidden" || edad(ruta) < frescoMs) return;
      pedir(ruta).then(() => vivo && setFallo(false), () => vivo && setFallo(true));
    };
    actualizar();
    document.addEventListener("visibilitychange", actualizar);
    window.addEventListener("online", actualizar);
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", actualizar);
      window.removeEventListener("online", actualizar);
    };
  }, [ruta, frescoMs]);
  return { v, error: fallo && v === undefined };
}
