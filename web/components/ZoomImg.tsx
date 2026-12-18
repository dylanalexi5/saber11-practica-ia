"use client";
import { useRef, useState } from "react";
import { Icono } from "@/components/Ui";

/** Recuadro limpio cuando falta una figura descargada sin internet. */
export function ImagenFaltante({ className = "" }: { className?: string }) {
  return (
    <div
      role="img"
      aria-label="Imagen no disponible sin internet"
      className={`placa w-full p-4 text-center text-sm text-tinta-2 ${className}`}
    >
      Imagen no disponible sin internet
    </div>
  );
}

/** Botón que abre la figura a pantalla completa, con desplazamiento libre. Va fuera de cualquier otro botón. */
export function Ampliar({ src, alt, className = "", children }: {
  src: string; alt: string; className?: string; children: React.ReactNode;
}) {
  const lupa = useRef<HTMLDialogElement>(null);
  const [urlFallo, setUrlFallo] = useState<string | null>(null);
  const fallo = urlFallo === src;
  return (
    <>
      <button type="button" data-zoom onClick={() => lupa.current?.showModal()} aria-label={`Ampliar: ${alt}`} className={className}>
        {children}
      </button>
      <dialog ref={lupa} className="lupa" aria-label={alt} onClick={() => lupa.current?.close()}>
        <button type="button" aria-label="Cerrar"
          className="fixed top-3 right-3 z-10 size-12 rounded-full bg-[#231942] text-white grid place-items-center">
          <Icono n="cerrar" className="size-6" />
        </button>
        {fallo ? (
          <ImagenFaltante className="max-w-sm mx-auto" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- dimensiones desconocidas (recortes de PDF)
          <img src={src} alt={alt} loading="lazy" onError={() => setUrlFallo(src)} className="max-w-none w-[220%] sm:w-auto sm:min-w-[60vw] sm:mx-auto" />
        )}
      </dialog>
    </>
  );
}

// Figura con zoom táctil: toque ⇒ pantalla completa con desplazamiento libre.
export function ZoomImg({ src, alt }: { src: string; alt: string }) {
  const [urlFallo, setUrlFallo] = useState<string | null>(null);
  if (urlFallo === src) return <ImagenFaltante />;
  return (
    <Ampliar src={src} alt={alt} className="placa block w-full min-h-12 p-2 cursor-zoom-in">
      {/* eslint-disable-next-line @next/next/no-img-element -- dimensiones desconocidas (recortes de PDF) */}
      <img src={src} alt={alt} loading="lazy" onError={() => setUrlFallo(src)} className="max-w-full mx-auto" />
      <span className="flex items-center justify-end gap-1.5 pt-1 text-sm font-semibold text-[#5d5380]">
        <Icono n="lupa" className="size-4" /> Ampliar
      </span>
    </Ampliar>
  );
}
