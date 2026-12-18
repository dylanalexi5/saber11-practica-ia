"use client";
import { useState } from "react";
import { MAX_DETALLE, MOTIVOS } from "@/lib/reporte";

type Estado = "abierto" | "enviando" | "enviado" | "error";

/** Aviso de una pregunta mal transcrita. Va dentro del menú de la pregunta. */
export function Reportar({ questionId, alCerrar }: { questionId: string; alCerrar: () => void }) {
  const [estado, setEstado] = useState<Estado>("abierto");

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const datos = new FormData(e.currentTarget);
    setEstado("enviando");
    try {
      const r = await fetch("/api/reportes", {
        method: "POST",
        body: JSON.stringify({ question_id: questionId, motivo: datos.get("motivo"), detalle: datos.get("detalle") }),
      });
      setEstado(r.ok ? "enviado" : "error");
    } catch {
      setEstado("error"); // sin red: el formulario sigue abierto con lo que escribió
    }
  }

  if (estado === "enviado") {
    return <p role="status" className="sube text-sm font-semibold text-bien">Gracias, quedó anotado para revisarla.</p>;
  }
  return (
    <form onSubmit={enviar} className="flex flex-col gap-3">
      <label className="font-titulo font-bold flex flex-col gap-2">
        ¿Qué está mal?
        <select name="motivo" className="campo font-sans font-normal">
          {Object.entries(MOTIVOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <input name="detalle" maxLength={MAX_DETALLE} aria-label="Detalle (opcional)" placeholder="Cuéntame más (opcional)" className="campo" />
      {estado === "error" && <p role="alert" className="text-sm text-mal">No se pudo enviar. Inténtalo de nuevo.</p>}
      <div className="flex gap-2">
        <button disabled={estado === "enviando"} className="btn btn-s btn-uva flex-1">
          {estado === "enviando" ? "Enviando…" : "Enviar"}
        </button>
        <button type="button" onClick={alCerrar} className="btn btn-s btn-papel">Cancelar</button>
      </div>
    </form>
  );
}
