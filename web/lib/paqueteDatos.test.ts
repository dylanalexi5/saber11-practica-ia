import assert from "node:assert/strict";
import test from "node:test";
import { armarPaquete, cacheVersionPorTramo, coincideEtag, type PreguntaPaquete } from "./paqueteDatos.ts";

function preguntaBase(id: string, extra: Partial<PreguntaPaquete & { clave?: string; sealed?: boolean }> = {}) {
  return {
    id,
    source_ref: "P1",
    page: 1,
    prueba: "matematicas",
    type: "mcq",
    group_id: null,
    stem_md: "Enunciado",
    figure_paths: ["fig.webp"],
    options: [
      { key: "A", text_md: "1", image: null },
      { key: "B", text_md: "2", image: "https://ej/op.webp" },
    ],
    original_crop: "orig.webp",
    attribution: "ICFES",
    taxonomy_ids: ["mat.c1"],
    group_md: null,
    group_figure_urls: [],
    figure_urls: ["https://ej/fig.webp"],
    original_url: "https://ej/orig.webp",
    ...extra,
  };
}

test("armarPaquete excluye preguntas sealed aunque entren en las filas", () => {
  const paq = armarPaquete(
    [
      preguntaBase("q-normal", { clave: "B" }),
      preguntaBase("q-sellada", { sealed: true, clave: "A" }),
    ],
    [
      { id: "q-normal", clave: "B", explanation_md: "Draft", explanation_status: "draft", sealed: false },
      { id: "q-sellada", clave: "A", explanation_md: "Ok", explanation_status: "revisada", sealed: true },
    ],
    [{ id: "mat.c1", label: "Interpretación" }],
    "2026-11-25T00:00:00Z",
  );

  assert.deepEqual(paq.preguntas.map((q) => q.id), ["q-normal"]);
  assert.equal("clave" in paq.preguntas[0], false);
  assert.equal("sealed" in paq.preguntas[0], false);
  assert.deepEqual(Object.keys(paq.claves), ["q-normal"]);
  assert.equal(paq.claves["q-normal"].explicacion, null);
});

test("armarPaquete calcula versión determinista y coincideEtag responde a ETag con comillas o W/", () => {
  const p1 = armarPaquete(
    [preguntaBase("q-1")],
    [{ id: "q-1", clave: "C", explanation_md: "Revisada", explanation_status: "revisada" }],
    [{ id: "mat.c1", label: "Interpretación" }],
    "2026-11-25T00:00:00Z",
  );
  const p2 = armarPaquete(
    [preguntaBase("q-1")],
    [{ id: "q-1", clave: "C", explanation_md: "Revisada", explanation_status: "revisada" }],
    [{ id: "mat.c1", label: "Interpretación" }],
    "2026-12-01T00:00:00Z",
  );

  assert.equal(p1.version, p2.version);
  assert.equal(p1.claves["q-1"].explicacion, "Revisada");
  assert.deepEqual(p1.figuras, ["https://ej/fig.webp", "https://ej/op.webp"]);
  assert.deepEqual(p1.originales, ["https://ej/orig.webp"]);
  assert.equal(coincideEtag(`"${p1.version}"`, p1.version), true);
  assert.equal(coincideEtag(`W/"${p1.version}"`, p1.version), true);
  assert.equal(coincideEtag('"otra"', p1.version), false);
});

test("cacheVersionPorTramo reutiliza la versión por 5 minutos y renueva al cambiar de tramo", async () => {
  let ahora = 600_000;
  let llamadas = 0;
  const obtener = cacheVersionPorTramo(
    async () => {
      llamadas++;
      await new Promise((r) => setTimeout(r, 10));
      return `v-${llamadas}`;
    },
    300,
    () => ahora,
  );

  const [a, b] = await Promise.all([obtener("s1"), obtener("s1")]);
  const c = await obtener("s1");
  assert.equal(a, "v-1");
  assert.equal(b, "v-1");
  assert.equal(c, "v-1");
  assert.equal(llamadas, 1);

  ahora += 300_000;
  const d = await obtener("s1");
  assert.equal(d, "v-2");
  assert.equal(llamadas, 2);
});
