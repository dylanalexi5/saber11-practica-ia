"use client";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  CLAVE_STORAGE_SESION,
  deserializarSesion,
  limpiarSesionLocal,
  relojDetenido,
  type SesionLocal,
} from "@/lib/colaOffline";
import { descartarSesionActiva, estadoMotorLocal, progresoLocal, sesionReanudable } from "@/lib/motor";
import { Cuenta } from "@/components/Cuenta";
import { Empezar, YaHayUna } from "@/components/Empezar";
import { GuiaPrueba } from "@/components/Guia";
import { LineaPendientes } from "@/components/LineaPendientes";
import { BotonCuentaSinInternet, PrimerAvisoSinInternet, ProgresoSinInternet } from "@/components/SinInternet";
import { ESTADO_INICIAL_PAQUETE, leerEstadoPaqueteLocal, suscribirPaquete } from "@/lib/paquete";
import { leerEstadoSincroniaLocal, suscribirSincronia } from "@/lib/sincronia";
import { pedir, poner, precargar, quitar, rutaPreguntas } from "@/lib/datos";
import { SEGUNDOS_POR_ITEM } from "@/lib/calificacion";
import { enReloj } from "@/lib/fechas";
import { GUIA } from "@/lib/guia";
import { useDatos } from "@/lib/useDatos";
import { Aviso, Dibujo, Hueso, Icono, NOMBRE, ORDEN, Trazo } from "@/components/Ui";

function suscribirStorage(callback: () => void) {
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
}

function getSnapshotSesion(): string | null {
  return localStorage.getItem(CLAVE_STORAGE_SESION);
}

function getServerSnapshotSesion(): null {
  return null;
}

const CANTIDADES = [5, 10, 20, 30];
const MEZCLADAS = "";
const SYNC_SERVIDOR = {
  pendientes: 0,
  sincronizando: false,
  esperaMs: 0,
  fallos: 0,
  online: true,
  requiereAcceso: null,
  avisoRetirada: false,
} as const;
const getServerSnapshotSync = () => SYNC_SERVIDOR;
const getServerSnapshotPaquete = () => ESTADO_INICIAL_PAQUETE;

type Modo = "repaso" | "simulacro";
type Eje = { id: string; n: number; label: string };
type Prueba = { id: string; total: number; ejes: Eje[] };
type Perfil = { id: string; name: string };

const MODOS = [
  { id: "repaso", icono: "bien", nombre: "Práctica", detalle: "Te corrige al momento" },
  { id: "simulacro", icono: "reloj", nombre: "Simulacro", detalle: "Con reloj, nota al final" },
] as const;

function LectorAtajo({ alLeer }: { alLeer: (v: "rapida" | "repaso") => void }) {
  const sp = useSearchParams();
  const valor = sp.get("empezar");
  useEffect(() => {
    if (valor === "rapida" || valor === "repaso") alLeer(valor);
  }, [valor, alLeer]);
  return null;
}

