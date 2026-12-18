import type { ReactNode } from "react";

export const NOMBRE: Record<string, string> = {
  matematicas: "Matemáticas",
  lectura_critica: "Lectura crítica",
  ciencias_naturales: "Ciencias naturales",
  sociales: "Sociales y ciudadanas",
  ingles: "Inglés",
};
/** Orden fijo en pantalla: el color y el lugar de cada prueba no cambian. */
export const ORDEN = Object.keys(NOMBRE);

const TRAZOS = {
  volver: "M15 5l-7 7 7 7",
  cerrar: "M6 6l12 12M18 6L6 18",
  bien: "M5 12.5l4.5 4.5L19 7.5",
  lupa: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L21 21M10.5 8v5M8 10.5h5",
  reloj: "M12 21a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17zM12 8v4.5l3 2M9.5 2h5",
  repetir: "M4 12a8 8 0 0 1 13.7-5.6L20 8.7M20 4v4.7h-4.7M20 12a8 8 0 0 1-13.7 5.6L4 15.3M4 20v-4.7h4.7",
  casa: "M4 11l8-7 8 7v8.5a1 1 0 0 1-1 1h-4.5V14h-5v6.5H5a1 1 0 0 1-1-1z",
  barras: "M5 20v-7M12 20V5M19 20v-11",
  jugar: "M8 5.5v13l11-6.5z",
  abajo: "M6 9l6 6 6-6",
  bombillo: "M9.5 18.5h5M10.5 21.5h3M12 3a6.2 6.2 0 0 0-3.7 11.2c.7.6 1.2 1.3 1.2 2.3h5c0-1 .5-1.7 1.2-2.3A6.2 6.2 0 0 0 12 3z",
  enviar: "M4 12l16-8-5 16-3.5-6.5z",
  hoja: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6",
  libro: "M12 6.5c-2.5-2-5-2-8-1.5v13.5c3-.5 5.5-.5 8 1.5 2.5-2 5-2 8-1.5V5c-3-.5-5.5-.5-8 1.5zM12 6.5V20",
  ayuda: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 16.8v.1",
  fuera: "M14 4h6v6M20 4l-9 9M10 5H5v14h14v-5",
  calendario: "M5 6h14v14H5zM5 10h14M9 3v4M15 3v4M9 14h.1M15 14h.1",
  pausa: "M9 5v14M15 5v14",
  mas: "M5 12h.1M12 12h.1M19 12h.1",
  bandera: "M6 21V4M6 5h11l-2.5 4L17 13H6",
  usuario: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0",
} as const;

export function Icono({ n, className = "size-5" }: { n: keyof typeof TRAZOS; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={`shrink-0 ${className}`} fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d={TRAZOS[n]} />
    </svg>
  );
}

const DIBUJO: Record<string, ReactNode> = {
  matematicas: (
    <>
      <path d="M7 40V13l29 27z" fill="var(--c)" />
      <path d="M14 34v-8l8.5 8z" fill="var(--papel)" />
      <path d="M33 7v11M27.5 12.5h11" />
    </>
  ),
  lectura_critica: (
    <>
      <path d="M24 13c-5-4-11-4-18-3v27c7-1 13-1 18 3 5-4 11-4 18-3V10c-7-1-13-1-18 3z" fill="var(--papel)" />
      <path d="M29 20c3-1.5 5.5-2 8.5-2M29 27c3-1.5 5.5-2 8.5-2" stroke="var(--c)" strokeWidth="5" />
      <path d="M24 13v27M11 18c3 0 5.5.5 8.5 2M11 25c3 0 5.5.5 8.5 2" />
    </>
  ),
  ciencias_naturales: (
    <>
      <path d="M20 7v12L9.5 36.5A4 4 0 0 0 13 42.5h22a4 4 0 0 0 3.5-6L28 19V7z" fill="var(--papel)" />
      <path d="M15 28.5h18l5 8.5a3.5 3.5 0 0 1-3 5.5H13a3.5 3.5 0 0 1-3-5.5z" fill="var(--c)" stroke="none" />
      <path d="M17 7h14M20 7v12L9.5 36.5A4 4 0 0 0 13 42.5h22a4 4 0 0 0 3.5-6L28 19V7" />
      <path d="M20 35h.1M27 33h.1M25 38h.1M37 10h.1M40 17h.1" strokeWidth="4" />
    </>
  ),
  sociales: (
    <>
      <circle cx="24" cy="24" r="17" fill="var(--papel)" />
      <path d="M24 7c-5 4-7.5 10-7.5 17S19 37 24 41c5-4 7.5-10 7.5-17S29 11 24 7z" fill="var(--c)" />
      <path d="M7.5 20h33M7.5 29h33" />
      <circle cx="24" cy="24" r="17" />
    </>
  ),
  ingles: (
    <>
      <path d="M8 8h26a5 5 0 0 1 5 5v14a5 5 0 0 1-5 5H20l-9 8v-8H8a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4z" fill="var(--c)" />
      <path d="M11.5 26l4.5-12 4.5 12M13 22.5h6M32 18v8M32 22a4 4 0 1 1-8 0 4 4 0 0 1 8 0z" />
    </>
  ),
  mezcla: (
    <>
      <path d="M24 6l4.5 12L41 22.5 28.5 27 24 39l-4.5-12L7 22.5 19.5 18z" fill="var(--c)" />
      <path d="M38 34v8M34 38h8M9 8v6M6 11h6" />
    </>
  ),
};

