import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GUIA, MINUTOS_SESION } from "./guia.ts";

const leer = (f: string) => JSON.parse(readFileSync(new URL(`../../data/${f}`, import.meta.url), "utf8"));
const tax = leer("taxonomy.json").pruebas;
const examen = leer("exam_config.json");

type Nodo = { label: string; weight_pct?: number; afirmaciones?: Nodo[] };

test("los porcentajes de la guía son los de la taxonomía y suman 100", () => {
  assert.deepEqual(Object.keys(GUIA).sort(), Object.keys(tax).sort());
  for (const [id, g] of Object.entries(GUIA)) {
    const cs: Nodo[] = tax[id].competencias;
    // Lectura e Inglés tienen una sola competencia: ahí el peso va en las afirmaciones o partes
    const pesos = (cs.length === 1 ? cs[0].afirmaciones! : cs).map((c) => c.weight_pct);
    assert.deepEqual(g.renglones.map((r) => r.pct), pesos, id);
    assert.equal(g.renglones.reduce((s, r) => s + r.pct, 0), 100, id);
    if (cs.length > 1) assert.deepEqual(g.renglones.map((r) => r.nombre), cs.map((c) => c.label), id);
  }
});

test("las cantidades por sesión y el tiempo son los de exam_config", () => {
  for (const [id, g] of Object.entries(GUIA)) {
    const s = examen.pruebas[id].sessions;
    assert.deepEqual(g.sesiones, [s["1"] ?? 0, s["2"] ?? 0], id);
  }
  assert.equal(Object.values(GUIA).flatMap((g) => g.sesiones).reduce((a, b) => a + b, 0), examen.total_items_scored);
  assert.equal(MINUTOS_SESION, examen.sessions["1"].minutes);
  assert.equal(MINUTOS_SESION, examen.sessions["2"].minutes);
});
