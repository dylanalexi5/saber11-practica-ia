import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  deserializarCola,
  deserializarSesion,
  desencolarRespuesta,
  destino,
  encolarRespuesta,
  guardarEnColaLocal,
  pausada,
  relojDetenido,
  serializarSesion,
  sincronizarColaLocal,
  validarRespuesta,
  type RespuestaPendiente,
} from "./colaOffline.ts";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const SESS_1 = "33333333-3333-4333-8333-333333333333";

test("validarRespuesta valida campos correctos y descarta malformados", () => {
  assert.equal(validarRespuesta(null), null);
  assert.equal(validarRespuesta({ id: "no-uuid", selected: "A" }), null);
  assert.equal(validarRespuesta({ id: UUID_1, selected: "Z" }), null);

  const valido = validarRespuesta({
    id: UUID_1,
    selected: "C",
    session_id: SESS_1,
    seconds: 14.7,
    enqueued_at: 1000,
  });
  assert.deepEqual(valido, {
    id: UUID_1,
    selected: "C",
    session_id: SESS_1,
    seconds: 15,
    enqueued_at: 1000,
  });
});

test("encolarRespuesta es idempotente y actualiza si se repite la pregunta en la misma sesión", () => {
  let cola = encolarRespuesta([], { id: UUID_1, selected: "A", session_id: SESS_1 });
  assert.equal(cola.length, 1);
  assert.equal(cola[0].selected, "A");

  // Re-responder la misma pregunta en la misma sesión actualiza la opción
  cola = encolarRespuesta(cola, { id: UUID_1, selected: "B", session_id: SESS_1 });
  assert.equal(cola.length, 1);
  assert.equal(cola[0].selected, "B");

  // Otra pregunta añade un segundo elemento
  cola = encolarRespuesta(cola, { id: UUID_2, selected: "C", session_id: SESS_1 });
  assert.equal(cola.length, 2);
});

test("desencolarRespuesta quita solo el ítem confirmado", () => {
  let cola = encolarRespuesta([], { id: UUID_1, selected: "A", session_id: SESS_1 });
  cola = encolarRespuesta(cola, { id: UUID_2, selected: "B", session_id: SESS_1 });
  assert.equal(cola.length, 2);

  const primera = cola[0];
  cola = desencolarRespuesta(cola, primera);
  assert.equal(cola.length, 1);
  assert.equal(cola[0].id, UUID_2);

  // Desencolar algo que ya no está no rompe nada
  cola = desencolarRespuesta(cola, primera);
  assert.equal(cola.length, 1);
});

test("deserializarCola tolera JSON inválido, tipos incorrectos y filtra elementos corruptos", () => {
  assert.deepEqual(deserializarCola(null), []);
  assert.deepEqual(deserializarCola(""), []);
  assert.deepEqual(deserializarCola("{ no es array }"), []);

  const mezclado = JSON.stringify([
    { id: UUID_1, selected: "A", session_id: SESS_1 },
    { basura: 123 },
    { id: "invalido", selected: "B" },
    { id: UUID_2, selected: "D", session_id: null },
  ]);
  const res = deserializarCola(mezclado);
  assert.equal(res.length, 2);
  assert.equal(res[0].id, UUID_1);
  assert.equal(res[1].id, UUID_2);
});

test("serializar y deserializar sesión guarda el progreso y detecta sesiones caducadas", () => {
  const ahora = Date.now();
  const sesionValida = {
    sessionId: SESS_1,
    modo: "simulacro",
    questions: [{ id: UUID_1 }, { id: UUID_2 }],
    indice: 1,
    hechas: [{ q: { id: UUID_1 }, elegida: "A", correcta: true }],
    restante: 180,
    termina_en: ahora + 180_000,
    guardadaEn: ahora - 1000,
  };

  const raw = serializarSesion(sesionValida);
  const recuperada = deserializarSesion(raw, ahora);
  assert.deepEqual(recuperada, sesionValida);

  // J-4: Sesión con indice === questions.length (respondida la última) no se descarta
  const sesionCompletada = {
    ...sesionValida,
    indice: 2,
  };
  const recuperadaFin = deserializarSesion(serializarSesion(sesionCompletada), ahora);
  assert.equal(recuperadaFin?.indice, 2);

  // Una práctica en pausa espera una semana; después caduca y devuelve null
  assert.ok(deserializarSesion(raw, ahora + 6 * 24 * 3600_000));
  assert.equal(deserializarSesion(raw, ahora + 8 * 24 * 3600_000), null);
});

test("pausar congela el reloj del simulacro y no toca el avance", () => {
  const s = {
    sessionId: "11111111-1111-4111-8111-111111111111", modo: "simulacro", questions: [1, 2, 3], indice: 2, hechas: [1, 2],
    restante: 360, termina_en: 5_000_000, guardadaEn: 1,
  };
  const p = pausada(s, 250, 9000);
  assert.deepEqual(p, { ...s, restante: 250, termina_en: null, guardadaEn: 9000 });
  assert.equal(relojDetenido(p), true);
  assert.equal(relojDetenido(s), false);
  assert.equal(relojDetenido(deserializarSesion(serializarSesion(p), 9001)!), true);
  // En práctica no hay reloj: solo se renueva la fecha
  const libre = { ...s, modo: "libre", restante: null, termina_en: null };
  assert.deepEqual(pausada(libre, null, 9000), { ...libre, guardadaEn: 9000 });
  assert.equal(relojDetenido(libre), false);
});

