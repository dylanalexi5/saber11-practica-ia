// Qué imágenes de una pregunta se le mandan al tutor. Lógica pura y probada.

export type Imagen = { ruta: string; rotulo: string };
type Entrada = {
  grupo: { prompt_md: string | null; figure_paths: string[] } | null;
  figure_paths: string[];
  options: { key: string; image: string | null }[];
  original_crop?: string | null;
};

/** Tope por petición: contiene el costo. */
export const MAX_IMAGENES = 12;
/** Las que admite el modelo rápido (Groq) en una petición. */
export const MAX_RAPIDO = 3;
// ponytail: los recortes originales de Interactivo y Aleatoriedad (banco de Matemáticas) no siempre abarcan sus
// opciones gráficas. Hoy ninguna de sus preguntas activas pasa de tres imágenes; sacarlas de aquí al corregirlos.
const ORIGINAL_INCOMPLETO = /^mat_banco_(?:interactivo|aleatoriedad)\//;

/**
 * Lo mismo que ve la estudiante, en el mismo orden y con rótulo, para que el modelo sepa cuál imagen
 * es cada opción. El recorte de página de un texto base (`_orig`) no se manda si el texto ya va
 * escrito: es la misma lectura repetida como imagen. Si son más de las que admite el modelo rápido,
 * va el recorte impreso de la pregunta, que trae la figura y las cuatro opciones con su letra.
 */
export function imagenesDe({ grupo, figure_paths, options, original_crop }: Entrada): Imagen[] {
  const textoLargo = (grupo?.prompt_md ?? "").length > 200;
  const delGrupo = (grupo?.figure_paths ?? []).filter((p) => !(textoLargo && /_orig\.webp$/.test(p)));
  const base = delGrupo.map((ruta, k) => ({ ruta, rotulo: `Imagen ${k + 1} del texto base` }));
  const todas = [
    ...base,
    ...figure_paths.map((ruta, k) => ({ ruta, rotulo: `Figura ${k + 1} del enunciado` })),
    ...options.flatMap((o) => (o.image ? [{ ruta: o.image, rotulo: `Imagen de la opción ${o.key}` }] : [])),
  ];
  if (todas.length > MAX_RAPIDO && base.length < MAX_RAPIDO && original_crop && !ORIGINAL_INCOMPLETO.test(original_crop)) {
    return [...base, { ruta: original_crop, rotulo: "La pregunta completa como está impresa (figura y opciones con su letra)" }];
  }
  return todas.slice(0, MAX_IMAGENES);
}

/** Una explicación guardada antes de que el tutor viera imágenes: conviene volver a pedirla. */
export function confiesaNoVer(texto: string): boolean {
  return /no (?:puedo|podemos|me es posible|es posible)\s+(?:ver|visualizar|extraer|observar)/i.test(texto);
}

/**
 * Detecta si la explicación hace referencia a la persona que respondió ("la estudiante", "marcaste", etc.).
 * Una explicación que hable de quién marcó no debe guardarse como explicación general compartida (docs/09 §I-3).
 */
export function hablaDeQuienMarco(texto: string): boolean {
  return /\b(?:la estudiante|llev[oó]\s+a\s+(?:marcar|elegir)|marcaste|elegiste)\b/i.test(texto);
}
