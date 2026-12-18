import test from "node:test";
import assert from "node:assert/strict";
import { escaparIlike, coincideExacto, esArchivado, nombreArchivado } from "./perfilNombre.ts";

test("escaparIlike sanea comodines de SQL y PostgREST", () => {
  assert.equal(escaparIlike("*"), "_");
  assert.equal(escaparIlike("%"), "\\%");
  assert.equal(escaparIlike("_"), "\\_");
  assert.equal(escaparIlike("Ana*"), "Ana_");
  assert.equal(escaparIlike("a%b_c*d\\e"), "a\\%b\\_c_d\\\\e");
});

test("coincideExacto requiere igualdad exacta insensible a mayúsculas", () => {
  assert.equal(coincideExacto("Ana", "ana"), true);
  assert.equal(coincideExacto("  Ana  ", "ana"), true);
  assert.equal(coincideExacto("ANA", "Ana"), true);

  // M-4: '*' nunca debe coincidir con un perfil real
  assert.equal(coincideExacto("*", "Ana"), false);
  assert.equal(coincideExacto("%", "Ana"), false);
  assert.equal(coincideExacto("_", "Ana"), false);
  assert.equal(coincideExacto("K*", "Ana"), false);
  assert.equal(coincideExacto("Ana", "Luis"), false);
});

test("un perfil archivado se reconoce, y un nombre normal no", () => {
  const a = nombreArchivado("Ana", new Date("2026-11-25T03:20:27.900Z"));
  assert.equal(a, "Ana (hasta 2026-11-25 03:20:27)");
  assert.equal(esArchivado(a), true);
  assert.equal(coincideExacto("Ana", a), false); // el nombre queda libre para el perfil nuevo
  for (const n of ["Ana", "Ana (hasta)", "Ana (hasta 2026)", "(hasta 2026-11-25 03:20:27)x"]) assert.equal(esArchivado(n), false, n);
});
