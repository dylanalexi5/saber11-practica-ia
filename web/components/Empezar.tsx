"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { obtenerSesionLocal, type SesionLocal } from "@/lib/colaOffline";
import { estadoMotorLocal, sesionReanudable } from "@/lib/motor";

/** Empezar otra reemplaza la que está a medias: se avisa y se ofrece seguirla. */
export function YaHayUna({ s }: { s: SesionLocal }) {
  const simulacro = s.modo === "simulacro";
  return (
    <div className="rounded-medio bg-aviso-fondo text-aviso p-4 flex flex-col gap-2">
      <p className="font-semibold">
        Tienes {simulacro ? "un simulacro" : "una práctica"} a medias ({Math.min(s.indice, s.questions.length)} de {s.questions.length}). Si empiezas
        otra, ya no podrás seguirla.
      </p>
      <Link href={`/practica?reanudar=1&modo=${s.modo}`} className="btn btn-s btn-papel">Seguir la que tengo</Link>
    </div>
  );
}

/** Botón que pregunta antes de empezar: ahora o después. */
export function Empezar({ href, titulo, detalle, className, prueba, adelantar, autoAbrir, onAutoAbrir, children }: {
  href: string; titulo: string; detalle: string; className: string; prueba?: string; adelantar?: () => void;
  autoAbrir?: boolean; onAutoAbrir?: () => void; children: React.ReactNode;
}) {
  const router = useRouter();
  const id = useId();
  const hoja = useRef<HTMLDialogElement>(null);
  const [otra, setOtra] = useState<SesionLocal | null>(null);

  const abrir = useCallback(() => {
    adelantar?.();
    setOtra(obtenerSesionLocal());
    if (hoja.current && !hoja.current.open) hoja.current.showModal();
    estadoMotorLocal().then(async (est) => {
      if (est.motor !== "local" || !est.listo) return;
      const re = await sesionReanudable();
      if (!re) return;
      setOtra({
        sessionId: re.sesion.id,
        modo: re.sesion.modo,
        questions: re.questions,
        indice: re.sesion.indice,
        hechas: re.hechas,
        restante: re.sesion.restante,
        termina_en: re.sesion.termina_en,
        guardadaEn: Date.parse(re.sesion.creada_el) || Date.now(),
      });
    }).catch(() => {});
  }, [adelantar]);

  useEffect(() => {
    if (!autoAbrir) return;
    const t = setTimeout(() => {
      onAutoAbrir?.();
      abrir();
    }, 0);
    return () => clearTimeout(t);
  }, [autoAbrir, onAutoAbrir, abrir]);

  return (
    <>
      <button type="button" onClick={abrir} aria-haspopup="dialog" data-prueba={prueba} className={className}>{children}</button>
      <dialog ref={hoja} className="hoja" aria-labelledby={id} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <div className="overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col gap-4">
          <div>
            <p className="text-tinta-2">{titulo}</p>
            <h2 id={id} className="text-2xl font-bold">¿Empezamos ahora?</h2>
          </div>
          <p>{detalle}</p>
          {otra && <YaHayUna s={otra} />}
          <button type="button" onClick={() => { hoja.current?.close(); router.push(href); }} className="btn btn-uva w-full">Empezar ahora</button>
          <button type="button" onClick={() => hoja.current?.close()} className="btn btn-papel w-full">Después</button>
        </div>
      </dialog>
    </>
  );
}