/** Dibujo de cada prueba, con el color de su resaltador. */
export function Dibujo({ prueba, className = "size-12" }: { prueba: string; className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className={`shrink-0 ${className}`} fill="none" stroke="var(--ct)"
      strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      {DIBUJO[prueba] ?? DIBUJO.mezcla}
    </svg>
  );
}

/** «Trazo», el resaltador que acompaña: entrada, estados vacíos y resultado. Solo decoración. */
export function Trazo({ animo = "hola", className = "w-28" }: { animo?: "hola" | "feliz" | "piensa"; className?: string }) {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" className={`shrink-0 ${className}`} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path className="trazo-crece" d="M12 106c22-6 58-7 96-2" stroke="#ffcf70" strokeWidth="13" />
      <g className="flota" style={{ transformOrigin: "60px 100px" }}>
        <g transform="rotate(12 60 60)" stroke="#231942" strokeWidth="3.2">
          <path d="M50 30l3-15 15-6v21z" fill="#ffcf70" />
          <path d="M44 42c0-8 4-13 9-13h14c5 0 9 5 9 13z" fill="#fff" />
          <rect x="37" y="40" width="46" height="62" rx="17" fill="#b99bff" />
          <path d="M45 52v26" stroke="#fff" strokeWidth="5" opacity=".7" />
          {animo === "feliz" ? (
            <path d="M50 64c1.5-4 6-4 7.5 0M65 64c1.5-4 6-4 7.5 0" />
          ) : (
            <path d={animo === "piensa" ? "M55 60v4M70 60v4" : "M54 61v5M69 61v5"} strokeWidth="5" />
          )}
          <path d={animo === "feliz" ? "M55 73c2 7 11 7 13 0z" : animo === "piensa" ? "M58 76h7" : "M57 74c2 4 8 4 10 0"} fill={animo === "feliz" ? "#fff" : "none"} />
          <path d="M48 71h.1M76 71h.1" stroke="#ff8fb0" strokeWidth="6" />
          {animo === "feliz" ? (
            <path stroke="var(--brazo)" d="M37 66c-8-2-12-9-12-15M83 66c8-2 12-9 12-15" />
          ) : animo === "hola" ? (
            <path stroke="var(--brazo)" d="M37 72c-6 2-9 6-10 11M83 66c8-2 12-9 12-16" />
          ) : (
            <path stroke="var(--brazo)" d="M37 72c-6 2-9 6-10 11M83 78c6 0 6-6-3-9" />
          )}
        </g>
      </g>
    </svg>
  );
}

const LARGO = 2 * Math.PI * 64;

/** Anillo de una proporción; la cifra va escrita dentro, el dibujo solo acompaña. */
export function Anillo({ parte, total, color = "var(--bien)", fondo = "var(--papel-2)", className = "size-48", children }: {
  parte: number; total: number; color?: string; fondo?: string; className?: string; children: ReactNode;
}) {
  return (
    <div className={`relative grid place-items-center shrink-0 ${className}`}>
      <svg viewBox="0 0 160 160" className="size-full -rotate-90" aria-hidden="true" fill="none" strokeWidth="16" strokeLinecap="round">
        <circle cx="80" cy="80" r="64" stroke={fondo} />
        {parte > 0 && (
          <circle cx="80" cy="80" r="64" stroke={color} strokeDasharray={LARGO} strokeDashoffset={LARGO * (1 - parte / total)}
            style={{ ["--largo" as string]: LARGO, animation: "anillo 900ms var(--curva) both" }} />
        )}
      </svg>
      <p className="absolute font-titulo leading-none text-center">{children}</p>
    </div>
  );
}

const COLORES = ["var(--mat-cb)", "var(--lec-cb)", "var(--cie-cb)", "var(--soc-cb)", "var(--ing-cb)"];

/** Estallido corto al acertar. El padre va en `relative`. */
export function Chispas({ n = 12, radio = 46 }: { n?: number; radio?: number }) {
  return (
    <span aria-hidden="true">
      {Array.from({ length: n }, (_, k) => {
        const a = (k / n) * Math.PI * 2;
        const r = radio * (k % 2 ? 1 : 0.7);
        return (
          <i key={k} className="chispa" style={{
            background: COLORES[k % COLORES.length],
            ["--x" as string]: `${Math.round(Math.cos(a) * r)}px`,
            ["--y" as string]: `${Math.round(Math.sin(a) * r)}px`,
          }} />
        );
      })}
    </span>
  );
}

/** Pantalla de una sola idea: error, vacío o espera larga. */
export function Aviso({ animo = "piensa", titulo, children }: { animo?: "hola" | "feliz" | "piensa"; titulo: string; children?: ReactNode }) {
  return (
    <main className="flex-1 w-full max-w-md mx-auto p-6 flex flex-col items-center justify-center gap-4 text-center">
      <Trazo animo={animo} className="w-32" />
      <h1 className="text-2xl font-bold">{titulo}</h1>
      {children}
    </main>
  );
}

export function Hueso({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`hueso ${className}`} />;
}
