"use client";
import { useEffect, useRef } from "react";
import { CuerpoPregunta, OpcionCorregida, type Q } from "@/components/Pregunta";
import { Tutor } from "@/components/Tutor";
import { Dibujo, Icono, NOMBRE } from "@/components/Ui";
import { ZoomImg } from "@/components/ZoomImg";
import { esOpcionCorrecta } from "@/lib/clave";

export type PorRevisar = { q: Q; n: number; elegida: string | null; clave: string };

/** La pregunta con su respuesta, cuando la sesión ya se cerró. */
export function Revisar({ item, alCerrar }: { item: PorRevisar | null; alCerrar: () => void }) {
  const hoja = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (item && !hoja.current?.open) hoja.current?.showModal();
  }, [item]);

  return (
    <dialog ref={hoja} className="hoja hoja-alta" aria-label="Revisar la pregunta" data-prueba={item?.q.prueba} onClose={alCerrar}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      {item && (
        <>
          <header className="bg-cf text-ct px-5 py-3 flex items-center gap-3 shrink-0">
            <Dibujo prueba={item.q.prueba} className="size-9" />
            <h2 className="flex-1 min-w-0 text-lg font-bold truncate">{item.n}. {NOMBRE[item.q.prueba] ?? item.q.prueba}</h2>
            <button type="button" onClick={() => hoja.current?.close()} aria-label="Cerrar" className="size-11 rounded-full bg-papel text-tinta grid place-items-center">
              <Icono n="cerrar" />
            </button>
          </header>
          <div key={item.q.id} className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <CuerpoPregunta q={item.q} />
            <div className="px-4 flex flex-col gap-3">
              {!item.elegida && <p className="font-semibold text-tinta-2">No la respondiste.</p>}
              <ul className="flex flex-col gap-2.5" aria-label="Opciones">
                {item.q.options.map((o) => (
                  <OpcionCorregida key={o.key} o={o} elegida={item.elegida === o.key}
                    estado={esOpcionCorrecta(item.clave, o.key) ? "bien" : item.elegida === o.key ? "mal" : "apagada"} />
                ))}
              </ul>
              <Tutor questionId={item.q.id} selected={item.elegida} attribution={item.q.attribution} />
              {item.q.original_url && (
                <details className="guia">
                  <summary className="min-h-12 px-1 flex items-center gap-2 font-semibold text-enlace"><Icono n="hoja" /> Ver original del cuadernillo</summary>
                  <ZoomImg src={item.q.original_url} alt={`Original del cuadernillo, página ${item.q.page}`} />
                </details>
              )}
            </div>
          </div>
        </>
      )}
    </dialog>
  );
}
