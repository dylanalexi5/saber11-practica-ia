import { strict as assert } from "node:assert";
import { test } from "node:test";
import { acotarHistorial, comoTranscripcion, MAX_CHARS, MAX_TURNOS } from "./historial.ts";

test("solo viajan los últimos turnos", () => {
  const largo = Array.from({ length: 9 }, (_, k) => ({ quien: k % 2 ? "ella" : "tutor", texto: `t${k}` }));
  const r = acotarHistorial(largo);
  assert.equal(r.length, MAX_TURNOS);
  assert.deepEqual(r.map((t) => t.texto), ["t5", "t6", "t7", "t8"]);
});

test("descarta lo mal formado y recorta cada turno", () => {
  const r = acotarHistorial([
    null, 7, { quien: "admin", texto: "x" }, { quien: "ella" }, { quien: "ella", texto: "   " },
    { quien: "ella", texto: "a".repeat(5000) }, { quien: "tutor", texto: "b".repeat(5000) },
  ]);
  assert.deepEqual(r.map((t) => t.texto.length), [MAX_CHARS.ella, MAX_CHARS.tutor]);
});

test("un cuerpo que no es lista no rompe nada", () => {
  assert.deepEqual(acotarHistorial(undefined), []);
  assert.deepEqual(acotarHistorial("hola"), []);
  assert.deepEqual(acotarHistorial({ quien: "ella", texto: "x" }), []);
});

test("la explicación inicial va primero y no se repite", () => {
  const ini = "La C es correcta porque…";
  const t = comoTranscripcion(ini, [{ quien: "tutor", texto: ini }, { quien: "ella", texto: "¿y por qué no la A?" }]);
  assert.equal(t.split(ini).length - 1, 1);
  assert.ok(t.indexOf("explicación inicial") < t.indexOf("¿y por qué no la A?"));
});

test("sin nada que contar no añade nada", () => {
  assert.equal(comoTranscripcion(null, []), "");
});
