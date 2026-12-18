"use client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Empezar } from "@/components/Empezar";
import { LineaPendientes } from "@/components/LineaPendientes";
import { Quitadas } from "@/components/Quitadas";
import { Reiniciar } from "@/components/Reiniciar";
import { HojaSinInternet } from "@/components/SinInternet";
import { estadoMotorLocal, progresoLocal } from "@/lib/motor";
import { leerEstadoSincroniaLocal, suscribirSincronia } from "@/lib/sincronia";
import {
  activarSinInternet,
  descargarPaquete,
  ESTADO_INICIAL_PAQUETE,
  leerEstadoPaqueteLocal,
  refrescarEstadoPaquete,
  sincronizarPaqueteSiConviene,
  suscribirPaquete,
  textoAntiguedad,
} from "@/lib/paquete";
import { useDatos } from "@/lib/useDatos";
import { Anillo, Aviso, Dibujo, Hueso, Icono, NOMBRE, ORDEN } from "@/components/Ui";

type PorPrueba = { id: string; total: number; aciertos: number; pct: number };
type Sesion = { id: string; fecha: string; terminada: boolean; total: number; aciertos: number };
type Datos = {
  perfil: { name: string }; total: number; aciertos: number; pct: number;
  para_repasar: number; quitadas?: number; por_prueba: PorPrueba[]; sesiones: Sesion[];
};

const POCAS = 10; // por debajo, un porcentaje se mueve demasiado con cada respuesta

const fecha = (iso: string) =>
  new Date(iso).toLocaleDateString("es-CO", { weekday: "short", day: "numeric", month: "short" });

const serverPaquete = () => ESTADO_INICIAL_PAQUETE;

