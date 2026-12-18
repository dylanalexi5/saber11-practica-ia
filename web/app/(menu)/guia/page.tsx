import { Enlace, GuiaPrueba } from "@/components/Guia";
import { Dibujo, Icono, NOMBRE, ORDEN } from "@/components/Ui";
import { CALENDARIOS } from "@/lib/fechas";
import { COMUNICADO, ENLACES, GUIA, GUIA_FUENTE, MINUTOS_SESION, RESOLUCION } from "@/lib/guia";

const SESIONES = [0, 1] as const;
const enSesion = (s: 0 | 1) => ORDEN.filter((id) => GUIA[id].sesiones[s] > 0);
const suma = (s: 0 | 1) => ORDEN.reduce((t, id) => t + GUIA[id].sesiones[s], 0);
const tiempo = `${Math.floor(MINUTOS_SESION / 60)} h ${MINUTOS_SESION % 60} min`;

function Bloque({ titulo, fuente, enlace, children }: { titulo: string; fuente: string; enlace?: { href: string; texto: string }; children: React.ReactNode }) {
  return (
    <section className="papel p-5 flex flex-col gap-3">
      <h2 className="text-xl font-bold">{titulo}</h2>
      {children}
      <div>
        <p className="text-xs text-tinta-2">{fuente}</p>
        {enlace && <Enlace href={enlace.href}>{enlace.texto}</Enlace>}
      </div>
    </section>
  );
}

