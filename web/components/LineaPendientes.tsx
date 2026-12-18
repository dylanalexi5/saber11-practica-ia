"use client";
import { useEffect, useSyncExternalStore } from "react";
import {
  leerEstadoSincroniaLocal,
  refrescarEstadoSincronia,
  suscribirSincronia,
  type EstadoSincroniaUI,
} from "@/lib/sincronia";

const SERVIDOR: EstadoSincroniaUI = {
  pendientes: 0,
  sincronizando: false,
  esperaMs: 0,
  fallos: 0,
  online: true,
  requiereAcceso: null,
  avisoRetirada: false,
};

const snapshotServidor = () => SERVIDOR;

/** Línea discreta que muestra cuántos cambios faltan por enviar, solo si hay alguno pendiente. */
export function LineaPendientes() {
  const s = useSyncExternalStore(suscribirSincronia, leerEstadoSincroniaLocal, snapshotServidor);

  useEffect(() => {
    refrescarEstadoSincronia().catch(() => {});
  }, []);

  if (s.pendientes <= 0) return null;

  return (
    <p role="status" className="text-sm text-tinta-2">
      {s.sincronizando ? `Enviando ${s.pendientes} por enviar…` : `Sin internet · ${s.pendientes} por enviar`}
    </p>
  );
}