function LineaSinInternet() {
  const paq = useSyncExternalStore(suscribirPaquete, leerEstadoPaqueteLocal, serverPaquete);
  const [abierta, setAbierta] = useState(false);

  useEffect(() => {
    if (leerEstadoPaqueteLocal().fase !== "error") {
      refrescarEstadoPaquete().catch(() => {});
    }
    sincronizarPaqueteSiConviene().catch(() => {});
  }, []);

  if (paq.motor !== "local") return <LineaPendientes />;

  let cuerpo: React.ReactNode;
  if (paq.fase === "descargando") {
    const conteo = paq.progreso && paq.progreso.total > 0 ? ` (${paq.progreso.listas} de ${paq.progreso.total})` : "";
    cuerpo = <span>Guardando preguntas para practicar sin internet…{conteo}</span>;
  } else if (paq.preferencia !== "si") {
    cuerpo = <span>Sin internet: no activado.</span>;
  } else if (paq.fase === "listo" && paq.meta) {
    const cuando = textoAntiguedad(paq.meta.descargado_el);
    cuerpo = (
      <span>
        {paq.meta.total_preguntas} preguntas disponibles sin internet
        {cuando ? ` · ${cuando}` : ""}
      </span>
    );
  } else if (paq.fase === "pausado") {
    cuerpo = (
      <>
        <span>Descarga en pausa{paq.faltanFiguras > 0 ? ` (faltan ${paq.faltanFiguras} imágenes)` : ""}.</span>
        <button type="button" onClick={() => descargarPaquete({ aceptarDatos: true })} className="min-h-11 font-semibold text-enlace underline">
          Completar
        </button>
      </>
    );
  } else if (paq.fase === "pendiente_datos") {
    cuerpo = (
      <>
        <span>Preguntas sin descargar (estás con datos móviles).</span>
        <button type="button" onClick={() => descargarPaquete({ aceptarDatos: true })} className="min-h-11 font-semibold text-enlace underline">
          Descargar con datos
        </button>
      </>
    );
  } else if (paq.fase === "error") {
    cuerpo = (
      <>
        <span role="alert">No se pudieron guardar las preguntas para usar sin internet.</span>
        <button type="button" onClick={() => descargarPaquete({ aceptarDatos: true })} className="min-h-11 font-semibold text-enlace underline">
          Reintentar
        </button>
      </>
    );
  } else {
    cuerpo = (
      <>
        <span>Preguntas aún sin guardar para usar sin internet.</span>
        <button type="button" onClick={() => activarSinInternet()} className="min-h-11 font-semibold text-enlace underline">
          Guardar ahora
        </button>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-tinta-2 flex flex-wrap items-center gap-x-2">
        {cuerpo}
        <button type="button" onClick={() => setAbierta(true)} aria-haspopup="dialog" className="min-h-11 font-semibold text-enlace underline">
          Sin internet
        </button>
      </p>
      <LineaPendientes />
      <HojaSinInternet abierta={abierta} vistaInicial="sin_internet" alCerrar={() => setAbierta(false)} />
    </div>
  );
}

const SYNC_SERVIDOR = {
  pendientes: 0,
  sincronizando: false,
  esperaMs: 0,
  fallos: 0,
  online: true,
  requiereAcceso: null,
  avisoRetirada: false,
} as const;
const serverSync = () => SYNC_SERVIDOR;

export default function Progreso() {
  const { v: dServidor, error } = useDatos<Datos>("/api/progreso");
  const paq = useSyncExternalStore(suscribirPaquete, leerEstadoPaqueteLocal, serverPaquete);
  const sync = useSyncExternalStore(suscribirSincronia, leerEstadoSincroniaLocal, serverSync);
  const [localDatos, setLocalDatos] = useState<Datos | null>(null);
  const [motorLocalActivo, setMotorLocalActivo] = useState(false);

  const cargarProgresoLocal = useCallback(async () => {
    const est = await estadoMotorLocal();
    if (est.motor === "local" && est.listo) {
      const p = await progresoLocal().catch(() => null);
      if (p) {
        setMotorLocalActivo(true);
        setLocalDatos(p);
        return;
      }
    }
    setMotorLocalActivo(false);
    setLocalDatos(null);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      cargarProgresoLocal();
    }, 0);
    return () => clearTimeout(t);
  }, [cargarProgresoLocal, paq.fase, paq.preferencia, paq.motor, paq.meta?.version, paq.faltanFiguras, sync.pendientes]);

  const d = motorLocalActivo ? localDatos : dServidor;
  const hayError = !motorLocalActivo && error;

  if (hayError) {
    return (
      <>
        <Aviso titulo="No cargó">
          <p role="alert" className="text-tinta-2">No se pudo cargar tu progreso.</p>
          <button onClick={() => location.reload()} className="btn btn-uva w-full max-w-xs">Intentar de nuevo</button>
        </Aviso>
        </>
    );
  }
  if (!d) {
    return (
      <>
        <main aria-busy="true" className="max-w-md w-full mx-auto p-5 flex flex-col gap-4">
          <p role="status" className="sr-only">Cargando…</p>
          <Hueso className="h-9 w-48" />
          <Hueso className="h-36 rounded-grande" />
          {[0, 1, 2, 3].map((k) => <Hueso key={k} className="h-20 rounded-grande" />)}
        </main>
        </>
    );
  }
  if (d.total === 0) {
    return (
      <>
        <Aviso animo="hola" titulo="Aquí verás cómo vas">
          <p className="text-tinta-2">Todavía no has respondido ninguna pregunta. Con la primera práctica empieza a llenarse.</p>
          <Link href="/" className="btn btn-uva w-full max-w-xs">Elegir práctica</Link>
          <LineaSinInternet />
        </Aviso>
        </>
    );
  }

  const de = new Map(d.por_prueba.map((p) => [p.id, p]));
  const lista = [...ORDEN, ...d.por_prueba.map((p) => p.id).filter((id) => !NOMBRE[id])];

  return (
    <>
      <main className="max-w-md lg:max-w-4xl w-full mx-auto px-5 pt-5 pb-32 flex flex-col gap-5">
        <h1 className="text-[2rem] font-extrabold">Mi progreso</h1>

        <section className="rounded-grande bg-portada text-white p-5 flex items-center gap-5">
          <Anillo parte={d.aciertos} total={d.total} fondo="rgb(255 255 255 / 22%)" color="#ffcf70" className="size-28">
            <span className="text-2xl font-extrabold">{d.pct} %</span>
          </Anillo>
          <p className="flex-1 min-w-0 leading-snug">
            <span className="block font-titulo font-bold text-2xl">{d.aciertos} de {d.total}</span>
            respuestas correctas en todo lo que has practicado
          </p>
        </section>

        {d.para_repasar > 0 && (
          <Empezar prueba="sociales" href="/practica?modo=pendientes" titulo="Repasar lo que te costó"
            detalle={`${d.para_repasar === 1 ? "1 pregunta" : `${Math.min(d.para_repasar, 10)} preguntas`} de las que fallaste o te costaron. Te corrige al momento.`}
            className="toca w-full rounded-grande bg-cf text-ct min-h-20 px-5 py-4 flex items-center gap-4 text-left">
            <span className="size-12 rounded-full bg-papel grid place-items-center shrink-0"><Icono n="repetir" className="size-6" /></span>
            <span className="flex-1 min-w-0">
              <span className="block font-titulo font-bold text-lg leading-tight">Tienes {d.para_repasar} para repasar</span>
              <span className="block text-sm">Las que te costaron vuelven primero</span>
            </span>
            <Icono n="volver" className="size-5 rotate-180" />
          </Empezar>
        )}

        <div className="grid gap-6 lg:grid-cols-2 items-start">
          <section className="flex flex-col gap-3">
            <h2 className="text-xl font-bold">Por prueba</h2>
            <ul className="flex flex-col gap-3">
              {lista.map((id) => {
                const p = de.get(id);
                return (
                  <li key={id} data-prueba={id} className="papel p-4 flex items-center gap-4">
                    <span className="size-13 rounded-medio bg-cf grid place-items-center shrink-0"><Dibujo prueba={id} className="size-9" /></span>
                    <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="font-bold leading-tight">{NOMBRE[id] ?? id}</h3>
                        {p && <span className="font-titulo font-bold text-lg tabular-nums">{p.pct} %</span>}
                      </div>
                      {p ? (
                        <>
                          <div aria-hidden="true" className="h-3 rounded-full bg-papel-2 overflow-hidden">
                            <div className="trazo-crece h-full rounded-full bg-cb" style={{ width: `${p.pct}%` }} />
                          </div>
                          <p className="text-sm text-tinta-2">
                            {p.aciertos} de {p.total} correctas{p.total < POCAS && ". Aún son pocas respuestas"}
                          </p>
                        </>
                      ) : (
                        <p className="text-sm text-tinta-2">Sin practicar todavía</p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="text-xl font-bold">Tus últimas sesiones</h2>
            <ul className="papel px-4 divide-y-2 divide-papel-2">
              {d.sesiones.map((s) => (
                <li key={s.id} className="py-3 flex items-center gap-3">
                  <div className="w-28 shrink-0 text-sm leading-tight">
                    <p className="font-semibold">{fecha(s.fecha)}</p>
                    {!s.terminada && <p className="text-tinta-2">Sin terminar</p>}
                  </div>
                  <div aria-hidden="true" className="flex-1 h-2.5 rounded-full bg-papel-2 overflow-hidden">
                    <div className="trazo-crece h-full rounded-full bg-uva" style={{ width: `${(s.aciertos / s.total) * 100}%` }} />
                  </div>
                  <p className="w-16 shrink-0 text-right text-sm font-semibold tabular-nums">{s.aciertos} de {s.total}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>

        {!!d.quitadas && <Quitadas n={d.quitadas} local={motorLocalActivo} alCambiar={cargarProgresoLocal} />}
        <LineaSinInternet />
        <Reiniciar respuestas={d.total} />
      </main>
    </>
  );
}
