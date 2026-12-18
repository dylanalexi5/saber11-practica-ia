"use client";
import { useRef, useState, useSyncExternalStore } from "react";
import { Icono } from "@/components/Ui";
import { diaColombia } from "@/lib/cupo";
import { CALENDARIOS, diasHasta, enSemanas, esFecha, fechaLarga } from "@/lib/fechas";

const CLAVE = "icfes_fecha_examen";

function mirarFecha(f: () => void) {
  window.addEventListener("storage", f);
  return () => window.removeEventListener("storage", f);
}
function leerFecha(): string | null {
  try {
    const s = localStorage.getItem(CLAVE);
    return esFecha(s) ? s : null;
  } catch {
    return null;
  }
}
/** El día cambia solo: si deja la app abierta a medianoche, la cuenta baja. */
function mirarDia(f: () => void) {
  const t = setInterval(f, 60_000);
  document.addEventListener("visibilitychange", f);
  return () => {
    clearInterval(t);
    document.removeEventListener("visibilitychange", f);
  };
}
const hoyEnColombia = () => diaColombia(new Date());

/** Cuánto falta para el examen. La fecha la elige ella y se queda en este celular. */
export function Cuenta() {
  const fecha = useSyncExternalStore(mirarFecha, leerFecha, () => null);
  const hoy = useSyncExternalStore(mirarDia, hoyEnColombia, () => null);
  const hoja = useRef<HTMLDialogElement>(null);
  const [otra, setOtra] = useState("");

  function elegir(f: string | null) {
    try {
      if (f) localStorage.setItem(CLAVE, f);
      else localStorage.removeItem(CLAVE);
    } catch {}
    window.dispatchEvent(new Event("storage"));
    hoja.current?.close();
  }

  if (!hoy) return null;
  const dias = fecha ? diasHasta(fecha, hoy) : null;
  const vigentes = CALENDARIOS.filter((c) => diasHasta(c.examen, hoy) >= 0);

  return (
    <>
      <button type="button" onClick={() => { setOtra(fecha ?? ""); hoja.current?.showModal(); }} aria-haspopup="dialog"
        className="toca papel w-full min-h-20 px-5 py-4 flex items-center gap-4 text-left">
        {dias !== null && dias > 0 ? (
          <>
            <span className="font-titulo font-extrabold text-4xl leading-none text-enlace tabular-nums">{dias}</span>
            <span className="flex-1 min-w-0">
              <span className="block font-titulo font-bold text-lg leading-tight">{dias === 1 ? "día para tu examen" : "días para tu examen"}</span>
              <span className="block text-sm text-tinta-2">{enSemanas(dias) || fechaLarga(fecha!)}</span>
            </span>
          </>
        ) : (
          <>
            <span className="size-12 rounded-full bg-uva-fondo text-enlace grid place-items-center shrink-0"><Icono n="calendario" className="size-6" /></span>
            <span className="flex-1 min-w-0">
              <span className="block font-titulo font-bold text-lg leading-tight">
                {dias === 0 ? "¡Hoy es tu examen!" : dias !== null ? "Tu examen ya pasó" : "¿Cuándo es tu examen?"}
              </span>
              <span className="block text-sm text-tinta-2">
                {dias === 0 ? "Respira y lee cada pregunta con calma." : dias !== null ? "Toca para elegir otra fecha." : "Elige la fecha y verás cuánto falta."}
              </span>
            </span>
          </>
        )}
        <Icono n="volver" className="size-5 rotate-180 text-tinta-2" />
      </button>

      <dialog ref={hoja} className="hoja" aria-labelledby="cuenta-titulo"
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <header className="bg-uva-fondo text-enlace px-5 py-4 flex items-center gap-3 shrink-0">
          <Icono n="calendario" className="size-8" />
          <h2 id="cuenta-titulo" className="flex-1 min-w-0 text-xl font-bold">¿Cuándo es tu examen?</h2>
          <form method="dialog">
            <button aria-label="Cerrar" className="size-11 rounded-full bg-papel text-tinta grid place-items-center"><Icono n="cerrar" /></button>
          </form>
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col gap-3">
          {vigentes.map((c) => (
            <button key={c.id} type="button" aria-pressed={fecha === c.examen} onClick={() => elegir(c.examen)}
              className="elige shrink-0 px-4 py-3 min-h-16">
              <span className="block font-titulo font-bold text-lg leading-tight first-letter:uppercase">{fechaLarga(c.examen)}</span>
              <span className="block text-sm text-tinta-2">{c.nombre}</span>
            </button>
          ))}
          <p className="text-xs text-tinta-2">Fechas del Icfes. Si presentas otro año, aún no las ha publicado: puedes poner una aproximada.</p>
          <form onSubmit={(e) => { e.preventDefault(); if (esFecha(otra) && diasHasta(otra, hoy) >= 0) elegir(otra); }} className="flex flex-col gap-2">
            <label htmlFor="otra-fecha" className="font-titulo font-bold text-lg">Otra fecha</label>
            <div className="flex gap-2">
              <input id="otra-fecha" type="date" min={hoy} value={otra} onChange={(e) => setOtra(e.target.value)} required className="campo flex-1 min-w-0" />
              <button className="btn btn-s btn-uva min-h-14">Guardar</button>
            </div>
          </form>
          {fecha && (
            <button type="button" onClick={() => elegir(null)} className="min-h-12 font-semibold text-enlace underline">Quitar la cuenta regresiva</button>
          )}
        </div>
      </dialog>
    </>
  );
}