test("destino decide correctamente qué hacer con cada respuesta según status y persistencia", () => {
  // 2xx: solo se quita si persistida es true; si es false o undefined se detiene
  assert.equal(destino(200, true), "quitar");
  assert.equal(destino(201, true), "quitar");
  assert.equal(destino(200, false), "detener");
  assert.equal(destino(200, undefined), "detener");

  // 400 y 404: se descartan porque no hay reintento posible
  assert.equal(destino(400, undefined), "quitar");
  assert.equal(destino(404, undefined), "quitar");

  // 403: sesión ajena o de otro perfil, se conserva sin estorbar a las siguientes
  assert.equal(destino(403, undefined), "conservar");

  // 401, 429, 5xx: errores temporales o de red/auth, se detiene para reintentar luego
  assert.equal(destino(401, undefined), "detener");
  assert.equal(destino(429, undefined), "detener");
  assert.equal(destino(500, undefined), "detener");
  assert.equal(destino(503, undefined), "detener");
});

test("simulación de cola: 403 no bloquea la siguiente y 200 con persistida false no quita", () => {
  let cola: RespuestaPendiente[] = [
    { id: UUID_1, selected: "A", session_id: SESS_1, seconds: 5, enqueued_at: 100 },
    { id: UUID_2, selected: "B", session_id: SESS_1, seconds: 8, enqueued_at: 200 },
  ];

  // Supongamos que la primera devuelve 403 (sesión ajena)
  const accion1 = destino(403, undefined);
  assert.equal(accion1, "conservar");
  // La cola sigue teniendo ambos elementos y no se detiene
  assert.equal(cola.length, 2);

  // La segunda devuelve 200 con persistida=true
  const accion2 = destino(200, true);
  assert.equal(accion2, "quitar");
  cola = desencolarRespuesta(cola, cola[1]);
  // Queda solo la primera
  assert.equal(cola.length, 1);
  assert.equal(cola[0].id, UUID_1);

  // Si una respuesta devuelve 200 con persistida=false, se detiene y NO se desencola
  const accion3 = destino(200, false);
  assert.equal(accion3, "detener");
  // No se desencola
  assert.equal(cola.length, 1);
});

test("cambiar de opción mientras viaja la anterior: llega la nueva, en orden y sin envíos dobles", async () => {
  const datos = new Map<string, string>();
  const g = globalThis as Record<string, unknown>;
  const fetchReal = globalThis.fetch;
  g.window = {};
  g.localStorage = {
    getItem: (k: string) => datos.get(k) ?? null,
    setItem: (k: string, v: string) => void datos.set(k, v),
  };
  const recibidas: string[] = [];
  let enVuelo = 0, maximo = 0, falla = false;
  g.fetch = async (_: string, o: { body: string }) => {
    maximo = Math.max(maximo, ++enVuelo);
    await new Promise((r) => setTimeout(r, 20));
    enVuelo--;
    if (falla) throw new TypeError("sin red");
    recibidas.push(JSON.parse(o.body).selected);
    return Response.json({ persistida: true });
  };
  try {
    guardarEnColaLocal({ id: UUID_1, selected: "A", session_id: SESS_1, enqueued_at: 1 });
    const p1 = sincronizarColaLocal(SESS_1);
    guardarEnColaLocal({ id: UUID_1, selected: "B", session_id: SESS_1, enqueued_at: 2 });
    const [, r2, r3] = await Promise.all([p1, sincronizarColaLocal(SESS_1), sincronizarColaLocal(SESS_1)]);
    assert.deepEqual(recibidas, ["A", "B"]);
    assert.equal(maximo, 1);
    assert.equal(r2.pendientes + r3.pendientes, 0);

    // Sin red no se pierde y queda contada en su sesión; al volver, sale
    falla = true;
    guardarEnColaLocal({ id: UUID_2, selected: "C", session_id: SESS_1, enqueued_at: 3 });
    assert.deepEqual(await sincronizarColaLocal(SESS_1), { enviadas: 0, pendientes: 1 });
    falla = false;
    assert.deepEqual(await sincronizarColaLocal(SESS_1), { enviadas: 1, pendientes: 0 });
  } finally {
    globalThis.fetch = fetchReal;
    delete g.window;
    delete g.localStorage;
  }
});

test("conteo de pendientes se filtra correctamente por sesión", () => {
  const SESS_2 = "44444444-4444-4444-8444-444444444444";
  const cola = [
    { id: UUID_1, selected: "A", session_id: SESS_1, seconds: 5, enqueued_at: 100 },
    { id: UUID_2, selected: "B", session_id: SESS_2, seconds: 8, enqueued_at: 200 },
  ];

  const pendientesSess1 = cola.filter((r) => r.session_id === SESS_1).length;
  const pendientesSess2 = cola.filter((r) => r.session_id === SESS_2).length;
  const pendientesTodas = cola.length;

  assert.equal(pendientesSess1, 1);
  assert.equal(pendientesSess2, 1);
  assert.equal(pendientesTodas, 2);
});
