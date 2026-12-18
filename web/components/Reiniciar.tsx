"use client";
import { useRef, useState } from "react";
import { limpiarEstadoPerfilLocal } from "@/lib/bd";
import { obtenerColaLocal, olvidarTodoLocal, sincronizarColaLocal } from "@/lib/colaOffline";
import { olvidarDatos } from "@/lib/datos";
import { contarPendientesTotales, sincronizarSalida } from "@/lib/sincronia";
import { Icono } from "@/components/Ui";

/** Empezar de cero, con confirmación. Se bloquea si hay cambios locales sin enviar al servidor. */
export function Reiniciar({ respuestas }: { respuestas: number }) {
  const hoja = useRef<HTMLDialogElement>(null);
  const [segura, setSegura] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [pendientes, setPendientes] = useState(0);
  const [error, setError] = useState("");

  async function abrir() {
    setSegura(false);
    setError("");
    const totalPendientes = await contarPendientesTotales().catch(() => obtenerColaLocal().length);
    setPendientes(totalPendientes);
    hoja.current?.showModal();
  }

  async function reiniciar() {
    setEnviando(true);
    setError("");
    // Lo que falte por enviar es del progreso que se archiva: debe llegar antes de archivar.
    await sincronizarColaLocal().catch(() => null);
    await sincronizarSalida().catch(() => null);
    const restantes = await contarPendientesTotales().catch(() => obtenerColaLocal().length);
    setPendientes(restantes);
    if (restantes > 0) {
      setEnviando(false);
      setError(`Tienes ${restantes} ${restantes === 1 ? "cambio" : "cambios"} sin enviar. Conéctate para enviarlos antes de empezar de cero.`);
      return;
    }

    const r = await fetch("/api/reiniciar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmar: true }),
    }).catch(() => null);
    if (r?.ok) {
      olvidarTodoLocal();
      olvidarDatos();
      await limpiarEstadoPerfilLocal().catch(() => {});
      location.replace("/");
      return;
    }
    setEnviando(false);
    setError(r ? "No se pudo reiniciar. Tu progreso sigue igual." : "Sin conexión. No se cambió nada.");
  }

  return (
    <section className="flex flex-col items-start gap-1 border-t-2 border-linea pt-5">
      <button type="button" onClick={abrir} aria-haspopup="dialog"
        className="min-h-12 flex items-center gap-2 font-titulo font-bold text-mal">
        <Icono n="repetir" /> Empezar de cero
      </button>
      <p className="text-sm text-tinta-2">Vuelve todo a cero, como el primer día.</p>

      <dialog ref={hoja} className="hoja" aria-labelledby="reiniciar-titulo"
        onClick={(e) => e.target === e.currentTarget && !enviando && e.currentTarget.close()}
        onCancel={(e) => enviando && e.preventDefault()}>
        <div className="overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col gap-4">
          <h2 id="reiniciar-titulo" className="text-2xl font-bold">¿Empezar de cero?</h2>
          <ul className="flex flex-col gap-2">
            <li>{respuestas === 1 ? "Tu respuesta deja" : `Tus ${respuestas} respuestas dejan`} de contar en Mi progreso.</li>
            <li>Se vacía lo que tenías para repasar.</li>
            <li>Se cierra la práctica o el simulacro que esté a medias.</li>
          </ul>
          <p className="text-sm text-tinta-2">Desde la app no se puede deshacer.</p>
          {pendientes > 0 && (
            <p role="alert" className="rounded-medio bg-aviso-fondo text-aviso p-3 text-sm font-semibold">
              Hay {pendientes} {pendientes === 1 ? "cambio" : "cambios"} por enviar. Al pulsar el botón intentaremos enviarlos; sin internet no se puede empezar de cero.
            </p>
          )}
          <label className="min-h-12 flex items-center gap-3 font-semibold">
            <input type="checkbox" checked={segura} disabled={enviando} onChange={(e) => setSegura(e.target.checked)} className="size-6 shrink-0 accent-(--mal)" />
            Sí, quiero empezar de cero
          </label>
          {error && <p role="alert" className="font-semibold text-mal">{error}</p>}
          <button type="button" onClick={reiniciar} disabled={!segura || enviando} className="btn btn-mal w-full">
            {enviando ? "Reiniciando…" : "Empezar de cero"}
          </button>
          <button type="button" onClick={() => hoja.current?.close()} disabled={enviando} className="btn btn-papel w-full">Cancelar</button>
        </div>
      </dialog>
    </section>
  );
}
