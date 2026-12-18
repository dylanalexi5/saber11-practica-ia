// Fechas oficiales del examen y cuenta regresiva. Lógica pura y probada.

export type Calendario = {
  id: string;
  nombre: string;
  examen: string; // AAAA-MM-DD
  etapas: { nombre: string; fecha: string }[];
  pdf: string;
};

/** Leídas en los dos PDF del Icfes (versión 1, 10 de noviembre de 2026). Al publicarse otro año, se añaden aquí. */
export const CALENDARIOS: Calendario[] = [
  {
    id: "2027-1",
    nombre: "Primer semestre de 2027 (calendario B)",
    examen: "2027-04-18",
    etapas: [
      { nombre: "Registro y pago ordinario", fecha: "1 de diciembre de 2026 al 29 de enero de 2027" },
      { nombre: "Registro y pago extraordinario", fecha: "1 al 12 de febrero de 2027" },
      { nombre: "Citación", fecha: "2 de abril de 2027" },
      { nombre: "Examen", fecha: "domingo 18 de abril de 2027" },
      { nombre: "Resultados", fecha: "11 de junio de 2027" },
    ],
    pdf: "https://www.icfes.gov.co/wp-content/uploads/2026/11/V1_2027_Calendario11B.pdf",
  },
  {
    id: "2027-2",
    nombre: "Segundo semestre de 2027 (calendario A)",
    examen: "2027-08-22",
    etapas: [
      { nombre: "Registro y pago ordinario", fecha: "15 de marzo al 30 de abril de 2027" },
      { nombre: "Registro y pago extraordinario", fecha: "3 al 21 de mayo de 2027" },
      { nombre: "Citación", fecha: "6 de agosto de 2027" },
      { nombre: "Examen", fecha: "domingo 22 de agosto de 2027" },
      { nombre: "Resultados", fecha: "22 de octubre de 2027" },
    ],
    pdf: "https://www.icfes.gov.co/wp-content/uploads/2026/11/V1_2027_Calendario11A.pdf",
  },
];

/** Una fecha AAAA-MM-DD que exista de verdad (no 2027-02-30). */
export function esFecha(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Días de calendario entre dos fechas; negativo si ya pasó. */
export function diasHasta(fecha: string, hoy: string): number {
  return Math.round((Date.parse(`${fecha}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / 86_400_000);
}

/** «20 semanas y 5 días». Vacío por debajo de dos semanas: ahí bastan los días. */
export function enSemanas(dias: number): string {
  if (dias < 14) return "";
  const s = Math.floor(dias / 7), d = dias % 7;
  return `${s} semanas${d ? ` y ${d} ${d === 1 ? "día" : "días"}` : ""}`;
}

export function fechaLarga(fecha: string): string {
  return new Date(`${fecha}T00:00:00Z`).toLocaleDateString("es-CO", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });
}

/** «12:30» para un reloj de segundos. */
export function enReloj(segundos: number): string {
  return `${String(Math.floor(segundos / 60)).padStart(2, "0")}:${String(segundos % 60).padStart(2, "0")}`;
}
