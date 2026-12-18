"use client";
import { useEffect, useRef, useState } from "react";
import { agregar, aPalabras, guardarMarcas, leerMarcas, quitarEn, type Tramo } from "@/lib/marcas";

export const puedeResaltar = () => typeof CSS !== "undefined" && "highlights" in CSS;

// Un color por prueba. Va aquí y no en globals.css porque el optimizador aún no conoce `::highlight`.
const COLORES = [["matematicas", "mat"], ["lectura_critica", "lec"], ["ciencias_naturales", "cie"], ["sociales", "soc"], ["ingles", "ing"]]
  .map(([p, c]) => `::highlight(marca-${p}){background-color:var(--${c}-c);color:var(--tinta)}`).join("");

// Todos los bloques resaltados en pantalla, por prueba: el navegador pinta un solo conjunto por color.
const enPantalla = new Map<HTMLElement, { prueba: string; rangos: Range[] }>();
function pintar(prueba: string) {
  const rangos = [...enPantalla.values()].filter((x) => x.prueba === prueba).flatMap((x) => x.rangos);
  if (rangos.length) CSS.highlights.set(`marca-${prueba}`, new Highlight(...rangos));
  else CSS.highlights.delete(`marca-${prueba}`);
}

type Nodo = { n: Text; i: number };
function nodos(el: HTMLElement): { lista: Nodo[]; texto: string } {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const lista: Nodo[] = [];
  let texto = "";
  while (w.nextNode()) {
    const n = w.currentNode as Text;
    lista.push({ n, i: texto.length });
    texto += n.data;
  }
  return { lista, texto };
}

function posicion(lista: Nodo[], x: number, y: number): number | null {
  let nodo: Node | null = null, des = 0;
  if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y);
    if (p) { nodo = p.offsetNode; des = p.offset; }
  } else {
    const r = document.caretRangeFromPoint(x, y); // Safari anterior
    if (r) { nodo = r.startContainer; des = r.startOffset; }
  }
  const h = lista.find((o) => o.n === nodo);
  return h ? h.i + des : null;
}

function aRango(lista: Nodo[], [a, b]: Tramo): Range | null {
  const de = (p: number, fin: boolean) => lista.findLast((o) => (fin ? o.i < p : o.i <= p));
  const ini = de(a, false), fin = de(b, true);
  if (!ini || !fin) return null;
  const r = new Range();
  r.setStart(ini.n, Math.min(a - ini.i, ini.n.length));
  r.setEnd(fin.n, Math.min(b - fin.i, fin.n.length));
  return r;
}

/**
 * Deslizar de lado sobre el texto lo resalta; un toque sobre lo resaltado lo quita. Deslizar hacia arriba o
 * abajo sigue moviendo la página (`touch-action: pan-y` en `.resaltable`).
 */
export function Resaltable({ clave, prueba, className = "", alResaltar, children }: {
  clave: string; prueba: string; className?: string; alResaltar?: () => void; children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [tramos, setTramos] = useState<Tramo[]>(() => leerMarcas(clave).tramos);
  const [vivo, setVivo] = useState<Tramo | null>(null);
  const gesto = useRef<{ x: number; y: number; desde: number; pinta: boolean; lista: Nodo[]; texto: string } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !puedeResaltar()) return;
    const { lista, texto } = nodos(el);
    const guardado = leerMarcas(clave).largo;
    const vale = !guardado || guardado === texto.length; // si corrigieron el texto, lo viejo no se pinta
    const ver = vale ? (vivo ? agregar(tramos.map((t) => [...t] as Tramo), vivo) : tramos) : vivo ? [vivo] : [];
    enPantalla.set(el, { prueba, rangos: ver.flatMap((t) => aRango(lista, t) ?? []) });
    pintar(prueba);
    return () => {
      enPantalla.delete(el);
      pintar(prueba);
    };
  }, [clave, prueba, tramos, vivo, children]);

  function guardar(nuevos: Tramo[], largo: number) {
    setTramos(nuevos);
    guardarMarcas(clave, { tramos: nuevos, largo });
  }

  function bajar(e: React.PointerEvent) {
    const t = e.target as Element;
    if (!ref.current || !puedeResaltar() || !e.isPrimary || e.button !== 0 || t.closest("table, .katex-display, a, button")) return;
    const { lista, texto } = nodos(ref.current);
    const desde = posicion(lista, e.clientX, e.clientY);
    if (desde !== null) gesto.current = { x: e.clientX, y: e.clientY, desde, pinta: false, lista, texto };
  }
  function mover(e: React.PointerEvent) {
    const g = gesto.current;
    if (!g) return;
    const dx = Math.abs(e.clientX - g.x), dy = Math.abs(e.clientY - g.y);
    if (!g.pinta) {
      if (e.pointerType === "mouse" ? dx + dy < 6 : dx < 10 || dx < dy) return;
      g.pinta = true;
      ref.current?.setPointerCapture(e.pointerId);
    }
    const hasta = posicion(g.lista, e.clientX, e.clientY);
    if (hasta !== null) setVivo(aPalabras(g.texto, g.desde, hasta));
  }
  function subir(e: React.PointerEvent) {
    const g = gesto.current;
    gesto.current = null;
    if (!g) return;
    const base = leerMarcas(clave);
    const previos = base.largo && base.largo !== g.texto.length ? [] : tramos;
    if (g.pinta) {
      if (vivo) {
        guardar(agregar(previos.map((t) => [...t] as Tramo), vivo), g.texto.length);
        alResaltar?.();
      }
      setVivo(null);
    } else if (Math.abs(e.clientX - g.x) + Math.abs(e.clientY - g.y) < 8) {
      const quedan = quitarEn(previos, g.desde);
      if (quedan.length !== previos.length) guardar(quedan, g.texto.length);
    }
  }
  function cancelar() {
    gesto.current = null;
    setVivo(null);
  }

  return (
    <div ref={ref} className={`resaltable ${className}`} onPointerDown={bajar} onPointerMove={mover} onPointerUp={subir} onPointerCancel={cancelar}>
      <style href="marcas" precedence="default">{COLORES}</style>
      {children}
    </div>
  );
}
