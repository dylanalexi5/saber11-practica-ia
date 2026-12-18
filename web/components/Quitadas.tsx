"use client";
import { useState } from "react";
import { descartarPrecargas, pedir } from "@/lib/datos";
import { incluirQuitadas } from "@/lib/motor";

/** Deshacer los «quitar», todos de una vez. */
export function Quitadas({
  n,
  local = false,
  alCambiar,
}: {
  n: number;
  local?: boolean;
  alCambiar?: () => Promise<void> | void;
}) {
  const [estado, setEstado] = useState<"" | "enviando" | "error">("");
  async function volver() {
    setEstado("enviando");
    if (local) {
      try {
        await incluirQuitadas();
        descartarPrecargas();
        await alCambiar?.();
        setEstado("");
      } catch {
        setEstado("error");
      }
      return;
    }
    const r = await fetch("/api/cambiar", { method: "DELETE" }).catch(() => null);
    if (!r?.ok) return setEstado("error");
    descartarPrecargas();
    await pedir("/api/progreso").catch(() => {});
    setEstado("");
  }
  return (
    <p className="text-sm text-tinta-2 flex flex-wrap items-center gap-x-3">
      {n === 1 ? "Quitaste 1 pregunta." : `Quitaste ${n} preguntas.`}
      <button type="button" onClick={volver} disabled={estado === "enviando"} className="min-h-12 font-semibold text-enlace underline">
        {estado === "enviando" ? "Un momento…" : "Volver a incluirlas"}
      </button>
      {estado === "error" && <span role="alert" className="font-semibold text-mal">No se pudo.</span>}
    </p>
  );
}
