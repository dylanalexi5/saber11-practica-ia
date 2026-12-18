"use client";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import {
  activarSinInternet,
  descargarPaquete,
  ESTADO_INICIAL_PAQUETE,
  guardarPreferenciaSinInternet,
  leerEstadoPaqueteLocal,
  leerPreferenciaSinInternet,
  ocultarAvisoSinInternetListo,
  refrescarEstadoPaquete,
  sincronizarPaqueteSiConviene,
  suscribirPaquete,
  textoAntiguedad,
  type EstadoPaqueteUI,
} from "@/lib/paquete";
import {
  contarPendientesTotales,
  desactivarSinInternetConSeguridad,
  leerEstadoSincroniaLocal,
  suscribirSincronia,
  type EstadoSincroniaUI,
} from "@/lib/sincronia";
import { Icono } from "@/components/Ui";

const serverPaquete = (): EstadoPaqueteUI => ESTADO_INICIAL_PAQUETE;
const SYNC_SERVIDOR: EstadoSincroniaUI = {
  pendientes: 0,
  sincronizando: false,
  esperaMs: 0,
  fallos: 0,
  online: true,
  requiereAcceso: null,
  avisoRetirada: false,
};
const serverSync = (): EstadoSincroniaUI => SYNC_SERVIDOR;

const fechaCorta = (iso: string) =>
  new Date(iso).toLocaleDateString("es-CO", { day: "numeric", month: "short" });

function textoEstado(paq: EstadoPaqueteUI): string {
  if (paq.fase === "descargando") return "Descargando…";
  if (paq.preferencia !== "si") return "No activado";
  if (paq.fase === "listo" && paq.meta && paq.faltanFiguras === 0) return "Activado";
  if (paq.fase === "pausado") return "En pausa";
  if (paq.fase === "error") return "Sin completar";
  return "Activando…";
}

function porcentajeProgreso(paq: EstadoPaqueteUI): number {
  const p = paq.progreso;
  if (!p) return 10;
  if (p.etapa === "preguntas") return 10;
  if (p.total <= 0) return 100;
  return Math.min(100, 10 + Math.round((p.listas / p.total) * 90));
}

