"use client";
import { useState } from "react";
import { Md } from "@/components/Md";
import { Hueso, Icono, Trazo } from "@/components/Ui";
import { claveDelIcfes } from "@/lib/clave";

type Turno = { quien: "ella" | "tutor"; texto: string };

/**
 * Tutor anclado a la pregunta: explica por qué la respuesta oficial es la correcta y responde dudas.
 * Nunca decide si algo está bien: eso ya lo dijo la clave verificada antes de abrir este panel.
 */
export function Tutor({ questionId, selected, attribution }: { questionId: string; selected: string | null; attribution: string }) {
  const [turnos, setTurnos] = useState<Turno[]>([]);
  const [abierto, setAbierto] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const [sinCupo, setSinCupo] = useState("");

  async function preguntar(mensaje?: string) {
    if (sinCupo) return;
    setCargando(true);
    setError("");
    if (mensaje) setTurnos((t) => [...t, { quien: "ella", texto: mensaje }]);
    try {
      const r = await fetch("/api/tutor", {
        method: "POST",
        // El hilo hasta ahora (sin la duda nueva): el servidor se queda con lo último y lo recorta.
        body: JSON.stringify({ question_id: questionId, selected, mensaje, historial: mensaje ? turnos : [] }),
      });
      const d = await r.json();
      if (d.cupo) {
        // Tope diario alcanzado: no es un fallo, es un aviso. Se quita la duda que no se respondió.
        setSinCupo(d.error);
        if (mensaje) setTurnos((t) => t.slice(0, -1));
        return;
      }
      if (!r.ok) throw new Error(d.error ?? "falló");
      setTurnos((t) => [...t, { quien: "tutor", texto: d.texto }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "El tutor no está disponible ahora mismo.");
    } finally {
      setCargando(false);
    }
  }

  function abrir() {
    setAbierto(true);
    if (!turnos.length) preguntar();
  }

  function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const texto = String(new FormData(form).get("duda") ?? "").trim();
    if (!texto || cargando) return;
    form.reset();
    preguntar(texto);
  }

  if (!abierto) {
    return (
      <button onClick={abrir} className="btn btn-papel w-full">
        <Icono n="bombillo" className="size-6" /> Explícame por qué
      </button>
    );
  }

  return (
    <section className="papel sube p-4 flex flex-col gap-4" aria-live="polite">
      <h3 className="text-lg font-bold flex items-center gap-2">
        <Trazo animo={cargando ? "piensa" : "hola"} className="w-12 -my-2" /> Tutor
      </h3>

      {turnos.map((t, k) =>
        t.quien === "ella" ? (
          <p key={k} className="sube bg-uva-fondo rounded-medio rounded-br-md px-4 py-2.5 self-end max-w-[85%]">{t.texto}</p>
        ) : (
          <div key={k} className="sube bg-papel-2 rounded-medio rounded-bl-md px-4 py-3">
            <Md>{t.texto}</Md>
          </div>
        ),
      )}

      {cargando && (
        <div role="status" className="bg-papel-2 rounded-medio rounded-bl-md px-4 py-3 flex flex-col gap-2">
          <p className="text-tinta-2">Pensando…</p>
          <Hueso className="h-3 w-full" /><Hueso className="h-3 w-2/3" />
        </div>
      )}
      {error && <p role="alert" className="text-mal">{error}</p>}
      {sinCupo && <p className="rounded-medio bg-aviso-fondo text-aviso px-4 py-3">{sinCupo}</p>}

      <form onSubmit={enviar} className={`flex gap-2 ${sinCupo ? "hidden" : ""}`}>
        <input name="duda" maxLength={400} aria-label="Tu duda" placeholder="¿Qué no te cuadra?" className="campo flex-1 min-w-0" />
        <button disabled={cargando} aria-label="Enviar" className="btn btn-uva size-14 shrink-0 p-0!">
          <Icono n="enviar" />
        </button>
      </form>

      <p className="text-xs text-tinta-2">
        Lo escribe una IA y puede equivocarse, sobre todo al descartar las otras opciones. La respuesta
        correcta {claveDelIcfes(attribution)
          ? "sí es la oficial del ICFES"
          : "sale de la tabla de este banco, cuya procedencia no está confirmada, y la comprobamos resolviendo la pregunta"}
        ; si la explicación no te cuadra, mira el original.
      </p>
    </section>
  );
}
