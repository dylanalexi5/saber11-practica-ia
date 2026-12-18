"use client";
import { useRef, useState } from "react";
import { Md } from "@/components/Md";
import { Resaltable } from "@/components/Resaltable";
import { Chispas, Icono } from "@/components/Ui";
import { Ampliar, ImagenFaltante, ZoomImg } from "@/components/ZoomImg";

export type Opcion = { key: string; text_md: string; image: string | null };
export type Q = {
  id: string; source_ref: string; page: number; prueba: string; type: string; stem_md: string;
  group_id?: string | null; group_md: string | null; group_figure_urls: (string | null)[]; figure_urls: (string | null)[];
  original_url: string | null; attribution: string; options: Opcion[]; taxonomy_ids?: string[];
  hecha_el?: string | null;
};
export type EstadoOpcion = "bien" | "mal" | "espera" | "apagada" | undefined;

/** Texto base, enunciado, figuras y fuente. Lo mismo al practicar y al revisar. */
export function CuerpoPregunta({ q, alResaltar }: { q: Q; alResaltar?: () => void }) {
  return (
    <div className="p-4 flex flex-col gap-4">
      {q.group_md && <TextoBase md={q.group_md} clave={`g:${q.group_id ?? q.id}`} prueba={q.prueba} alResaltar={alResaltar} />}
      {q.group_figure_urls.map((u, k) => u && <ZoomImg key={`${k}:${u}`} src={u} alt={`Imagen del texto base ${k + 1}`} />)}
      <Resaltable clave={`q:${q.id}`} prueba={q.prueba} alResaltar={alResaltar}>
        <Md className="text-[1.0625rem] leading-relaxed font-medium">{q.stem_md}</Md>
      </Resaltable>
      {q.figure_urls.map((u, k) => u && <ZoomImg key={`${k}:${u}`} src={u} alt={`Figura ${k + 1} de la pregunta`} />)}
      <p className="text-xs text-tinta-2">Fuente: {q.attribution}</p>
    </div>
  );
}

/** Texto compartido por varias preguntas: si es largo, empieza plegado para que la pregunta quede a la vista. */
function TextoBase({ md, clave, prueba, alResaltar }: { md: string; clave: string; prueba: string; alResaltar?: () => void }) {
  const largo = md.length > 420 || md.includes("|");
  const [abierto, setAbierto] = useState(false);
  return (
    <div className="rounded-medio bg-papel-2 p-4">
      <Resaltable clave={clave} prueba={prueba} alResaltar={alResaltar} className={largo && !abierto ? "plegado" : ""}>
        <Md className="leading-relaxed">{md}</Md>
      </Resaltable>
      {largo && (
        <button onClick={() => setAbierto((v) => !v)} aria-expanded={abierto}
          className="mt-2 min-h-11 w-full flex items-center justify-center gap-1.5 font-titulo font-bold text-enlace">
          {abierto ? "Recoger" : "Leer completo"} <Icono n="abajo" className={`size-5 transition-transform ${abierto ? "rotate-180" : ""}`} />
        </button>
      )}
    </div>
  );
}

function Contenido({ o, estado, imgFallo, alFallarImg }: {
  o: Opcion; estado: EstadoOpcion; imgFallo: boolean; alFallarImg: () => void;
}) {
  return (
    <>
      <span className="op-letra">
        {estado === "bien" ? <Icono n="bien" /> : estado === "mal" ? <Icono n="cerrar" /> : o.key}
      </span>
      <span className="flex-1 min-w-0 w-full">
        {(estado === "bien" || estado === "mal") && <span className="sr-only">Opción {o.key}. </span>}
        {o.text_md && <Md>{o.text_md}</Md>}
        {o.image && (imgFallo ? (
          <ImagenFaltante className="p-3" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- dimensiones desconocidas (recortes de PDF)
          <img src={o.image} alt={`Opción ${o.key}`} draggable={false} onError={alFallarImg} className="placa block max-w-full p-1.5" />
        ))}
      </span>
    </>
  );
}

function Lupa({ o, oculta }: { o: Opcion; oculta: boolean }) {
  if (!o.image || oculta) return null;
  return (
    <Ampliar src={o.image} alt={`Opción ${o.key}`}
      className="absolute right-1.5 top-1.5 size-12 rounded-full grid place-items-center text-tinta">
      <span className="size-10 rounded-full bg-papel-2 grid place-items-center"><Icono n="lupa" /></span>
    </Ampliar>
  );
}

