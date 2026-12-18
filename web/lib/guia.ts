// Lo que el Icfes dice de su examen, resumido con palabras propias y con la página de donde sale.
// Los porcentajes y cantidades se comprueban contra data/taxonomy.json y data/exam_config.json (guia.test.ts).

export const GUIA_FUENTE = "ICFES, Guía de orientación Saber 11.º 2026-1 (Calendario B)";

export type Renglon = { nombre: string; pct: number; detalle: string };
export type GuiaPrueba = {
  sesiones: [number, number]; // preguntas en cada sesión
  resumen: string;
  que: string; // cómo se llama lo que se reparte en porcentajes
  renglones: Renglon[];
  temas: { titulo: string; texto: string }[];
  ojo: string[];
  paginas: string;
  marco: string;
};

const W = "https://www.icfes.gov.co/wp-content/uploads";

export const GUIA: Record<string, GuiaPrueba> = {
  matematicas: {
    sesiones: [25, 25],
    resumen: "Enfrentar situaciones que se resuelven con herramientas matemáticas.",
    que: "Competencias",
    renglones: [
      { nombre: "Interpretación y representación", pct: 34, detalle: "Entender datos y esquemas en distintos formatos y pasarlos de uno a otro." },
      { nombre: "Formulación y ejecución", pct: 43, detalle: "Plantear una estrategia para un problema con cantidades y llevarla a cabo." },
      { nombre: "Argumentación", pct: 23, detalle: "Decidir si un procedimiento o una estrategia es válido, y por qué." },
    ],
    temas: [
      { titulo: "Estadística", texto: "Tablas y gráficas, conjuntos, promedio y rango, conteos, población y muestra. También mediana, varianza, percentiles, combinaciones y permutaciones." },
      { titulo: "Geometría", texto: "Triángulos, círculos, paralelogramos, esferas y cilindros, paralelas y perpendiculares, plano cartesiano. También semejanza, Pitágoras, Tales y transformaciones." },
      { titulo: "Álgebra y cálculo", texto: "Fracciones, razones, decimales y porcentajes, operaciones y potencias, relaciones lineales y tasas. También expresiones algebraicas, funciones y sucesiones." },
    ],
    ojo: ["Los problemas vienen de la vida familiar, el trabajo, la comunidad o la ciencia."],
    paginas: "12 y 30 a 38",
    marco: `${W}/2024/11/Marco-de-referencia-Prueba-de-matematicas-saber-11-1.pdf`,
  },
  lectura_critica: {
    sesiones: [41, 0],
    resumen: "Entender, interpretar y evaluar textos de la vida diaria y académicos no especializados.",
    que: "Lo que se evalúa",
    renglones: [
      { nombre: "Contenidos locales", pct: 25, detalle: "Entender palabras, frases y datos que están escritos en el texto." },
      { nombre: "Sentido global", pct: 42, detalle: "Ver cómo se conectan las partes para darle sentido a todo el texto." },
      { nombre: "Reflexión y evaluación", pct: 33, detalle: "Tomar distancia: intención del autor, validez de los argumentos, supuestos." },
    ],
    temas: [
      { titulo: "Textos continuos", texto: "Literarios (24 % de las preguntas), filosóficos (30 %) y otros informativos (30 %)." },
      { titulo: "Textos discontinuos", texto: "Caricatura o cómic (8 %) e informativos como infografías, tablas, avisos o manuales (8 %)." },
    ],
    ojo: [
      "No exige conocimientos de ninguna materia: se trabaja con lo que dice el texto.",
      "En los textos filosóficos no se pregunta historia de la filosofía, aunque conocer autores y debates ayuda.",
    ],
    paginas: "12 y 39 a 45",
    marco: `${W}/2025/02/31-mayo-marco-de-referencia-modulo-lectura-cri-250217-140033.pdf`,
  },
  ciencias_naturales: {
    sesiones: [29, 29],
    resumen: "Comprender y usar ideas de la ciencia para explicar fenómenos y resolver problemas.",
    que: "Competencias",
    renglones: [
      { nombre: "Uso comprensivo del conocimiento científico", pct: 30, detalle: "Relacionar un fenómeno con los conceptos que lo describen." },
      { nombre: "Explicación de fenómenos", pct: 30, detalle: "Explicar cómo ocurre algo a partir de observaciones, modelos y conceptos." },
      { nombre: "Indagación", pct: 40, detalle: "Observar datos, encontrar patrones y sacar conclusiones." },
    ],
    temas: [
      { titulo: "Biológico (30 %)", texto: "Seres vivos y homeostasis, herencia y reproducción, ecología, evolución." },
      { titulo: "Físico (30 %)", texto: "Movimiento y fuerzas, energía, ondas, electromagnetismo, calor, gravedad." },
      { titulo: "Químico (30 %)", texto: "Átomo y enlaces, materia, cambios químicos, estequiometría, mezclas, solubilidad, gases." },
      { titulo: "Ciencia, tecnología y sociedad (10 %)", texto: "Deforestación, efecto invernadero, transgénicos, basuras. No pide saber del tema de antes." },
    ],
    ojo: ["No mide conocimientos sueltos: mide razonar, decidir y resolver con lo que se presenta."],
    paginas: "12 y 54 a 62",
    marco: `${W}/2024/11/Marco-de-referencia-Prueba-de-ciencias-naturales-Saber-11-2.pdf`,
  },
  sociales: {
    sesiones: [25, 25],
    resumen: "Comprender el mundo social y usar esa comprensión para ejercer la ciudadanía.",
    que: "Competencias",
    renglones: [
      { nombre: "Pensamiento social", pct: 30, detalle: "Conceptos básicos, Constitución y participación, y el tiempo y el espacio de los hechos." },
      { nombre: "Interpretación y análisis de perspectivas", pct: 40, detalle: "Qué quiere cada actor de un conflicto, y qué tan sólidos son fuentes y argumentos." },
      { nombre: "Pensamiento reflexivo y sistémico", pct: 30, detalle: "Las dimensiones de un problema y qué efecto tiene cada solución en ellas." },
    ],
    temas: [
      { titulo: "Constitución", texto: "Fundamentos, derechos y deberes, organización del Estado y mecanismos de participación." },
      { titulo: "Historia y geografía", texto: "Relacionar hechos y problemas con su momento y su lugar." },
    ],
    ojo: ["No se responde desde tu opinión, ni desde lo «políticamente correcto» o el deber ser."],
    paginas: "12 y 46 a 53",
    marco: `${W}/2024/11/Marco-de-referencia-Prueba-de-sociales-y-ciudadanas-saber-11-1.pdf`,
  },
  ingles: {
    sesiones: [0, 55],
    resumen: "Comunicarse en inglés, medido con lectura y uso de la lengua.",
    que: "Partes de la prueba",
    renglones: [
      { nombre: "Parte 1", pct: 11, detalle: "Vocabulario: 5 descripciones para 7 palabras (A a G); sobran dos." },
      { nombre: "Parte 2", pct: 11, detalle: "Avisos: dónde puede aparecer cada uno. 3 opciones." },
      { nombre: "Parte 3", pct: 11, detalle: "Conversaciones cortas: elegir la mejor respuesta. 3 opciones." },
      { nombre: "Parte 4", pct: 18, detalle: "Completar un texto con la palabra correcta según la gramática. 3 opciones." },
      { nombre: "Parte 5", pct: 16, detalle: "Comprensión literal: lo que el texto dice, con otras palabras. 3 opciones." },
      { nombre: "Parte 6", pct: 11, detalle: "Inferir: intención del autor y aspectos del texto. 4 opciones." },
      { nombre: "Parte 7", pct: 22, detalle: "Completar un texto con gramática y vocabulario. 4 opciones." },
    ],
    temas: [{ titulo: "Niveles del resultado", texto: "Pre A1, A1, A2 y B1, según el Marco Común Europeo." }],
    ojo: [],
    paginas: "12 y 63 a 65",
    marco: `${W}/2025/03/Marcos-de-referencia-ingle%CC%81s-saber-11-tyt-pro-1.pdf`,
  },
};

export const MINUTOS_SESION = 270;

export const ENLACES = [
  { texto: "Saber 11 en la página del Icfes", url: "https://www.icfes.gov.co/evaluaciones-icfes/saber-11/" },
  { texto: "Guía de orientación oficial", url: "https://www.icfes.gov.co/evaluaciones-icfes/saber-11/guia-de-orientacion-examen-saber-11/" },
  { texto: "Caja de herramientas: qué se evalúa y preguntas explicadas", url: "https://www.icfes.gov.co/caja-de-herramientas-saber-11/" },
];
export const COMUNICADO = "https://www.icfes.gov.co/640-mil-personas-presentaran-las-pruebas-saber-11-calendario-a/";
export const RESOLUCION = "https://normograma.icfes.gov.co/compilacion/docs/resolucion_icfes_0268_2020.htm";