export default function Guia() {
  return (
    <>
      <main className="max-w-md sm:max-w-2xl w-full mx-auto px-5 pt-5 sm:pt-10 pb-32 flex flex-col gap-5">
        <header>
          <h1 className="text-[2rem] font-extrabold">Guía del examen</h1>
          <p className="text-lg text-tinta-2">Lo que dice el Icfes, resumido.</p>
        </header>

        <section aria-label="Las dos sesiones" className="rounded-grande bg-portada text-white p-5 flex flex-col gap-4">
          <p className="font-titulo font-bold text-2xl leading-tight">Dos sesiones de {tiempo} cada una</p>
          <div className="grid sm:grid-cols-2 gap-4">
            {SESIONES.map((s) => (
              <div key={s} className="flex flex-col gap-2">
                <h2 className="font-bold text-lg">{s === 0 ? "Primera" : "Segunda"}: {suma(s)} preguntas</h2>
                <ul className="flex flex-col gap-2">
                  {enSesion(s).map((id) => (
                    <li key={id} data-prueba={id} className="rounded-medio bg-cf text-ct px-3 py-2 flex items-center gap-3">
                      <Dibujo prueba={id} className="size-7" />
                      <span className="flex-1 min-w-0 font-semibold">{NOMBRE[id]}</span>
                      <span className="font-titulo font-bold tabular-nums">{GUIA[id].sesiones[s]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p>
            También se responden un cuestionario socioeconómico y uno de clima escolar. Ninguno de los dos afecta el puntaje.
          </p>
          <p className="text-sm">
            Cuadernillo estándar de 2026. Las cantidades cambian según el año: mira la guía oficial del tuyo. {GUIA_FUENTE}, páginas 10 a 12, 67 y 68.
          </p>
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-bold">Qué evalúa cada prueba</h2>
          {ORDEN.map((id) => (
            <details key={id} id={id} name="prueba" data-prueba={id} className="guia papel overflow-hidden scroll-mt-4">
              <summary className="bg-cf text-ct min-h-16 px-4 py-2 flex items-center gap-3 font-titulo font-bold text-lg">
                <Dibujo prueba={id} className="size-9" />
                <span className="flex-1 min-w-0">{NOMBRE[id]}</span>
                <Icono n="abajo" className="flecha size-6" />
              </summary>
              <div className="p-5"><GuiaPrueba id={id} /></div>
            </details>
          ))}
        </section>

        <Bloque titulo="Cómo son las preguntas" fuente={`${GUIA_FUENTE}, páginas 27 a 29.`}>
          <p>Todas son de selección múltiple con única respuesta. Cada una trae tres cosas:</p>
          <ul className="list-disc pl-5 flex flex-col gap-1.5">
            <li><b>El enunciado:</b> una situación, una figura o un texto.</li>
            <li><b>La tarea:</b> lo que te piden hacer.</li>
            <li><b>Las opciones:</b> solo una responde a la tarea.</li>
          </ul>
          <p>No basta con saber conceptos o datos: hay que usarlos para resolver situaciones.</p>
        </Bloque>

        <Bloque titulo="Cómo se responde en papel" fuente={`${GUIA_FUENTE}, páginas 27 y 28.`}>
          <ul className="list-disc pl-5 flex flex-col gap-1.5">
            <li>Te dan el cuadernillo, la hoja de respuestas y una hoja de operaciones.</li>
            <li>La opción se marca en la hoja de respuestas, no en el cuadernillo.</li>
            <li>La hoja de operaciones no se califica, pero hay que devolverla con lo demás.</li>
          </ul>
          <div className="flex flex-col items-start gap-3 rounded-medio bg-papel-2 p-4">
            <span aria-hidden="true" className="flex gap-2">
              {["A", "B", "C", "D"].map((l) => (
                <span key={l} className={`size-9 rounded-full grid place-items-center text-sm font-bold border-2 border-tinta ${l === "B" ? "bg-tinta text-papel" : ""}`}>{l}</span>
              ))}
            </span>
            <p className="text-sm">Rellena el círculo completo. Así se marca la B.</p>
          </div>
        </Bloque>

        <Bloque titulo="Cómo se calcula el puntaje"
          fuente="Icfes, Resolución 268 de 2020, artículo 5." enlace={{ href: RESOLUCION, texto: "Leer la resolución" }}>
          <p>Cada prueba va de 0 a 100. El puntaje global, de 0 a 500.</p>
          <p>
            Lectura crítica, Matemáticas, Sociales y Ciencias <b>pesan 3</b> cada una. Inglés <b>pesa 1</b>. Se saca ese promedio y se multiplica por 5.
          </p>
          <p className="rounded-medio bg-papel-2 p-4 text-sm">
            El porcentaje de aciertos de esta app no es un puntaje del Icfes: el puntaje de cada prueba sale de un modelo estadístico, no de contar aciertos.
          </p>
        </Bloque>

        <Bloque titulo="Fechas de 2027" fuente="Icfes, calendarios de 2027, versión 1 del 10 de noviembre de 2026.">
          {CALENDARIOS.map((c) => (
            <section key={c.id} className="flex flex-col gap-2">
              <h3 className="font-bold">{c.nombre}</h3>
              <dl className="rounded-medio bg-papel-2 p-4 flex flex-col gap-2.5">
                {c.etapas.map((e) => (
                  <div key={e.nombre} className={e.nombre === "Examen" ? "font-bold text-enlace" : ""}>
                    <dt className="text-sm">{e.nombre}</dt>
                    <dd className="font-semibold">{e.fecha}</dd>
                  </div>
                ))}
              </dl>
              <div><Enlace href={c.pdf}>Ver el calendario (PDF)</Enlace></div>
            </section>
          ))}
          <p className="text-sm text-tinta-2">El Icfes publica cada año las del siguiente y puede cambiarlas.</p>
        </Bloque>

        <Bloque titulo="El día del examen"
          fuente="Icfes, comunicado del 8 de agosto de 2025." enlace={{ href: COMUNICADO, texto: "Leer el comunicado" }}>
          <ul className="list-disc pl-5 flex flex-col gap-1.5">
            <li>Documento de identidad válido, como la tarjeta de identidad. Sin él no se presenta el examen. Si es digital, se muestra desde su aplicación: no sirven fotos ni impresiones.</li>
            <li>Lápiz de mina n.º 2, borrador de nata y tajalápiz.</li>
            <li>Celular y otros aparatos electrónicos, fuera: usarlos puede anular el examen.</li>
            <li>Las dos sesiones son el mismo día: en 2025 la primera empezó a las 7:00 a. m. y la segunda a la 1:30 p. m.</li>
          </ul>
          <p className="text-sm text-tinta-2">Es lo que se pidió en 2025. Para tu año manda lo que diga tu citación.</p>
        </Bloque>

        <section className="flex flex-col gap-1">
          <h2 className="text-xl font-bold mb-1">Ir a la fuente</h2>
          {ENLACES.map((e) => <div key={e.url}><Enlace href={e.url}>{e.texto}</Enlace></div>)}
          <p className="text-xs text-tinta-2 mt-2">
            El Icfes es el autor del material citado. Resumen para uso académico personal y sin ánimo de lucro; esta app no es del Icfes.
          </p>
        </section>
      </main>
    </>
  );
}