const forma = (o: Opcion) => `elige w-full min-h-15 px-3 py-3 flex gap-3 ${o.image ? "flex-col items-start" : "items-center"}`;
const TOPE = 56; // px de lado para tachar o recuperar

/** Opción para responder. Deslizarla de lado la tacha; tachada, un toque la recupera en vez de responder. */
export function OpcionViva({ o, elegida, estado, enviando, bloqueada, tachada, alElegir, alTachar }: {
  o: Opcion; elegida: boolean; estado: EstadoOpcion; enviando: boolean; bloqueada: boolean; tachada: boolean;
  alElegir: () => void; alTachar: () => void;
}) {
  const gesto = useRef<{ x: number; y: number; arrastra: boolean } | null>(null);
  const deslizo = useRef(false);
  const [dx, setDx] = useState(0);
  const [urlFallida, setUrlFallida] = useState<string | null>(null);
  const imgFallo = !!o.image && urlFallida === o.image;
  const puede = !bloqueada && !elegida;
  const paso = Math.min(Math.abs(dx) / TOPE, 1);
  const trazo = tachada ? 1 - paso : paso;

  function subir() {
    const g = gesto.current;
    gesto.current = null;
    if (g?.arrastra && Math.abs(dx) >= TOPE) alTachar();
    setDx(0);
    setTimeout(() => { deslizo.current = false; }, 400); // el «click» que sigue ya se ignoró
  }

  return (
    <li className="relative">
      <button
        role="radio"
        aria-checked={elegida}
        disabled={bloqueada}
        onClick={() => {
          if (deslizo.current) { deslizo.current = false; return; } // el dedo venía deslizando
          if (tachada && !elegida) alTachar();
          else alElegir();
        }}
        onKeyDown={(e) => { if (puede && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); alTachar(); } }}
        onPointerDown={(e) => {
          deslizo.current = false;
          if (puede && e.isPrimary && e.button === 0) gesto.current = { x: e.clientX, y: e.clientY, arrastra: false };
        }}
        onPointerMove={(e) => {
          const g = gesto.current;
          if (!g) return;
          const d = e.clientX - g.x;
          if (!g.arrastra) {
            if (Math.abs(d) < 10 || Math.abs(d) < Math.abs(e.clientY - g.y)) return;
            g.arrastra = deslizo.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          setDx(d);
        }}
        onPointerUp={subir}
        onPointerCancel={() => { gesto.current = null; deslizo.current = false; setDx(0); }}
        data-estado={estado}
        data-enviando={enviando || undefined}
        data-tachada={(tachada && !bloqueada) || undefined}
        style={dx ? { translate: `${Math.max(-14, Math.min(14, dx / 4))}px 0` } : undefined}
        className={`deslizable ${forma(o)}`}
      >
        {tachada && <span className="sr-only">Descartada. </span>}
        <Contenido o={o} estado={estado} imgFallo={imgFallo} alFallarImg={() => o.image && setUrlFallida(o.image)} />
        {!bloqueada && trazo > 0 && <span aria-hidden="true" className="tachon" data-suelto={dx === 0 || undefined} style={{ ["--t" as string]: trazo }} />}
      </button>
      <Lupa o={o} oculta={imgFallo} />
      {estado === "bien" && elegida && <Chispas radio={90} />}
    </li>
  );
}

/** Opción ya corregida, para revisar al final. */
export function OpcionCorregida({ o, estado, elegida }: { o: Opcion; estado: EstadoOpcion; elegida: boolean }) {
  const [urlFallida, setUrlFallida] = useState<string | null>(null);
  const imgFallo = !!o.image && urlFallida === o.image;
  return (
    <li className="relative">
      <div className={forma(o)} data-estado={estado} data-quieta>
        <Contenido o={o} estado={estado} imgFallo={imgFallo} alFallarImg={() => o.image && setUrlFallida(o.image)} />
        {elegida && <span className="sr-only">Es la que marcaste.</span>}
      </div>
      <Lupa o={o} oculta={imgFallo} />
    </li>
  );
}
