"use client";
import { useRef, useState } from "react";
import { GuiaPrueba } from "@/components/Guia";
import { Reportar } from "@/components/Reportar";
import { Icono } from "@/components/Ui";
import { GUIA } from "@/lib/guia";

export type Marca = "guardar" | "quitar";
type Vista = "menu" | "hecha" | "guia" | "reporte";

const TITULO: Record<Vista, string> = {
  menu: "Esta pregunta", hecha: "¿Qué hacemos con ella?", guia: "Qué evalúa esta prueba", reporte: "Avisar de un error",
};

/** Todo lo que se puede hacer con una pregunta, en un solo botón y una sola hoja. */
export function MenuPregunta({ id, prueba, ayuda, alCambiar }: {
  id: string; prueba: string;
  /** En simulacro no hay ayudas: solo avisar de un error. */
  ayuda: boolean;
  /** Sin ella (ya respondida) no se ofrece cambiarla. Devuelve si se pudo. */
  alCambiar?: (marca: Marca) => Promise<boolean>;
}) {
  const hoja = useRef<HTMLDialogElement>(null);
  const [vista, setVista] = useState<Vista>("menu");
  const [enviando, setEnviando] = useState<Marca | null>(null);
  const [error, setError] = useState(false);

  function abrir() {
    setVista(ayuda ? "menu" : "reporte");
    setError(false);
    hoja.current?.showModal();
  }

  async function elegir(marca: Marca) {
    setEnviando(marca);
    setError(false);
    const listo = await alCambiar?.(marca);
    setEnviando(null);
    if (listo) hoja.current?.close();
    else setError(true);
  }

  const fila = "min-h-16 w-full px-2 py-2 flex items-center gap-4 text-left font-titulo font-semibold text-lg rounded-medio";
  return (
    <>
      <button type="button" onClick={abrir} aria-haspopup="dialog" aria-label="Más opciones de esta pregunta"
        className="-my-2 -mr-3 size-12 rounded-full grid place-items-center">
        <Icono n="mas" className="size-6 [stroke-width:3.6]" />
      </button>
      <dialog ref={hoja} className="hoja text-left" aria-label={TITULO[vista]}
        onClick={(e) => e.target === e.currentTarget && !enviando && e.currentTarget.close()}
        onCancel={(e) => enviando && e.preventDefault()}>
        <header className="px-5 pt-4 pb-2 flex items-center gap-2 shrink-0 text-tinta">
          {ayuda && vista !== "menu" && (
            <button type="button" onClick={() => setVista("menu")} disabled={!!enviando} aria-label="Atrás" className="-ml-3 size-11 rounded-full grid place-items-center">
              <Icono n="volver" className="size-6" />
            </button>
          )}
          <h2 className="flex-1 min-w-0 text-xl font-bold">{TITULO[vista]}</h2>
          <button type="button" onClick={() => hoja.current?.close()} disabled={!!enviando} aria-label="Cerrar"
            className="size-11 rounded-full bg-papel-2 grid place-items-center"><Icono n="cerrar" /></button>
        </header>

        <div key={vista} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pt-1 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-tinta">
          {vista === "menu" && (
            <ul className="divide-y-2 divide-papel-2">
              {alCambiar && (
                <li><button type="button" className={fila} onClick={() => setVista("hecha")}><Icono n="bien" className="size-6 text-enlace" /> Ya la resolví</button></li>
              )}
              {GUIA[prueba] && (
                <li><button type="button" className={fila} onClick={() => setVista("guia")}><Icono n="ayuda" className="size-6 text-enlace" /> Qué evalúa</button></li>
              )}
              <li><button type="button" className={fila} onClick={() => setVista("reporte")}><Icono n="bandera" className="size-6 text-enlace" /> Avisar de un error</button></li>
            </ul>
          )}
          {vista === "hecha" && (
            <div className="flex flex-col gap-3">
              <button type="button" onClick={() => elegir("guardar")} disabled={!!enviando} className="elige shrink-0 px-4 py-3 min-h-18">
                <span className="block font-titulo font-bold text-lg">{enviando === "guardar" ? "Guardando…" : "Guardarla"}</span>
                <span className="block text-sm text-tinta-2">Queda en tu repaso para después.</span>
              </button>
              <button type="button" onClick={() => elegir("quitar")} disabled={!!enviando} className="elige shrink-0 px-4 py-3 min-h-18">
                <span className="block font-titulo font-bold text-lg">{enviando === "quitar" ? "Quitando…" : "Quitarla"}</span>
                <span className="block text-sm text-tinta-2">No te vuelve a salir.</span>
              </button>
              {error && <p role="alert" className="font-semibold text-mal">No se pudo. Revisa la conexión e inténtalo otra vez.</p>}
            </div>
          )}
          {vista === "guia" && <div data-prueba={prueba}><GuiaPrueba id={prueba} /></div>}
          {vista === "reporte" && <Reportar questionId={id} alCerrar={() => hoja.current?.close()} />}
        </div>
      </dialog>
    </>
  );
}

const dia = (iso: string) => new Date(iso).toLocaleDateString("es-CO", { day: "numeric", month: "short" });

/** Una línea, sin ventana: si la quiere hacer otra vez, solo responde. */
export function YaHecha({ fecha, alCambiar }: { fecha: string; alCambiar: () => Promise<boolean> }) {
  const [estado, setEstado] = useState<"" | "cambiando" | "error">("");
  return (
    <div className="pl-4 pr-2 min-h-12 flex items-center justify-between gap-3 border-b border-linea text-sm">
      <p className="text-tinta-2" role={estado === "error" ? "alert" : undefined}>
        {estado === "error" ? "No se pudo cambiar." : `Ya la hiciste el ${dia(fecha)}`}
      </p>
      <button type="button" disabled={estado === "cambiando"}
        onClick={async () => { setEstado("cambiando"); if (!(await alCambiar())) setEstado("error"); }}
        className="min-h-12 px-2 font-semibold text-enlace shrink-0">
        {estado === "cambiando" ? "Cambiando…" : "Cambiarla"}
      </button>
    </div>
  );
}