export default function Inicio() {
  const router = useRouter();
  const { v: dPerfil, error: errPerfil } = useDatos<{ perfil: Perfil | null }>("/api/perfil", 60_000);
  const { v: datos, error: errDatos } = useDatos<{ total: number; pruebas: Prueba[] }>("/api/filtros", 10 * 60_000);
  const perfil = dPerfil?.perfil;
  const { v: progreso } = useDatos<{ para_repasar: number }>(perfil ? "/api/progreso" : null);
  const [pendientesMotor, setPendientesMotor] = useState<number | null>(null);
  const pendientes = pendientesMotor ?? progreso?.para_repasar ?? 0;
  const [errNombre, setErrNombre] = useState("");
  const [prueba, setPrueba] = useState<string>(MEZCLADAS);
  const [eje, setEje] = useState("");
  const [n, setN] = useState(10);
  const [modo, setModo] = useState<Modo>("repaso");
  const [atajo, setAtajo] = useState<"rapida" | "repaso" | null>(null);
  const sesionRaw = useSyncExternalStore(suscribirStorage, getSnapshotSesion, getServerSnapshotSesion);
  const [descartada, setDescartada] = useState(false);
  const [sesionMotor, setSesionMotor] = useState<SesionLocal | null>(null);
  const sync = useSyncExternalStore(suscribirSincronia, leerEstadoSincroniaLocal, getServerSnapshotSync);
  const hoja = useRef<HTMLDialogElement>(null);
  const sinRepasoRef = useRef<HTMLDialogElement>(null);
  const consumirAtajo = useCallback(() => {
    setAtajo(null);
    if (typeof window !== "undefined") window.history.replaceState(null, "", "/");
  }, []);
  const repasoListo = pendientesMotor !== null || progreso !== undefined;

  useEffect(() => {
    if (atajo !== "repaso" || !perfil || !datos || pendientes > 0) return;
    let vivo = true;
    (async () => {
      const est = await estadoMotorLocal().catch(() => null);
      if (!vivo) return;
      if (est?.motor === "local" && est.listo) {
        const prog = await progresoLocal().catch(() => null);
        if (!vivo) return;
        if (prog && prog.para_repasar > 0) {
          setPendientesMotor(prog.para_repasar);
          return;
        }
      } else {
        const fresco = await pedir<{ para_repasar: number }>("/api/progreso").catch(() => null);
        if (!vivo) return;
        if (fresco && fresco.para_repasar > 0) return;
      }
      consumirAtajo();
      if (sinRepasoRef.current && !sinRepasoRef.current.open) sinRepasoRef.current.showModal();
    })();
    return () => { vivo = false; };
  }, [atajo, perfil, datos, pendientes, consumirAtajo]);

  const paq = useSyncExternalStore(
    suscribirPaquete,
    leerEstadoPaqueteLocal,
    getServerSnapshotPaquete,
  );

  useEffect(() => {
    if (!perfil) return;
    let vivo = true;
    estadoMotorLocal().then(async (est) => {
      if (!vivo) return;
      if (est.motor !== "local" || !est.listo) {
        setPendientesMotor(null);
        setSesionMotor(null);
        return;
      }
      const [re, prog] = await Promise.all([
        sesionReanudable(),
        progresoLocal().catch(() => null),
      ]);
      if (!vivo) return;
      if (prog) setPendientesMotor(prog.para_repasar);
      if (re) {
        setSesionMotor({
          sessionId: re.sesion.id,
          modo: re.sesion.modo,
          questions: re.questions,
          indice: re.sesion.indice,
          hechas: re.hechas,
          restante: re.sesion.restante,
          termina_en: re.sesion.termina_en,
          guardadaEn: Date.parse(re.sesion.creada_el) || Date.now(),
        });
      }
    }).catch(() => {});
    return () => { vivo = false; };
  }, [perfil, sync.pendientes, paq.fase, paq.preferencia, paq.faltanFiguras]);

  const sesionActiva = useMemo(() => {
    if (descartada) return null;
    if (sesionMotor) return sesionMotor;
    if (!sesionRaw) return null;
    return deserializarSesion(sesionRaw);
  }, [descartada, sesionMotor, sesionRaw]);
  const respondidas = !!sesionActiva && sesionActiva.indice >= sesionActiva.questions.length;

  // La práctica rápida se adelanta cuando la pantalla ya está quieta: al tocar Empezar, está lista
  const rapida = datos ? Math.min(10, datos.total) : 0;
  useEffect(() => {
    if (!perfil || !rapida) return;
    router.prefetch("/practica");
    const t = setTimeout(() => precargar(rutaPreguntas({ n: rapida })), 1200);
    return () => clearTimeout(t);
  }, [perfil, rapida, router]);

  async function guardarNombre(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const nombre = String(new FormData(e.currentTarget).get("nombre") ?? "").trim();
    if (!nombre) return;
    const r = await fetch("/api/perfil", { method: "POST", body: JSON.stringify({ nombre }) }).catch(() => null);
    if (!r?.ok) return setErrNombre("No se pudo guardar el nombre. Inténtalo de nuevo.");
    quitar("/api/progreso"); // puede ser de otro perfil
    poner("/api/perfil", await r.json());
  }

  const adelantarRapida = useCallback(() => {
    if (rapida) precargar(rutaPreguntas({ n: rapida }));
  }, [rapida]);

  if (errPerfil || errDatos) {
    return (
      <Aviso titulo="No cargó">
        <p role="alert" className="text-tinta-2">Revisa la conexión e inténtalo otra vez.</p>
        <button onClick={() => location.reload()} className="btn btn-uva w-full max-w-xs">Intentar de nuevo</button>
      </Aviso>
    );
  }
  if (perfil === undefined || !datos) {
    return (
      <main aria-busy="true" className="max-w-md sm:max-w-2xl w-full mx-auto p-5 flex flex-col gap-4">
        <p role="status" className="sr-only">Cargando…</p>
        <Hueso className="h-9 w-48 mt-4" />
        <Hueso className="h-44 rounded-grande" />
        <Hueso className="h-6 w-36 mt-2" />
        <div className="grid grid-cols-2 gap-3">
          {[0, 1, 2, 3].map((k) => <Hueso key={k} className="h-36 rounded-grande" />)}
        </div>
      </main>
    );
  }

  if (perfil === null) {
    return (
      <main className="flex-1 w-full max-w-sm mx-auto flex flex-col items-center justify-center p-6 gap-4 text-center">
        <Trazo className="w-32" />
        <h1 className="text-3xl font-bold">¿Cómo te llamas?</h1>
        <p className="text-tinta-2">Con tu nombre guardamos tu progreso y lo que te falta repasar.</p>
        <form onSubmit={guardarNombre} className="w-full flex flex-col gap-4 mt-2">
          <input name="nombre" aria-label="Tu nombre" autoFocus required maxLength={40} placeholder="Tu nombre"
            autoComplete="given-name" className="campo text-center" />
          <button className="btn btn-uva">Continuar</button>
          {errNombre && <p role="alert" className="font-semibold text-mal">{errNombre}</p>}
        </form>
      </main>
    );
  }

  const actual = datos.pruebas.find((p) => p.id === prueba);
  const ejes = actual?.ejes ?? [];
  const disponibles = eje ? (ejes.find((e) => e.id === eje)?.n ?? 0) : (actual?.total ?? datos.total);
  // Con un filtro angosto (8 preguntas, p. ej.) solo quedaría "5"; se añade el total disponible
  // para que pueda repasarlas todas. Por encima de 30 ya hay opción suficiente.
  const opciones = CANTIDADES.filter((c) => c <= disponibles);
  if (disponibles > 0 && disponibles < Math.max(...CANTIDADES) && !opciones.includes(disponibles)) {
    opciones.push(disponibles);
    opciones.sort((a, b) => a - b);
  }
  if (!opciones.includes(n) && opciones.length) setN(opciones[opciones.length - 1]);

  function abrir(p: string, m: Modo = "repaso") {
    setPrueba(p);
    setEje("");
    setModo(m);
    hoja.current?.showModal();
  }

  // Al tocar el botón ya se van pidiendo: cuando la pantalla cambia, suelen estar listas
  function adelantar() {
    precargar(rutaPreguntas({ prueba, eje, n: Math.min(n, disponibles) }));
  }

  function empezar() {
    const p = new URLSearchParams({ n: String(Math.min(n, disponibles)) });
    if (prueba) p.set("prueba", prueba);
    if (eje) p.set("eje", eje);
    if (modo === "simulacro") p.set("modo", "simulacro");
    hoja.current?.close();
    router.push(`/practica?${p}`);
  }

  const total = (id: string) => datos.pruebas.find((p) => p.id === id)?.total ?? 0;
  // Las conocidas en su orden fijo; si el banco trae otra, va al final
  const lista = [...ORDEN.filter(total), ...datos.pruebas.map((p) => p.id).filter((id) => !NOMBRE[id])];
  const reloj = sesionActiva?.modo !== "simulacro" ? null : relojDetenido(sesionActiva) ? enReloj(sesionActiva.restante!) : "corre";
  const avance = sesionActiva ? Math.min(sesionActiva.indice / sesionActiva.questions.length, 1) : 0;

  return (
    <>
      <main className="max-w-md sm:max-w-2xl w-full mx-auto px-5 pt-5 sm:pt-10 pb-32 flex flex-col gap-5">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[2rem] font-extrabold wrap-anywhere">Hola, <span data-prueba="sociales"><span className="marca">{perfil.name}</span></span></h1>
            <p className="text-lg text-tinta-2">¿Qué practicamos hoy?</p>
            <LineaPendientes />
          </div>
          <BotonCuentaSinInternet nombrePerfil={perfil.name} />
        </header>

        <ProgresoSinInternet />

        <Cuenta />

        {sesionActiva && (
          <section aria-label="Sesión en curso" className="papel sube p-5 flex flex-col gap-3 border-2 border-uva">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-xl font-bold">
                {sesionActiva.modo === "simulacro" ? "Simulacro" : "Práctica"} {reloj === "corre" ? "en curso" : "en pausa"}
              </h2>
              <span className="text-sm text-tinta-2 shrink-0">
                {respondidas ? "Todas respondidas" : `Vas en la ${sesionActiva.indice + 1} de ${sesionActiva.questions.length}`}
              </span>
            </div>
            <div className="h-3 rounded-full bg-papel-2 overflow-hidden">
              <div className="trazo-crece h-full rounded-full bg-uva" style={{ width: `${avance * 100}%` }} />
            </div>
            {respondidas ? <p className="text-sm text-tinta-2">Solo falta ver tu resultado.</p>
              : reloj === "corre" ? <p className="text-sm text-aviso font-semibold">El reloj sigue corriendo.</p>
              : reloj && <p className="text-sm text-tinta-2">Reloj detenido: te quedan {reloj}.</p>}
            <div className="flex gap-2 mt-1">
              <Link href={`/practica?reanudar=1&modo=${sesionActiva.modo}`} className="btn btn-s btn-uva flex-1">
                {respondidas ? "Ver resultado" : "Seguir"}
              </Link>
              <button type="button" className="btn btn-s btn-papel"
                onClick={() => {
                  limpiarSesionLocal();
                  descartarSesionActiva().catch(() => {});
                  setSesionMotor(null);
                  setDescartada(true);
                  window.dispatchEvent(new Event("storage"));
                }}>
                Descartar
              </button>
            </div>
          </section>
        )}

        <section className="relative overflow-hidden rounded-grande bg-portada text-white p-5 pr-32 flex flex-col items-start gap-1">
          <h2 className="text-2xl font-bold">Práctica rápida</h2>
          <p className="leading-snug">{rapida} preguntas mezcladas. Te corrige al momento.</p>
          <Empezar href={`/practica?n=${rapida}`} titulo="Práctica rápida" className="btn btn-s btn-sol mt-3 mb-1"
            detalle={`${rapida} preguntas mezcladas. Te corrige al momento y puedes pausarla cuando quieras.`}
            autoAbrir={atajo === "rapida" && rapida > 0}
            onAutoAbrir={consumirAtajo}
            adelantar={adelantarRapida}>
            <Icono n="jugar" /> Empezar
          </Empezar>
          <Trazo className="w-36 absolute -right-2 -bottom-3" />
        </section>

        {pendientes > 0 && (
          <Empezar prueba="sociales" href="/practica?modo=pendientes" titulo="Repasar lo que te costó"
            detalle={`${pendientes === 1 ? "1 pregunta" : `${Math.min(pendientes, 10)} preguntas`} de las que fallaste o te costaron. Te corrige al momento.`}
            autoAbrir={atajo === "repaso" && repasoListo}
            onAutoAbrir={consumirAtajo}
            className="toca w-full rounded-grande bg-cf text-ct min-h-20 px-5 py-4 flex items-center gap-4 text-left">
            <span className="size-12 rounded-full bg-papel grid place-items-center shrink-0"><Icono n="repetir" className="size-6" /></span>
            <span className="flex-1 min-w-0">
              <span className="block font-titulo font-bold text-lg leading-tight">Repasar lo que te costó</span>
              <span className="block text-sm">{pendientes === 1 ? "1 pregunta te espera" : `${pendientes} preguntas te esperan`}</span>
            </span>
            <Icono n="volver" className="size-5 rotate-180" />
          </Empezar>
        )}

        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-bold">Elige una prueba</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {lista.map((id) => (
              <button key={id} onClick={() => abrir(id)} data-prueba={id} aria-haspopup="dialog"
                className="toca rounded-grande bg-cf text-ct p-4 min-h-36 flex flex-col items-start justify-between gap-3 text-left">
                <Dibujo prueba={id} className="size-14 -rotate-3" />
                <span>
                  <span className="block font-titulo font-bold text-lg leading-tight">{NOMBRE[id] ?? id}</span>
                  <span className="block text-sm">{total(id)} preguntas</span>
                </span>
              </button>
            ))}
            <button onClick={() => abrir(MEZCLADAS, "simulacro")} aria-haspopup="dialog"
              className="toca rounded-grande bg-papel border-2 border-dashed border-linea p-4 min-h-36 flex flex-col items-start justify-between gap-3 text-left">
              <span className="size-12 rounded-full bg-papel-2 grid place-items-center"><Icono n="reloj" className="size-7" /></span>
              <span>
                <span className="block font-titulo font-bold text-lg leading-tight">Simulacro</span>
                <span className="block text-sm text-tinta-2">Con reloj, como el examen</span>
              </span>
            </button>
          </div>
        </section>
      </main>

      <dialog ref={hoja} className="hoja" aria-labelledby="hoja-titulo" data-prueba={prueba || "mezcla"}
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <header className="bg-cf text-ct px-5 py-4 flex items-center gap-3 shrink-0">
          <Dibujo prueba={prueba || "mezcla"} className="size-12 -rotate-6" />
          <div className="flex-1 min-w-0">
            <h2 id="hoja-titulo" className="text-xl font-bold">{prueba ? (NOMBRE[prueba] ?? prueba) : "Todas mezcladas"}</h2>
            <p className="text-sm">{actual?.total ?? datos.total} preguntas</p>
          </div>
          <form method="dialog">
            <button aria-label="Cerrar" className="size-11 rounded-full bg-papel text-tinta grid place-items-center"><Icono n="cerrar" /></button>
          </form>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-5 flex flex-col gap-6">
          <fieldset>
            <legend className="font-titulo font-bold text-lg mb-2">¿Cómo?</legend>
            <div className="grid grid-cols-2 gap-2">
              {MODOS.map((m) => (
                <button key={m.id} type="button" aria-pressed={modo === m.id} onClick={() => setModo(m.id)}
                  className="elige p-3 flex flex-col gap-1 min-h-24">
                  <span className="flex items-center gap-2 font-titulo font-bold text-lg"><Icono n={m.icono} /> {m.nombre}</span>
                  <span className="text-sm">{m.detalle}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="font-titulo font-bold text-lg mb-2">¿Cuántas preguntas?</legend>
            <div className="grid grid-cols-4 gap-2">
              {opciones.map((c) => (
                <button key={c} type="button" aria-pressed={n === c} onClick={() => setN(c)}
                  className="elige min-h-14 text-center! font-titulo font-bold text-xl">{c}</button>
              ))}
            </div>
            {opciones.length === 0 && <p className="text-sm text-tinta-2">Solo hay {disponibles} pregunta(s) con este filtro.</p>}
          </fieldset>

          {ejes.length > 0 && (
            <fieldset>
              <legend className="font-titulo font-bold text-lg mb-2">
                ¿De qué tema? <span className="font-sans font-normal text-base text-tinta-2">Si quieres</span>
              </legend>
              <div className="flex flex-col gap-2">
                <button type="button" aria-pressed={eje === ""} onClick={() => setEje("")} className="elige min-h-12 px-4 py-2 font-semibold">
                  Todos
                </button>
                {ejes.map((e) => (
                  <button key={e.id} type="button" aria-pressed={eje === e.id} onClick={() => setEje(e.id)}
                    className="elige min-h-12 px-4 py-3 flex items-start gap-3 text-[0.9375rem] leading-snug">
                    <span className="flex-1 min-w-0">{e.label}</span>
                    <span className="text-tinta-2 tabular-nums">{e.n}</span>
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {modo === "simulacro" && (
            <p className="rounded-medio bg-papel-2 p-4 text-sm">
              Al entrar empieza a correr el reloj: {Math.round((Math.min(n, disponibles) * SEGUNDOS_POR_ITEM) / 60)} minutos. Puedes pausarlo al salir.
            </p>
          )}
          {sesionActiva && <YaHayUna s={sesionActiva} />}

          {prueba && GUIA[prueba] && (
            <details key={prueba} className="guia shrink-0 rounded-medio border-2 border-linea overflow-hidden">
              <summary className="min-h-14 px-4 flex items-center gap-2 font-titulo font-bold text-lg">
                <Icono n="ayuda" /> <span className="flex-1">Qué evalúa esta prueba</span> <Icono n="abajo" className="flecha size-5" />
              </summary>
              <div className="px-4 pb-4 pt-1"><GuiaPrueba id={prueba} /></div>
            </details>
          )}
        </div>

        <footer className="shrink-0 px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] border-t-2 border-papel-2">
          <p className="text-center text-sm text-tinta-2 mb-2">
            {modo === "simulacro" ? "Simulacro" : "Práctica"} de {Math.min(n, disponibles)}. ¿Empezamos ahora?
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => hoja.current?.close()} className="btn btn-papel px-4!">Después</button>
            <button onClick={empezar} onPointerDown={adelantar} disabled={disponibles === 0} className="btn btn-uva flex-1 px-3!">Empezar ahora</button>
          </div>
        </footer>
      </dialog>

      <Suspense fallback={null}>
        <LectorAtajo alLeer={setAtajo} />
      </Suspense>

      <PrimerAvisoSinInternet perfilId={perfil.id} bloqueado={atajo !== null} />

      <dialog ref={sinRepasoRef} className="hoja" aria-labelledby="sin-repaso-titulo"
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <div className="overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col gap-4">
          <div>
            <p className="text-tinta-2">Repasar lo que te costó</p>
            <h2 id="sin-repaso-titulo" className="text-2xl font-bold">No tienes pendientes ahora</h2>
          </div>
          <p>Cuando falles o marques alguna pregunta, aparecerá aquí para repasarla. ¿Quieres hacer una práctica rápida?</p>
          {rapida > 0 && (
            <button type="button" onClick={() => { sinRepasoRef.current?.close(); router.push(`/practica?n=${rapida}`); }} className="btn btn-uva w-full">
              Empezar práctica rápida
            </button>
          )}
          <button type="button" onClick={() => sinRepasoRef.current?.close()} className="btn btn-papel w-full">Después</button>
        </div>
      </dialog>
    </>
  );
}