/** Pregunta una sola vez por celular si desea guardar las preguntas sin internet (solo con MOTOR_LOCAL=1). */
export function PrimerAvisoSinInternet({ perfilId, bloqueado = false }: { perfilId: string; bloqueado?: boolean }) {
  const paq = useSyncExternalStore(suscribirPaquete, leerEstadoPaqueteLocal, serverPaquete);
  const hoja = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [mostrado, setMostrado] = useState(false);

  useEffect(() => {
    if (!perfilId || bloqueado || mostrado) return;
    if (paq.motor !== "local" || paq.preferencia !== null) return;
    if (leerPreferenciaSinInternet() !== null) return;
    const t = setTimeout(() => {
      if (leerPreferenciaSinInternet() !== null) return;
      if (hoja.current && !hoja.current.open) {
        hoja.current.showModal();
        setMostrado(true);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [perfilId, bloqueado, mostrado, paq.motor, paq.preferencia]);

  function aceptar() {
    hoja.current?.close();
    setMostrado(true);
    activarSinInternet().catch(() => {});
  }

  function rechazar() {
    hoja.current?.close();
    setMostrado(true);
    guardarPreferenciaSinInternet("no");
  }

  return (
    <dialog
      ref={hoja}
      className="hoja"
      aria-labelledby={id}
      onClick={(e) => { if (e.target === e.currentTarget) rechazar(); }}
      onCancel={(e) => { e.preventDefault(); rechazar(); }}
    >
      <div className="overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col gap-4">
        <h2 id={id} className="text-2xl font-bold">¿Guardar las preguntas para practicar sin internet?</h2>
        <p className="text-tinta-2">Ocupa unos 5 MB. Con datos móviles puede gastar tu plan.</p>
        <button type="button" onClick={aceptar} className="btn btn-uva w-full">Sí, guardar</button>
        <button type="button" onClick={rechazar} className="btn btn-papel w-full">Ahora no</button>
      </div>
    </dialog>
  );
}

/** Barra de progreso real en Inicio mientras se guardan preguntas e imágenes, sin bloquear la app. */
export function ProgresoSinInternet() {
  const paq = useSyncExternalStore(suscribirPaquete, leerEstadoPaqueteLocal, serverPaquete);
  const sync = useSyncExternalStore(suscribirSincronia, leerEstadoSincroniaLocal, serverSync);

  if (paq.motor !== "local" || paq.preferencia !== "si") return null;

  if (paq.fase === "descargando") {
    const pct = porcentajeProgreso(paq);
    const p = paq.progreso;
    const textoEtapa = p?.etapa === "figuras" ? "Imágenes" : "Guardando preguntas…";
    const conteo = p && p.total > 0 ? `${p.listas} de ${p.total}` : "";
    return (
      <section role="status" aria-label="Descarga sin internet" className="papel p-4 flex flex-col gap-2 border-2 border-linea">
        <div className="flex items-baseline justify-between gap-2 text-sm">
          <span className="font-semibold">{textoEtapa}</span>
          {conteo && <span className="text-tinta-2 tabular-nums">{conteo}</span>}
        </div>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="h-3 rounded-full bg-papel-2 overflow-hidden"
        >
          <div className="trazo-crece h-full rounded-full bg-uva transition-[width] duration-200" style={{ width: `${pct}%` }} />
        </div>
      </section>
    );
  }

  if (paq.fase === "pausado") {
    const conteo = paq.meta && paq.meta.total_figuras > 0
      ? ` (${paq.meta.figuras_listas} de ${paq.meta.total_figuras})`
      : "";
    return (
      <section role="status" className="papel p-4 flex flex-wrap items-center justify-between gap-2 border-2 border-linea text-sm text-tinta-2">
        <span>Descarga en pausa{conteo}. Seguirá sola al volver la red.</span>
        {sync.online && (
          <button type="button" onClick={() => descargarPaquete({ aceptarDatos: true })} className="min-h-11 font-semibold text-enlace underline">
            Reintentar
          </button>
        )}
      </section>
    );
  }

  if (paq.fase === "error" || !paq.meta) {
    return (
      <section role="status" className="papel p-4 flex flex-wrap items-center justify-between gap-2 border-2 border-linea text-sm text-tinta-2">
        <span>{sync.online ? "No se pudo completar la descarga sin internet." : "Sin conexión. Seguirá al volver la red."}</span>
        {sync.online && (
          <button type="button" onClick={() => activarSinInternet()} className="min-h-11 font-semibold text-enlace underline">
            Reintentar
          </button>
        )}
      </section>
    );
  }

  return null;
}

/** Aviso breve al completar la descarga; desaparece solo. */
export function AvisoSinInternetListo() {
  const paq = useSyncExternalStore(suscribirPaquete, leerEstadoPaqueteLocal, serverPaquete);

  if (paq.motor !== "local" || !paq.avisoListo) return null;

  return (
    <div role="status" className="fixed bottom-20 inset-x-0 z-30 px-4 pointer-events-none">
      <div className="papel pointer-events-auto mx-auto max-w-sm border-2 border-bien bg-bien-fondo text-bien px-4 py-3 flex items-center justify-between gap-2 font-semibold text-sm">
        <span className="flex items-center gap-2"><Icono n="bien" className="size-4" /> Listo: ya puedes practicar sin internet</span>
        <button type="button" aria-label="Cerrar aviso" onClick={ocultarAvisoSinInternetListo} className="size-9 grid place-items-center shrink-0">
          <Icono n="cerrar" className="size-4" />
        </button>
      </div>
    </div>
  );
}

/** Hoja de menú de cuenta y configuración «Sin internet» reutilizable desde Inicio y Progreso. */
export function HojaSinInternet({
  abierta,
  vistaInicial = "cuenta",
  nombrePerfil,
  alCerrar,
}: {
  abierta: boolean;
  vistaInicial?: "cuenta" | "sin_internet";
  nombrePerfil?: string;
  alCerrar: () => void;
}) {
  const paq = useSyncExternalStore(suscribirPaquete, leerEstadoPaqueteLocal, serverPaquete);
  const hoja = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [vista, setVista] = useState<"cuenta" | "sin_internet">(vistaInicial);
  const [ocupada, setOcupada] = useState(false);
  const [pendientes, setPendientes] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!abierta) {
      if (hoja.current?.open) hoja.current.close();
      return;
    }
    let vivo = true;
    refrescarEstadoPaquete().catch(() => {});
    contarPendientesTotales().then((n) => {
      if (vivo) setPendientes(n);
    }).catch(() => {
      if (vivo) setPendientes(0);
    });
    if (hoja.current && !hoja.current.open) hoja.current.showModal();
    return () => { vivo = false; };
  }, [abierta]);

  async function activar() {
    setError("");
    alCerrar();
    activarSinInternet().catch(() => {});
  }

  async function actualizar() {
    setOcupada(true);
    setError("");
    try {
      await sincronizarPaqueteSiConviene(undefined, { forzar: true, forzarAviso: true });
      alCerrar();
    } catch {
      setError("No se pudo actualizar. Revisa tu conexión.");
    } finally {
      setOcupada(false);
    }
  }

  async function desactivar() {
    setOcupada(true);
    setError("");
    try {
      const res = await desactivarSinInternetConSeguridad();
      setPendientes(res.pendientes);
      if (!res.ok) {
        setError(`Tienes ${res.pendientes} ${res.pendientes === 1 ? "respuesta" : "respuestas"} sin enviar. Conéctate para enviarlas antes de borrar la descarga.`);
        return;
      }
      alCerrar();
    } catch {
      setError("No se pudo desactivar. Intenta de nuevo.");
    } finally {
      setOcupada(false);
    }
  }

  const activo = paq.preferencia === "si";
  const estado = textoEstado(paq);
  const cuando = paq.meta ? `${textoAntiguedad(paq.meta.descargado_el)} (${fechaCorta(paq.meta.descargado_el)})` : "";

  return (
    <dialog
      ref={hoja}
      className="hoja"
      aria-labelledby={id}
      onClose={() => {
        setVista(vistaInicial);
        setError("");
        alCerrar();
      }}
      onClick={(e) => e.target === e.currentTarget && !ocupada && e.currentTarget.close()}
      onCancel={(e) => { if (ocupada) e.preventDefault(); }}
    >
      <div className="overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col gap-4">
        <header className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {vista === "sin_internet" && vistaInicial === "cuenta" && (
              <button type="button" onClick={() => setVista("cuenta")} aria-label="Volver" className="size-11 rounded-full bg-papel-2 grid place-items-center shrink-0">
                <Icono n="volver" />
              </button>
            )}
            <h2 id={id} className="text-2xl font-bold truncate">
              {vista === "cuenta" ? (nombrePerfil ? `Cuenta · ${nombrePerfil}` : "Cuenta") : "Sin internet"}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => hoja.current?.close()}
            disabled={ocupada}
            aria-label="Cerrar"
            className="size-11 rounded-full bg-papel-2 grid place-items-center shrink-0"
          >
            <Icono n="cerrar" />
          </button>
        </header>

        {vista === "cuenta" ? (
          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={() => {
                setError("");
                contarPendientesTotales().then(setPendientes).catch(() => {});
                setVista("sin_internet");
              }}
              className="elige p-4 min-h-14 flex items-center justify-between gap-3"
            >
              <span className="min-w-0">
                <span className="block font-titulo font-bold text-lg">Sin internet</span>
                <span className="block text-sm text-tinta-2">
                  {estado}{paq.meta ? ` · ${paq.meta.total_preguntas} preguntas` : ""}
                </span>
              </span>
              <Icono n="volver" className="size-5 rotate-180 text-tinta-2 shrink-0" />
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="rounded-medio bg-papel-2 p-4 flex flex-col gap-1 text-sm">
              <p className="text-base font-bold">{estado}</p>
              {paq.meta ? (
                <>
                  <p className="text-tinta-2">{paq.meta.total_preguntas} preguntas</p>
                  <p className="text-tinta-2">Fecha: {cuando}</p>
                  {paq.faltanFiguras > 0 && (
                    <p className="text-tinta-2">
                      Imágenes: {paq.meta.figuras_listas} de {paq.meta.total_figuras}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-tinta-2">Sin preguntas guardadas en este celular.</p>
              )}
            </div>

            {pendientes > 0 && (
              <p role="status" className="rounded-medio bg-aviso-fondo text-aviso p-3 text-sm font-semibold">
                Tienes {pendientes} {pendientes === 1 ? "respuesta" : "respuestas"} sin enviar.
              </p>
            )}

            {error && <p role="alert" className="font-semibold text-mal text-sm">{error}</p>}

            {!activo ? (
              <button type="button" onClick={activar} className="btn btn-uva w-full">Activar</button>
            ) : (
              <div className="flex flex-col gap-3">
                <button
                  type="button"
                  onClick={actualizar}
                  disabled={ocupada || paq.fase === "descargando"}
                  className="btn btn-uva w-full"
                >
                  Actualizar ahora
                </button>
                <button
                  type="button"
                  onClick={desactivar}
                  disabled={ocupada}
                  className="btn btn-papel text-mal! w-full"
                >
                  {ocupada ? "Enviando pendientes…" : "Desactivar y borrar descarga"}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}

/** Botón compacto de cuenta en la cabecera de Inicio (solo visible con MOTOR_LOCAL=1). */
export function BotonCuentaSinInternet({ nombrePerfil }: { nombrePerfil: string }) {
  const paq = useSyncExternalStore(suscribirPaquete, leerEstadoPaqueteLocal, serverPaquete);
  const [abierta, setAbierta] = useState(false);

  useEffect(() => {
    if (leerEstadoPaqueteLocal().motor === null) {
      refrescarEstadoPaquete().catch(() => {});
    }
  }, []);

  if (paq.motor !== "local") return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierta(true)}
        aria-haspopup="dialog"
        className="toca min-h-11 px-3 rounded-medio border-2 border-linea bg-papel text-sm font-semibold flex items-center gap-1.5 shrink-0"
      >
        <Icono n="usuario" className="size-4" /> Cuenta
      </button>
      <HojaSinInternet
        abierta={abierta}
        vistaInicial="cuenta"
        nombrePerfil={nombrePerfil}
        alCerrar={() => setAbierta(false)}
      />
    </>
  );
}
