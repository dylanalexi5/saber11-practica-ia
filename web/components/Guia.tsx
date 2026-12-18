import { Icono } from "@/components/Ui";
import { GUIA, GUIA_FUENTE } from "@/lib/guia";

export function Enlace({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer"
      className="min-h-11 inline-flex items-center gap-2 font-semibold text-enlace underline">
      {children} <Icono n="fuera" className="size-4" /><span className="sr-only">(se abre en otra pestaña)</span>
    </a>
  );
}

/** Qué evalúa una prueba según el Icfes. El padre pone `data-prueba` para el color. */
export function GuiaPrueba({ id }: { id: string }) {
  const g = GUIA[id];
  if (!g) return null;
  const [s1, s2] = g.sesiones;
  return (
    <div className="flex flex-col gap-5">
      <p className="text-[1.0625rem]">{g.resumen}</p>
      <p className="font-semibold">
        En el examen son {s1 + s2} preguntas{s1 && s2 ? `: ${s1} en la primera sesión y ${s2} en la segunda` : `, todas en la ${s1 ? "primera" : "segunda"} sesión`}.
      </p>

      {g.ojo.length > 0 && (
        <ul className="rounded-medio bg-cf text-ct p-4 flex flex-col gap-2">
          {g.ojo.map((t) => <li key={t} className="flex gap-2"><Icono n="bombillo" className="size-5 mt-0.5" /> {t}</li>)}
        </ul>
      )}

      <section>
        <h3 className="text-lg font-bold mb-3">{g.que}</h3>
        <ul className="flex flex-col gap-4">
          {g.renglones.map((r) => (
            <li key={r.nombre}>
              <div className="flex items-baseline justify-between gap-3">
                <p className="font-bold leading-tight">{r.nombre}</p>
                <p className="font-titulo font-bold tabular-nums shrink-0">{r.pct} %</p>
              </div>
              <div aria-hidden="true" className="h-2.5 rounded-full bg-papel-2 overflow-hidden my-1.5">
                <div className="h-full rounded-full bg-cb" style={{ width: `${r.pct}%` }} />
              </div>
              <p className="text-sm text-tinta-2">{r.detalle}</p>
            </li>
          ))}
        </ul>
        <p className="text-sm text-tinta-2 mt-3">El porcentaje es la parte de las preguntas que le toca.</p>
      </section>

      {g.temas.length > 0 && (
        <dl className="flex flex-col gap-3">
          {g.temas.map((t) => (
            <div key={t.titulo}>
              <dt className="font-bold">{t.titulo}</dt>
              <dd className="text-tinta-2">{t.texto}</dd>
            </div>
          ))}
        </dl>
      )}

      <div>
        <p className="text-xs text-tinta-2">Resumen de: {GUIA_FUENTE}, páginas {g.paginas}.</p>
        <Enlace href={g.marco}>Marco de referencia (PDF)</Enlace>
      </div>
    </div>
  );
}
