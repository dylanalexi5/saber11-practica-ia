"use client";
import { useMemo } from "react";
import { useDatos } from "@/lib/useDatos";
import { Anillo, Chispas, Dibujo, Icono, NOMBRE, ORDEN, Trazo } from "@/components/Ui";

/** Cabecera del final: cuántas acertó, con el anillo que se llena. Solo cuenta lo corregido. */
export function Marcador({ titulo, aciertos, total, nota }: { titulo: string; aciertos: number; total: number; nota?: string }) {
  return (
    <header className="flex flex-col items-center text-center gap-3 pt-4">
      <div className="relative grid place-items-center">
        <Chispas n={20} radio={130} />
        {total > 0 ? (
          <>
            <Anillo parte={aciertos} total={total}>
              <span className="block text-5xl font-extrabold">{aciertos}</span>
              <span className="block mt-1 text-tinta-2">de {total}</span>
            </Anillo>
            <Trazo animo="feliz" className="w-20 absolute -right-9 -bottom-2" />
          </>
        ) : (
          <Trazo animo="feliz" className="w-40" />
        )}
      </div>
      <h1 className="text-3xl font-bold">{titulo}</h1>
      <p className="text-tinta-2">
        {total > 0 ? `${Math.round((aciertos / total) * 100)} % de respuestas correctas` : "Aún no hay respuestas corregidas"}
        {nota && <span className="block">{nota}</span>}
      </p>
    </header>
  );
}

type Item = { prueba: string; eje?: string; ok: boolean };
type Grupo = { total: number; ok: number };

function sumar(m: Map<string, Grupo>, k: string, ok: boolean) {
  const g = m.get(k) ?? { total: 0, ok: 0 };
  m.set(k, { total: g.total + 1, ok: g.ok + (ok ? 1 : 0) });
}

/** Aciertos de esta sesión por prueba y por competencia, con los rótulos oficiales de la taxonomía. */
export function Desglose({ items }: { items: Item[] }) {
  const hay = items.length > 0;
  const { v } = useDatos<{ pruebas: { ejes: { id: string; label: string }[] }[] }>(hay ? "/api/filtros" : null, 10 * 60_000);
  // Sin rótulos (primera vez y sin red) queda solo el resumen por prueba
  const rotulo = useMemo(() => new Map(v?.pruebas.flatMap((p) => p.ejes.map((e) => [e.id, e.label] as const))), [v]);
  if (!hay) return null;

  const pruebas = new Map<string, Grupo>();
  const ejes = new Map<string, Map<string, Grupo>>();
  for (const it of items) {
    sumar(pruebas, it.prueba, it.ok);
    if (!it.eje || !rotulo.has(it.eje)) continue;
    if (!ejes.has(it.prueba)) ejes.set(it.prueba, new Map());
    sumar(ejes.get(it.prueba)!, it.eje, it.ok);
  }
  const orden = [...pruebas.keys()].sort((a, b) => ORDEN.indexOf(a) - ORDEN.indexOf(b));

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-bold">Cómo te fue en cada prueba</h2>
      {orden.map((id) => {
        const g = pruebas.get(id)!;
        return (
          <div key={id} data-prueba={id} className="papel p-4 flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <span className="size-11 rounded-chico bg-cf grid place-items-center shrink-0"><Dibujo prueba={id} className="size-8" /></span>
              <h3 className="flex-1 min-w-0 text-lg font-bold">{NOMBRE[id] ?? id}</h3>
              <p className="font-titulo font-bold text-lg tabular-nums">{g.ok} de {g.total}</p>
            </div>
            {[...(ejes.get(id) ?? [])].map(([eje, e]) => (
              <div key={eje} className="flex items-start gap-3 text-sm">
                <p className="flex-1 min-w-0 leading-snug">{rotulo.get(eje)}</p>
                <Puntos ok={e.ok} total={e.total} />
              </div>
            ))}
          </div>
        );
      })}
    </section>
  );
}

/** Un punto por pregunta: llenos los aciertos. Con muchas, solo la cifra. */
function Puntos({ ok, total }: Grupo) {
  return (
    <p className="flex items-center gap-1 shrink-0 pt-1">
      {total <= 6 && Array.from({ length: total }, (_, k) => (
        <i key={k} aria-hidden="true" className={`size-3 rounded-full ${k < ok ? "bg-cb" : "border-2 border-cb"}`} />
      ))}
      <span className={total <= 6 ? "sr-only" : "tabular-nums font-semibold"}>{ok} de {total}</span>
    </p>
  );
}

export type Fila = {
  id: string; n: number; prueba: string; ref: string; estado: "bien" | "mal" | "nada"; detalle?: string;
  abrir?: () => void;
};

function Filas({ filas }: { filas: Fila[] }) {
  return (
    <ol className="divide-y-2 divide-papel-2">
      {filas.map((f) => (
        <li key={f.id} data-prueba={f.prueba}>
          <button type="button" onClick={f.abrir} disabled={!f.abrir} aria-haspopup="dialog"
            className="w-full min-h-16 py-3 flex items-center gap-3 text-left">
            <span className={`size-9 shrink-0 rounded-chico grid place-items-center ${
              f.estado === "bien" ? "bg-bien-fondo text-bien" : f.estado === "mal" ? "bg-mal-fondo text-mal" : "bg-papel-2 text-tinta-2"
            }`}>
              {f.estado === "nada" ? <span aria-hidden="true">–</span> : <Icono n={f.estado === "bien" ? "bien" : "cerrar"} className="size-4" />}
            </span>
            <span className="flex-1 min-w-0">
              <span className="block truncate">{f.n}. {NOMBRE[f.prueba] ?? f.prueba} <span className="text-tinta-2 text-sm">{f.ref}</span></span>
              <span className={f.detalle ? "block text-sm text-tinta-2" : "sr-only"}>{f.detalle ?? "Correcta"}</span>
            </span>
            {f.abrir && <Icono n="volver" className="size-4 rotate-180 text-tinta-2" />}
          </button>
        </li>
      ))}
    </ol>
  );
}

/** Lo que conviene mirar, a la vista; lo que ya salió bien, plegado. */
export function ListaRespuestas({ filas }: { filas: Fila[] }) {
  const bien = filas.filter((f) => f.estado === "bien");
  const mirar = filas.filter((f) => f.estado !== "bien");
  return (
    <section className="flex flex-col gap-3">
      {mirar.length > 0 && (
        <>
          <h2 className="text-xl font-bold">Para mirar</h2>
          <div className="papel px-4"><Filas filas={mirar} /></div>
        </>
      )}
      {bien.length > 0 && (
        <details className="guia papel overflow-hidden">
          <summary className="min-h-16 px-4 flex items-center gap-3 font-titulo font-bold text-lg">
            <span className="size-9 rounded-chico bg-bien-fondo text-bien grid place-items-center"><Icono n="bien" className="size-4" /></span>
            <span className="flex-1">{bien.length === 1 ? "1 correcta" : `${bien.length} correctas`}</span>
            <Icono n="abajo" className="flecha size-5" />
          </summary>
          <div className="px-4 border-t-2 border-papel-2"><Filas filas={bien} /></div>
        </details>
      )}
    </section>
  );
}
