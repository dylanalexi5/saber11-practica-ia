import { strict as assert } from "node:assert";
import { test } from "node:test";
import { elegir, HORAS_SIN_REPETIR } from "./frescura.ts";

const filas = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
const HORA = 3600_000;
const AHORA = Date.parse("2027-03-03T10:00:00Z");
const hace = (h: number) => AHORA - h * HORA;
const ids = (r: { elegidas: { id: string }[] }) => r.elegidas.map((f) => f.id).sort();

test("no repite lo reciente mientras haya otras", () => {
  for (let k = 0; k < 50; k++) {
    const r = elegir(filas, new Map([["a", hace(1)], ["b", hace(2)]]), 3, Math.random, AHORA);
    assert.deepEqual(ids(r), ["c", "d", "e"]);
    assert.equal(r.repetidas, 0);
  }
});

test("lo nunca visto va antes que lo visto hace tiempo", () => {
  for (let k = 0; k < 50; k++) {
    const r = elegir(filas, new Map([["a", hace(900)], ["b", hace(500)], ["c", hace(700)]]), 3, Math.random, AHORA);
    assert.deepEqual(ids(r), ["a", "d", "e"]); // d y e nuevas; a, la más antigua
    assert.equal(r.repetidas, 0); // fuera de la ventana no es repetir
  }
});

test("si no alcanzan, completa con las más antiguas y dice cuántas son recientes", () => {
  const r = elegir(filas, new Map([["a", hace(3)], ["b", hace(30)], ["c", hace(20)], ["d", hace(1)]]), 3, Math.random, AHORA);
  assert.deepEqual(ids(r), ["b", "c", "e"]);
  assert.equal(r.repetidas, 2);
});

test("sin historial salen todas sin duplicarse", () => {
  const r = elegir(filas, new Map(), 50);
  assert.equal(new Set(r.elegidas.map((f) => f.id)).size, 5);
});

test("la ventana es de 48 horas", () => {
  assert.equal(HORAS_SIN_REPETIR, 48);
  const una = [{ id: "a" }];
  assert.equal(elegir(una, new Map([["a", hace(47)]]), 1, Math.random, AHORA).repetidas, 1);
  assert.equal(elegir(una, new Map([["a", hace(49)]]), 1, Math.random, AHORA).repetidas, 0);
});
