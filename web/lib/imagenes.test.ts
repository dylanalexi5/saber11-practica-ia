import { strict as assert } from "node:assert";
import { test } from "node:test";
import { confiesaNoVer, hablaDeQuienMarco, imagenesDe, MAX_IMAGENES } from "./imagenes.ts";

const op = (key: string, image: string | null = null) => ({ key, image });

test("van en el orden de la pantalla y rotuladas por opción", () => {
  const r = imagenesDe({
    grupo: { prompt_md: null, figure_paths: ["g.webp"] }, figure_paths: ["f.webp"], options: [op("A"), op("B", "b.webp")],
  });
  assert.deepEqual(r.map((i) => i.ruta), ["g.webp", "f.webp", "b.webp"]);
  assert.equal(r[2].rotulo, "Imagen de la opción B");
});

test("el recorte de un texto que ya va escrito no se manda; el de uno sin texto, sí", () => {
  const con = (prompt_md: string | null) =>
    imagenesDe({ grupo: { prompt_md, figure_paths: ["g1_orig.webp"] }, figure_paths: [], options: [] }).length;
  assert.equal(con("x".repeat(500)), 0);
  assert.equal(con("Tabla:"), 1);
});

test("con más de tres va el recorte impreso, salvo en Interactivo y Aleatoriedad", () => {
  const de = (original_crop: string) => imagenesDe({
    grupo: null, figure_paths: ["f"], options: ["A", "B", "C", "D"].map((k) => op(k, k)), original_crop,
  }).map((i) => i.ruta);
  assert.deepEqual(de("cn_saber11_2026/q42_orig.webp"), ["cn_saber11_2026/q42_orig.webp"]);
  assert.equal(de("mat_banco_interactivo/q10_orig.webp").length, 5);
  assert.equal(de("mat_banco_aleatoriedad/q19_orig.webp").length, 5);
  for (const f of ["prof_medicion", "prof_aleatoriedad", "prof_otros", "conteo", "medicion", "variacion", "interactivo2"]) {
    assert.deepEqual(de(`mat_banco_${f}/q01_orig.webp`), [`mat_banco_${f}/q01_orig.webp`]); // recortes ya corregidos
  }
});

test("hay tope", () => {
  const muchas = Array.from({ length: 40 }, (_, k) => `${k}.webp`);
  assert.equal(imagenesDe({ grupo: null, figure_paths: muchas, options: [] }).length, MAX_IMAGENES);
});

test("reconoce una explicación escrita a ciegas", () => {
  assert.ok(confiesaNoVer("No podemos ver la imagen que acompaña la pregunta"));
  assert.ok(confiesaNoVer("No puedo visualizar o extraer las imágenes"));
  assert.ok(!confiesaNoVer("En la gráfica se ve que R2 crece."));
});

test("hablaDeQuienMarco detecta referencias a la estudiante y no da falsos positivos en explicaciones limpias", () => {
  // Frases reales observadas en la auditoría (Tabla I2 de docs/09)
  assert.ok(hablaDeQuienMarco("Esto llevó a la estudiante a elegir A por confusión en el texto."));
  assert.ok(hablaDeQuienMarco("La estudiante eligió A creyendo que todo dependía de ella."));
  assert.ok(hablaDeQuienMarco("Qué llevó a elegir C a la estudiante en este caso."));
  assert.ok(hablaDeQuienMarco("Razonamiento que llevó a marcar C al ver la gráfica."));
  assert.ok(hablaDeQuienMarco("La opción que marcaste no toma en cuenta la constante de gravitación."));
  assert.ok(hablaDeQuienMarco("Si elegiste D, confundiste el perímetro con el área superficial."));

  // Explicaciones correctas y limpias (deben dar false)
  assert.ok(!hablaDeQuienMarco(
    "La respuesta correcta es la B porque la densidad del agua es 1 g/cm³. La opción A confunde masa con volumen. Para la próxima: revisa las unidades."
  ));
  assert.ok(!hablaDeQuienMarco(
    "La gráfica muestra que la velocidad aumenta linealmente con el tiempo. La opción C es incorrecta porque supone aceleración nula."
  ));
  assert.ok(!hablaDeQuienMarco(
    "El autor utiliza una metáfora para ilustrar la fragilidad de la memoria. La opción D se descarta porque interpreta la frase en sentido literal."
  ));
});
