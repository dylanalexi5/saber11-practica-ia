import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  descartarPrecargas, edad, leer, olvidarDatos, pedir, poner, precargar, quitar, rutaPreguntas, suscribir, tomarPrecarga,
} from "./datos.ts";

// Un localStorage y un fetch de mentira
class Memoria {
  [k: string]: unknown;
  getItem(k: string) { return Object.hasOwn(this, k) ? (this[k] as string) : null; }
  setItem(k: string, v: string) { this[k] = v; }
  removeItem(k: string) { delete this[k]; }
}
let pedidas: string[] = [];
let responder: (ruta: string) => Promise<{ status: number; body: unknown }>;
let destino = "";

beforeEach(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.localStorage = new Memoria();
  g.location = { replace: (u: string) => { destino = u; } };
  g.fetch = async (ruta: string) => {
    pedidas.push(ruta);
    const { status, body } = await responder(ruta);
    return { ok: status < 300, status, json: async () => body };
  };
  olvidarDatos();
  pedidas = [];
  destino = "";
  responder = async () => ({ status: 200, body: { n: 1 } });
});

test("lo traído queda en memoria y en el teléfono, con la misma referencia", async () => {
  await pedir("/api/progreso");
  assert.deepEqual(leer("/api/progreso"), { n: 1 });
  assert.equal(leer("/api/progreso"), leer("/api/progreso"));
  assert.ok(edad("/api/progreso") < 1000);
  assert.equal(edad("/api/otra"), Infinity);
  assert.match(localStorage.getItem("icfes_datos:v1:/api/progreso")!, /"n":1/);
});

test("dos pedidos a la vez comparten la petición; después se vuelve a pedir", async () => {
  await Promise.all([pedir("/a"), pedir("/a")]);
  assert.equal(pedidas.length, 1);
  await pedir("/a");
  assert.equal(pedidas.length, 2);
});

test("sin red se conserva lo último conocido", async () => {
  await pedir("/a");
  responder = async () => { throw new Error("sin red"); };
  await assert.rejects(pedir("/a"));
  assert.deepEqual(leer("/a"), { n: 1 });
});

test("olvidar borra todo y lo que venía en camino ya no se guarda", async () => {
  let soltar = () => {};
  responder = () => new Promise((r) => { soltar = () => r({ status: 200, body: { viejo: true } }); });
  const p = pedir("/a");
  olvidarDatos();
  soltar();
  await p;
  assert.equal(leer("/a"), undefined);
  assert.deepEqual(Object.keys(localStorage), []);
});

test("olvidar no toca la cola de respuestas ni la sesión", () => {
  localStorage.setItem("icfes_cola_respuestas", "[1]");
  poner("/a", 1);
  olvidarDatos();
  assert.deepEqual(Object.keys(localStorage), ["icfes_cola_respuestas"]);
});

test("con el código de acceso vencido se olvida todo y se va a la entrada; sin perfil, no", async () => {
  await pedir("/a");
  responder = async () => ({ status: 401, body: { error: "sin perfil" } });
  await assert.rejects(pedir("/a"));
  assert.equal(destino, "");
  assert.deepEqual(leer("/a"), { n: 1 });
  responder = async () => ({ status: 401, body: { error: "no autorizado" } });
  await assert.rejects(pedir("/a"));
  assert.equal(destino, "/login");
  assert.equal(leer("/a"), undefined);
});

test("basura en el teléfono no rompe la lectura", () => {
  localStorage.setItem("icfes_datos:v1:/x", "{no es json");
  localStorage.setItem("icfes_datos:v1:/y", '{"v":1}');
  assert.equal(leer("/x"), undefined);
  assert.equal(leer("/y"), undefined);
});

test("avisa a quien está mirando, y quitar deja de mostrarlo", () => {
  let n = 0;
  const salir = suscribir(() => n++);
  poner("/a", 1);
  quitar("/a");
  salir();
  poner("/a", 2);
  assert.equal(n, 2);
});

test("un lote precargado sirve una vez, caduca y se descarta al responder", async () => {
  const ruta = rutaPreguntas({ n: 10 });
  assert.equal(ruta, "/api/questions?n=10");
  assert.equal(rutaPreguntas({ n: "5", eje: "mat.c1", prueba: "matematicas" }), "/api/questions?prueba=matematicas&eje=mat.c1&n=5");
  precargar(ruta, 0);
  precargar(ruta, 1000);
  assert.equal(pedidas.length, 1);
  assert.deepEqual(await tomarPrecarga(ruta, 2000), { n: 1 });
  assert.equal(tomarPrecarga(ruta, 2000), null);
  precargar(ruta, 0);
  assert.equal(tomarPrecarga(ruta, 11 * 60_000), null);
  precargar(ruta, 0);
  descartarPrecargas();
  assert.equal(tomarPrecarga(ruta, 1), null);
  assert.equal(localStorage.getItem("icfes_datos:v1:" + ruta), null); // nunca al teléfono
});
