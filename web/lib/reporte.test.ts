import { strict as assert } from "node:assert";
import { test } from "node:test";
import { MAX_DETALLE, MOTIVOS, textoReporte } from "./reporte.ts";

test("el motivo basta; el detalle es opcional y se recorta", () => {
  assert.equal(textoReporte("imagen", undefined), MOTIVOS.imagen);
  assert.equal(textoReporte("texto", "  falta la fracción "), `${MOTIVOS.texto}: falta la fracción`);
  assert.equal(textoReporte("otro", "a".repeat(5000))?.length, MOTIVOS.otro.length + 2 + MAX_DETALLE);
});

test("un motivo que no existe se rechaza", () => {
  for (const raro of [undefined, 3, "", "hackeo", "toString", "__proto__"]) assert.equal(textoReporte(raro, "x"), null);
});
