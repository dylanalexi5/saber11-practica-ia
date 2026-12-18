import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { agregar, aPalabras, guardarMarcas, leerMarcas, olvidarMarcas, quitarEn } from "./marcas.ts";

class Memoria {
  [k: string]: unknown;
  getItem(k: string) { return Object.hasOwn(this, k) ? (this[k] as string) : null; }
  setItem(k: string, v: string) { this[k] = v; }
  removeItem(k: string) { delete this[k]; }
}
beforeEach(() => { (globalThis as unknown as Record<string, unknown>).localStorage = new Memoria(); });

test("resalta palabras completas, en cualquier sentido", () => {
  const t = "Nadie es justo por voluntad";
  const de = (a: number, b: number) => { const r = aPalabras(t, a, b); return r && t.slice(...r); };
  assert.equal(de(7, 11), "es justo");
  assert.equal(de(11, 7), "es justo");
  assert.equal(de(2, 2), "Nadie");
  assert.equal(de(5, 6), null); // solo un espacio
  assert.equal(de(5, 8), "es");
  assert.equal(de(20, 999), "voluntad");
  assert.equal(aPalabras("", 0, 0), null);
});

test("junta lo que se toca y deja aparte lo demás", () => {
  assert.deepEqual(agregar([[0, 5]], [6, 9]), [[0, 9]]);
  assert.deepEqual(agregar([[0, 5], [20, 25]], [3, 21]), [[0, 25]]);
  assert.deepEqual(agregar([[10, 12]], [0, 5]), [[0, 5], [10, 12]]);
});

test("un toque quita solo el tramo tocado", () => {
  assert.deepEqual(quitarEn([[0, 5], [10, 12]], 11), [[0, 5]]);
  assert.deepEqual(quitarEn([[0, 5]], 5), [[0, 5]]);
});

test("recuerda por pregunta, sin mezclar resaltado y tachado", () => {
  guardarMarcas("q1", { tramos: [[0, 5]], largo: 30 }, 1);
  guardarMarcas("q1", { tachadas: ["A"] }, 2);
  assert.deepEqual(leerMarcas("q1"), { tramos: [[0, 5]], largo: 30, tachadas: ["A"], hora: 2 });
  assert.deepEqual(leerMarcas("q2").tramos, []);
  guardarMarcas("q1", { tramos: [], tachadas: [] }, 3);
  assert.equal(localStorage.getItem("icfes_marcas:v1"), "{}");
});

test("guarda las 80 más recientes y aguanta basura", () => {
  for (let k = 0; k < 90; k++) guardarMarcas(`q${k}`, { tachadas: ["B"] }, k);
  assert.deepEqual(leerMarcas("q9").tachadas, []);
  assert.deepEqual(leerMarcas("q10").tachadas, ["B"]);
  localStorage.setItem("icfes_marcas:v1", "{no");
  assert.deepEqual(leerMarcas("q10").tachadas, []);
  localStorage.setItem("icfes_marcas:v1", '{"q1":5}');
  assert.deepEqual(leerMarcas("q1").tramos, []);
  olvidarMarcas();
  assert.equal(localStorage.getItem("icfes_marcas:v1"), null);
});
