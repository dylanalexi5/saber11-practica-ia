"use client";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AvisoSinInternetListo } from "@/components/SinInternet";
import { quitar, refrescar } from "@/lib/datos";
import { sincronizarPaqueteSiConviene } from "@/lib/paquete";
import {
  descartarAvisoRetirada,
  leerEstadoSincroniaLocal,
  refrescarEstadoSincronia,
  reiniciarAccesoSincronia,
  sincronizarSalida,
  suscribirSincronia,
  vaciarTransicionVieja,
  type EstadoSincroniaUI,
} from "@/lib/sincronia";
import { useDatos } from "@/lib/useDatos";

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
const CADA_5_MIN_MS = 5 * 60_000;

/** Registra el service worker, actualiza el paquete y sincroniza cambios locales al servidor. */
export function Telefono() {
  const router = useRouter();
  const pathname = usePathname();
  const enInicioRef = useRef(pathname === "/");
  const swRegRef = useRef<ServiceWorkerRegistration | null>(null);
  const activandoPorSalto = useRef(false);
  const saltoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { v: dPerfil } = useDatos<{ perfil: { id: string } | null }>("/api/perfil", 60_000);
  const perfilId = dPerfil?.perfil?.id;
  const sync = useSyncExternalStore(suscribirSincronia, leerEstadoSincroniaLocal, snapshotServidor);

  const cancelarSaltoPendiente = useCallback(() => {
    if (saltoTimerRef.current !== null) {
      clearTimeout(saltoTimerRef.current);
      saltoTimerRef.current = null;
    }
  }, []);

  const intentarActivarEnInicio = useCallback((reg: ServiceWorkerRegistration) => {
    if (!enInicioRef.current || !reg.waiting || !navigator.serviceWorker.controller) return;
    cancelarSaltoPendiente();
    // Esperar a que termine el prefetch RSC de Inicio para no chocar con stopping->starting del worker previo.
    saltoTimerRef.current = setTimeout(() => {
      saltoTimerRef.current = null;
      if (!enInicioRef.current || !reg.waiting) return;
      activandoPorSalto.current = true;
      reg.waiting.postMessage({ type: "SALTAR" });
    }, 250);
  }, [cancelarSaltoPendiente]);

  const correrCiclo = useCallback(async () => {
    await refrescarEstadoSincronia().catch(() => {});
    if (!perfilId) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const tr = await vaciarTransicionVieja().catch(() => ({ lista: false, sincronizoAlgo: false }));
    await sincronizarPaqueteSiConviene(undefined, tr.sincronizoAlgo ? { forzar: true } : {}).catch(() => {});
    if (tr.lista) {
      await sincronizarSalida().catch(() => {});
    }
  }, [perfilId]);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    let vivo = true;
    const onControllerChange = () => {
      if (!activandoPorSalto.current) return;
      activandoPorSalto.current = false;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    const obtenerRegistro = navigator.serviceWorker.controller
      ? navigator.serviceWorker.getRegistration("/").then((r) => r ?? navigator.serviceWorker.register("/sw.js"))
      : navigator.serviceWorker.register("/sw.js");
    obtenerRegistro
      .then((reg) => {
        if (!vivo) return;
        swRegRef.current = reg;
        reg.addEventListener("updatefound", () => {
          const instalando = reg.installing;
          if (!instalando) return;
          instalando.addEventListener("statechange", () => {
            if (instalando.state === "installed") intentarActivarEnInicio(reg);
          });
        });
        intentarActivarEnInicio(reg);
      })
      .catch(() => {}); // sin él todo funciona igual, solo más lento
    return () => {
      vivo = false;
      cancelarSaltoPendiente();
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, [intentarActivarEnInicio, cancelarSaltoPendiente]);

  useEffect(() => {
    enInicioRef.current = pathname === "/";
    if (pathname !== "/") {
      cancelarSaltoPendiente();
      return;
    }
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const reg = swRegRef.current;
    if (!reg) return;
    intentarActivarEnInicio(reg);
    reg.update().catch(() => {});
  }, [pathname, intentarActivarEnInicio, cancelarSaltoPendiente]);

  useEffect(() => {
    const t = setTimeout(() => {
      correrCiclo();
    }, 0);
    return () => clearTimeout(t);
  }, [correrCiclo]);

  useEffect(() => {
    const onOnline = () => {
      correrCiclo();
    };
    const onOffline = () => {
      refrescarEstadoSincronia().catch(() => {});
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") correrCiclo();
    };
    const intervalo = setInterval(() => {
      if (document.visibilityState === "visible") {
        sincronizarSalida().catch(() => {});
      }
    }, CADA_5_MIN_MS);

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(intervalo);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [correrCiclo]);

  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (sync.requiereAcceso === "codigo") {
      reiniciarAccesoSincronia();
      router.replace("/login");
    } else if (sync.requiereAcceso === "perfil") {
      reiniciarAccesoSincronia();
      quitar("/api/perfil");
      refrescar("/api/perfil");
    }
  }, [sync.requiereAcceso, router]);

  return (
    <>
      <AvisoSinInternetListo />
      {sync.avisoRetirada && (
        <div role="status" className="max-w-md mx-auto px-5 pb-4">
          <p className="rounded-medio bg-papel-2 px-4 py-2 text-sm text-tinta-2 flex items-center justify-between gap-2">
            <span>Una pregunta ya no está disponible y se quitó.</span>
            <button type="button" onClick={descartarAvisoRetirada} className="min-h-11 px-2 font-semibold text-enlace underline">
              Entendido
            </button>
          </p>
        </div>
      )}
    </>
  );
}
