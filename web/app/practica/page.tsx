"use client";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Md } from "@/components/Md";
import { CuerpoPregunta, OpcionViva, type Q } from "@/components/Pregunta";
import { puedeResaltar } from "@/components/Resaltable";
import { Revisar, type PorRevisar } from "@/components/Revisar";
import { ZoomImg } from "@/components/ZoomImg";
import { MenuPregunta, YaHecha, type Marca } from "@/components/MenuPregunta";
import { Tutor } from "@/components/Tutor";
import { Desglose, ListaRespuestas, Marcador, type Fila } from "@/components/Resultado";
import { Aviso, Dibujo, Hueso, Icono, NOMBRE } from "@/components/Ui";
import { esOpcionCorrecta, formatearClave } from "@/lib/clave";
import {
  desencolarDeColaLocal,
  destino,
  enviarRespuesta,
  guardarEnColaLocal,
  guardarSesionLocal,
  limpiarSesionLocal,
  obtenerColaLocal,
  obtenerSesionLocal,
  pausada,
  sincronizarColaLocal,
  type SesionLocal,
} from "@/lib/colaOffline";
import { enReloj } from "@/lib/fechas";
import { guardarMarcas, leerMarcas } from "@/lib/marcas";
import {
  cambiar as cambiarLocal,
  cerrar as cerrarLocal,
  crearSesion,
  descartarSesionActiva,
  estadoMotorLocal,
  hayTransicionViejaPendiente,
  pausar as pausarLocal,
  preguntasDe,
  reanudarSimulacro,
  responder as responderLocal,
  sesionReanudable,
} from "@/lib/motor";
import { leerEstadoPaqueteLocal, sincronizarPaqueteSiConviene } from "@/lib/paquete";
import { refrescarEstadoSincronia, sincronizarSalida, vaciarTransicionVieja } from "@/lib/sincronia";
import { descartarPrecargas, refrescar, rutaPreguntas, tomarPrecarga } from "@/lib/datos";

type Resultado = { correct: boolean | null; clave: string; explanation_md: string | null; persistida?: boolean };
type Hecha = { q: Q; elegida: string; correcta: boolean | null };
type Detalle = { question_id: string; selected: string | null; correcta: string | null; acerto: boolean | null };
type Cierre = { score: number; total: number; sin_responder?: number; detalle: Detalle[] };

function sesionParaReanudar(reanudar: boolean): SesionLocal | null {
  if (!reanudar || typeof window === "undefined") return null;
  return obtenerSesionLocal();
}

function Practica() {
  const sp = useSearchParams();
  const router = useRouter();
  const reanudar = sp.get("reanudar") === "1";
  const [inicial] = useState(() => sesionParaReanudar(reanudar));

  const [qs, setQs] = useState<Q[] | null>(() => (inicial?.questions as Q[]) ?? null);
  const [i, setI] = useState(() => inicial?.indice ?? 0);
  const [elegida, setElegida] = useState<string | null>(null);
  const [res, setRes] = useState<Resultado | null>(null);
  const [hechas, setHechas] = useState<Hecha[]>(() => (inicial?.hechas as Hecha[]) ?? []);
  const [verOriginal, setVerOriginal] = useState(false);
  const [error, setError] = useState("");
  const [sesion, setSesion] = useState<string | null>(() => inicial?.sessionId ?? null);
  const [sesionError, setSesionError] = useState(false);
  const [faltanRespuestas, setFaltanRespuestas] = useState<number | null>(null);
  const [cierreError, setCierreError] = useState(false);
  const [restante, setRestante] = useState<number | null>(() => {
    if (!inicial) return null;
    if (inicial.modo === "simulacro") {
      if (inicial.termina_en) {
        return Math.max(0, Math.round((inicial.termina_en - Date.now()) / 1000));
      }
      return inicial.restante;
    }
    return null;
  });
  const [cierre, setCierre] = useState<Cierre | null>(null);
  const [informe, setInforme] = useState<string | null>(null);
  const [cambiadas, setCambiadas] = useState(0);
  const [tachones, setTachones] = useState<Record<string, string[]>>({});
  const [pista, setPistaVista] = useState(() => typeof window !== "undefined" && !localStorage.getItem(CLAVE_PISTA));
  const [revisando, setRevisando] = useState<PorRevisar | null>(null);
  const [offlineAviso, setOfflineAviso] = useState<string | null>(null);
  const [modo, setModo] = useState<string>(() => inicial?.modo ?? sp.get("modo") ?? "libre");
  const simulacro = modo === "simulacro";
  const [terminaEn, setTerminaEn] = useState<number | null>(() => {
    if (!inicial || inicial.modo !== "simulacro") return null;
    if (inicial.termina_en) return inicial.termina_en;
    if (inicial.restante !== null) return Date.now() + inicial.restante * 1000;
    return null;
  });
  const desde = useRef(0);
  const enviando = useRef(false);
  const cambiando = useRef(false);
  const cerrada = useRef(false);
  const cargada = useRef(false);
  const usaMotorLocal = useRef(false);
  const hojaRef = useRef<HTMLElement>(null);
  const salirRef = useRef<HTMLDialogElement>(null);
  const guardia = useRef(false); // hay una entrada de historial de más, para que «atrás» pregunte
  const saliendo = useRef(false);
  const finRef = useRef<HTMLElement>(null);

  // H-4: Abrir sesión obligatoria con reintento único si falla
  const abrirSesion = useCallback(
    async (questions: Q[]) => {
      setSesionError(false);
      const reqBody = JSON.stringify({
        question_ids: questions.map((q) => q.id),
        filters: { prueba: sp.get("prueba") ?? null, eje: sp.get("eje") ?? null, modo },
        mode: modo === "simulacro" ? "simulacro" : "practica",
      });
      let r = await fetch("/api/sesiones", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: reqBody,
      }).catch(() => null);

      if (!r?.ok) {
        // Un reintento antes de rendirse
        await new Promise((res) => setTimeout(res, 500));
        r = await fetch("/api/sesiones", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: reqBody,
        }).catch(() => null);
      }

      if (!r?.ok) {
        setSesionError(true);
        return null;
      }

      const d2 = await r.json();
      const sid = d2.session_id as string;
      const tLimit = (d2.time_limit_s as number) ?? null;
      const tFin = tLimit ? Date.now() + tLimit * 1000 : null;
      setSesion(sid);
      // Si se recarga la página, se retoma esta sesión en vez de empezar otra
      const u = new URL(location.href);
      u.searchParams.set("reanudar", "1");
      u.searchParams.set("modo", modo);
      window.history.replaceState(null, "", u);
      if (tLimit) {
        setRestante(tLimit);
        setTerminaEn(tFin);
      }
      guardarSesionLocal({
        sessionId: sid,
        modo,
        questions,
        indice: 0,
        hechas: [],
        restante: tLimit,
        termina_en: tFin,
        guardadaEn: Date.now(),
      });
      return sid;
    },
    [sp, modo],
  );

  // H-5: Cierre seguro e idempotente
  const intentarCierre = useCallback(async () => {
    if (!qs || !sesion || cerrada.current) return;
    cerrada.current = true;
    setCierreError(false);

    if (usaMotorLocal.current) {
      const c = await cerrarLocal(sesion).catch(() => null);
      if (c) {
        setCierre({ score: c.score, total: c.total, sin_responder: c.sin_responder, detalle: c.detalle });
        if (simulacro) {
          setInforme("No se pudo generar el informe, pero tus resultados quedaron guardados.");
        }
        refrescarEstadoSincronia().catch(() => {});
        sincronizarSalida().catch(() => {});
      } else {
        cerrada.current = false;
        setCierreError(true);
      }
      return;
    }

    // Antes de cerrar, sincronizar y verificar que no queden respuestas de esta sesión
    const { pendientes } = await sincronizarColaLocal(sesion);
    if (pendientes > 0) {
      cerrada.current = false;
      setFaltanRespuestas(pendientes);
      return;
    }
    setFaltanRespuestas(0);

    const r = await fetch("/api/sesiones", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sesion }),
    }).catch(() => null);

    if (r?.ok) {
      setCierre(await r.json());
      limpiarSesionLocal(); // Solo tras un PATCH correcto
      refrescar("/api/progreso");
      if (!simulacro) return;
      const inf = await fetch("/api/informe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sesion }),
      }).catch(() => null);
      setInforme(inf?.ok ? (await inf.json()).texto : "No se pudo generar el informe, pero tus resultados quedaron guardados.");
    } else {
      cerrada.current = false;
      setCierreError(true);
    }
  }, [qs, sesion, simulacro]);

  const seAcabo = simulacro && restante !== null && restante <= 0;
  const terminado = !!qs && qs.length > 0 && (i >= qs.length || seAcabo);

  // Al volver la conexión: enviar lo pendiente y, si ya había terminado, cerrar
  useEffect(() => {
    async function reconexion() {
      if (usaMotorLocal.current) {
        await sincronizarSalida().catch(() => {});
        return;
      }
      const { pendientes } = await sincronizarColaLocal(sesion);
      if (pendientes > 0) return setFaltanRespuestas(pendientes);
      setFaltanRespuestas(null);
      setOfflineAviso(null);
      if (terminado) intentarCierre();
    }
    window.addEventListener("online", reconexion);
    return () => window.removeEventListener("online", reconexion);
  }, [sesion, terminado, intentarCierre]);

  useEffect(() => {
    if (cargada.current) return; // al abrir la sesión cambia la dirección, no las preguntas
    cargada.current = true;

    const iniciarDesdeServidor = () => {
      const pendientes = sp.get("modo") === "pendientes";
      const ruta = pendientes ? `/api/repaso-pendiente?n=${sp.get("n") ?? 10}`
        : rutaPreguntas({ prueba: sp.get("prueba"), eje: sp.get("eje"), n: sp.get("n") });
      // Un lote adelantado solo vale si no queda nada por enviar: no sabría lo respondido sin red
      const adelantado = pendientes || obtenerColaLocal().length ? null : tomarPrecarga<{ questions: Q[] }>(ruta);
      const traer = () => fetch(ruta).then((r) => (r.ok ? r.json() : Promise.reject(r.status)));
      // Primero se envía lo pendiente: si no, lo respondido sin red no contaría como ya visto.
      sincronizarColaLocal()
        .catch(() => ({ enviadas: 0, pendientes: 0 }))
        .then(() => adelantado?.catch(traer) ?? traer())
        .then(async (d: { questions: Q[] }) => {
          setQs(d.questions);
          desde.current = Date.now();
          if (!d.questions.length) return;
          await abrirSesion(d.questions);
        })
        .catch(() => setError("No se pudieron cargar las preguntas."));
    };

    if (reanudar) {
      (async () => {
        const est = await estadoMotorLocal();
        if (est.motor === "local" && est.listo) {
          const re = await sesionReanudable(sp.get("sesion"));
          if (re) {
            usaMotorLocal.current = true;
            setModo(re.sesion.modo);
            setQs(re.questions as Q[]);
            setI(re.sesion.indice);
            setHechas(re.hechas as Hecha[]);
            setSesion(re.sesion.id);
            if (re.sesion.modo === "simulacro") {
              if (re.sesion.termina_en) {
                setRestante(Math.max(0, Math.round((re.sesion.termina_en - Date.now()) / 1000)));
                setTerminaEn(re.sesion.termina_en);
              } else if (re.sesion.restante !== null) {
                const tFin = Date.now() + re.sesion.restante * 1000;
                setRestante(re.sesion.restante);
                setTerminaEn(tFin);
                await reanudarSimulacro(re.sesion.id, tFin).catch(() => {});
              }
            }
            desde.current = Date.now();
            return;
          }
        }
        if (!inicial?.questions.length) return router.replace("/"); // ya terminó o caducó: no hay qué retomar
        desde.current = Date.now();
        sincronizarColaLocal();
        // Seguir un simulacro en pausa pone otra vez a andar el reloj
        if (terminaEn && !inicial.termina_en) guardarSesionLocal({ ...inicial, termina_en: terminaEn, guardadaEn: Date.now() });
      })();
      return;
    }

    const modoParam = sp.get("modo") ?? "libre";
    (async () => {
      const enLinea = typeof navigator === "undefined" || navigator.onLine !== false;
      let est = await estadoMotorLocal();
      if (est.motor === null && enLinea) {
        await sincronizarPaqueteSiConviene().catch(() => {});
        est = await estadoMotorLocal();
      }
      if (est.motor === "local" && est.listo && enLinea) {
        const tr = await vaciarTransicionVieja({ cerrarAbierta: true }).catch(() => ({ lista: false, sincronizoAlgo: false }));
        if (leerEstadoPaqueteLocal().fase !== "descargando") {
          await sincronizarPaqueteSiConviene(undefined, tr.sincronizoAlgo ? { forzar: true } : {}).catch(() => {});
        }
        est = await estadoMotorLocal();
      } else if (enLinea) {
        vaciarTransicionVieja({ cerrarAbierta: true }).catch(() => {});
      }
      if (est.motor === "local" && est.listo && !hayTransicionViejaPendiente()) {
        usaMotorLocal.current = true;
        try {
          const modoLocal =
            modoParam === "simulacro" || modoParam === "pendientes" || modoParam === "fallos"
              ? modoParam
              : "libre";
          const ses = await crearSesion({
            modo: modoLocal,
            prueba: sp.get("prueba") ?? null,
            eje: sp.get("eje") ?? null,
            n: sp.get("n") ? Number(sp.get("n")) : undefined,
          });
          const questions = (await preguntasDe(ses.id)) as Q[];
          setModo(ses.modo);
          setQs(questions);
          setSesion(ses.id);
          if (ses.modo === "simulacro") {
            setRestante(ses.restante);
            setTerminaEn(ses.termina_en);
          }
          desde.current = Date.now();
          const u = new URL(location.href);
          u.searchParams.set("reanudar", "1");
          u.searchParams.set("modo", ses.modo);
          u.searchParams.set("sesion", ses.id);
          window.history.replaceState(null, "", u);
        } catch (e) {
          if (e instanceof Error && /no hay preguntas/i.test(e.message)) {
            setQs([]);
          } else {
            setError("No se pudieron cargar las preguntas.");
          }
        }
        return;
      }
      iniciarDesdeServidor();
    })();
  }, [sp, reanudar, inicial, abrirSesion, router, terminaEn]);

  const responder = useCallback(
    async (q: Q, key: string) => {
      // En práctica la primera opción es la definitiva, aunque el servidor aún no conteste
      if (res || cambiando.current || (enviando.current && (!simulacro || usaMotorLocal.current))) return;
      if (!sesion) {
        setSesionError(true);
        return;
      }
      const segs = Math.round((Date.now() - desde.current) / 1000);
      if (usaMotorLocal.current) {
        enviando.current = true;
        try {
          const v = await responderLocal(sesion, q.id, key, segs);
          descartarPrecargas();
          refrescarEstadoSincronia().catch(() => {});
          setElegida(key);
          const correcta = v.estado === "corregida" ? v.correcta : null;
          if (!simulacro) {
            setRes(
              v.estado === "corregida"
                ? { correct: v.correcta, clave: v.clave, explanation_md: v.explicacion }
                : { correct: null, clave: "—", explanation_md: null },
            );
          }
          setHechas((prev) => [...prev.filter((h) => h.q.id !== q.id), { q, elegida: key, correcta }]);
        } catch {
          setElegida(null);
          setOfflineAviso("No se pudo guardar la respuesta en el teléfono.");
        } finally {
          enviando.current = false;
        }
        return;
      }
      setElegida(key);
      const item = {
        id: q.id,
        selected: key,
        session_id: sesion,
        seconds: segs,
        enqueued_at: Date.now(),
      };
      // 1. Guardar de inmediato en la cola local para no perder la respuesta jamás
      guardarEnColaLocal(item);
      descartarPrecargas();
      const anotar = (correcta: boolean | null) => {
        const nuevas = [...hechas.filter((h) => h.q.id !== q.id), { q, elegida: key, correcta }];
        setHechas(nuevas);
        if (qs) {
          guardarSesionLocal({
            sessionId: sesion,
            modo,
            questions: qs,
            indice: i + 1,
            hechas: nuevas,
            restante,
            termina_en: terminaEn,
            guardadaEn: Date.now(),
          });
        }
      };
      const avisarSinRed = () =>
        setOfflineAviso("Respuesta guardada en tu teléfono. Se enviará en cuanto vuelva la conexión.");

      // 2. Simulacro: no se revela nada y puede cambiar de opción, así que todo viaja en orden por la cola
      if (simulacro) {
        anotar(null);
        const { pendientes } = await sincronizarColaLocal(sesion);
        if (pendientes > 0) avisarSinRed();
        else setOfflineAviso(null);
        return;
      }

      // 3. Práctica: se envía directo porque hace falta la corrección
      enviando.current = true;
      try {
        const { status, data } = await enviarRespuesta(item);
        const d = data as Resultado;
        if (destino(status, d.persistida) === "quitar") {
          desencolarDeColaLocal(item);
          sincronizarColaLocal(sesion);
        }
        if (status === 200) {
          setRes(d);
          anotar(d.correct);
          return;
        }
      } catch {
        // Sin conexión o fallo de red: la respuesta queda a salvo en la cola local
      } finally {
        enviando.current = false;
      }
      // H-7: sin red, sin veredicto
      avisarSinRed();
      setRes({ correct: null, clave: "—", explanation_md: null });
      anotar(null);
    },
    [res, sesion, simulacro, hechas, i, qs, restante, modo, terminaEn],
  );

  function siguiente() {
    const prox = i + 1;
    setI(prox);
    setElegida(null);
    setRes(null);
    setVerOriginal(false);
    desde.current = Date.now();
    if (qs && !usaMotorLocal.current) {
      guardarSesionLocal({
        sessionId: sesion,
        modo,
        questions: qs,
        indice: prox,
        hechas,
        restante,
        termina_en: terminaEn,
        guardadaEn: Date.now(),
      });
    }
  }

  // Cada pregunta empieza arriba, y el foco va con ella (el botón «Siguiente» desaparece)
  useEffect(() => {
    if (i === 0 && cambiadas === 0) return;
    window.scrollTo({ top: 0, behavior: "instant" });
    hojaRef.current?.focus({ preventScroll: true });
  }, [i, cambiadas]);

  function setPista(v: boolean) {
    setPistaVista(v);
    try {
      localStorage.setItem(CLAVE_PISTA, "1");
    } catch {}
  }

  function tachar(id: string, key: string) {
    const antes = tachones[id] ?? leerMarcas(`q:${id}`).tachadas;
    const ahora = antes.includes(key) ? antes.filter((k) => k !== key) : [...antes, key];
    setTachones({ ...tachones, [id]: ahora });
    guardarMarcas(`q:${id}`, { tachadas: ahora });
    setPista(false);
  }

  /** Pone otra pregunta en lugar de esta, o la saca si no hay otra. Solo sin responder y con red (o motor local). */
  async function cambiar(marca?: Marca): Promise<boolean> {
    if (!qs || !sesion || res || elegida || simulacro || cambiando.current) return false;
    cambiando.current = true;
    const { id } = qs[i];
    if (usaMotorLocal.current) {
      const question = (await cambiarLocal(sesion, id, marca).catch(() => undefined)) as Q | null | undefined;
      cambiando.current = false;
      if (question === undefined) return false;
      const nuevas = qs.flatMap((x) => (x.id !== id ? [x] : question ? [question] : []));
      descartarPrecargas();
      if (!nuevas.length) {
        await descartarSesionActiva().catch(() => {});
        router.replace("/");
        return true;
      }
      setQs(nuevas);
      setVerOriginal(false);
      setCambiadas((n) => n + 1);
      desde.current = Date.now();
      return true;
    }
    const r = await fetch("/api/cambiar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sesion, question_id: id, marca }),
    }).catch(() => null);
    cambiando.current = false;
    if (!r?.ok) return false;
    const { question } = (await r.json()) as { question: Q | null };
    const nuevas = qs.flatMap((x) => (x.id !== id ? [x] : question ? [question] : []));
    descartarPrecargas();
    refrescar("/api/progreso");
    if (!nuevas.length) {
      limpiarSesionLocal();
      router.replace("/");
      return true;
    }
    setQs(nuevas);
    setVerOriginal(false);
    setCambiadas((n) => n + 1);
    desde.current = Date.now();
    guardarSesionLocal({
      sessionId: sesion, modo, questions: nuevas, indice: i, hechas, restante, termina_en: terminaEn, guardadaEn: Date.now(),
    });
    return true;
  }

  // Las figuras de esta y de las dos que siguen se bajan por adelantado
  useEffect(() => {
    for (const x of qs?.slice(i, i + 3) ?? []) {
      for (const u of [...x.group_figure_urls, ...x.figure_urls, ...x.options.map((o) => o.image)]) {
        if (u) new Image().src = u;
      }
    }
  }, [qs, i]);

  // Al corregir, que se vea lo que hay después de las opciones sin que lo tape la barra
  useEffect(() => {
    if (!res) return;
    const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
    finRef.current?.scrollIntoView({ block: "nearest", behavior: quieto ? "instant" : "smooth" });
  }, [res]);

  // El botón «atrás» del celular también pregunta. La entrada de más se pone tras un toque: sin él, el
  // navegador la saltaría.
  useEffect(() => {
    function poner(e: MouseEvent) {
      if (guardia.current || saliendo.current || terminado || (e.target as Element | null)?.closest?.("a")) return;
      window.history.pushState(null, "", location.href);
      guardia.current = true;
    }
    function atras() {
      if (!guardia.current) return;
      guardia.current = false;
      if (saliendo.current || terminado) setTimeout(() => router.replace("/"), 0);
      else salirRef.current?.showModal();
    }
    window.addEventListener("click", poner);
    window.addEventListener("popstate", atras);
    return () => {
      window.removeEventListener("click", poner);
      window.removeEventListener("popstate", atras);
    };
  }, [router, terminado]);

  async function pausar() {
    if (usaMotorLocal.current) {
      if (sesion) await pausarLocal(sesion, restante).catch(() => {});
    } else {
      const s = obtenerSesionLocal();
      if (s && s.sessionId === sesion) guardarSesionLocal(pausada(s, restante));
    }
    saliendo.current = true;
    salirRef.current?.close();
    if (guardia.current) window.history.back(); // quita la entrada de más y `atras` lleva a Inicio
    else router.replace("/");
  }

  // Cuenta atrás del simulacro por timestamp de fin (docs/09 §J-5)
  useEffect(() => {
    if (!simulacro || !terminaEn || !qs || i >= qs.length) return;
    function actualizar() {
      if (!terminaEn) return;
      const rest = Math.max(0, Math.round((terminaEn - Date.now()) / 1000));
      setRestante(rest);
    }
    actualizar();
    const t = setInterval(actualizar, 500);
    const onVisibility = () => {
      if (document.visibilityState === "visible") actualizar();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [simulacro, terminaEn, qs, i]);

  // Al terminar o acabarse el tiempo se intenta el cierre seguro e idempotente
  useEffect(() => {
    if (!terminado || !sesion) return;
    const t = setTimeout(() => {
      intentarCierre();
    }, 0);
    return () => clearTimeout(t);
  }, [terminado, sesion, intentarCierre]);

  // Lo que respondió sin red se corrige con lo que dice el servidor al cerrar (H-7)
  const detalle = new Map(cierre?.detalle.map((d) => [d.question_id, d]));
  const corregidas = hechas.map((h) => ({ ...h, correcta: h.correcta ?? detalle.get(h.q.id)?.acerto ?? null }));

  const repasarFallos = useCallback(async (fallos: Q[]) => {
    setHechas([]);
    setI(0);
    setElegida(null);
    setRes(null);
    setVerOriginal(false);
    desde.current = Date.now();
    cerrada.current = false;
    setCierre(null);
    setFaltanRespuestas(null);
    setCierreError(false);

    if (usaMotorLocal.current && sesion) {
      setQs(null);
      setSesion(null);
      try {
        const nuevaSes = await crearSesion({
          modo: "fallos",
          preguntasFallos: fallos.map((q) => q.id),
          sesionOrigenId: sesion,
        });
        const questions = (await preguntasDe(nuevaSes.id)) as Q[];
        setModo("fallos");
        setQs(questions);
        setSesion(nuevaSes.id);
        desde.current = Date.now();
        const u = new URL(location.href);
        u.searchParams.set("reanudar", "1");
        u.searchParams.set("modo", "fallos");
        u.searchParams.set("sesion", nuevaSes.id);
        window.history.replaceState(null, "", u);
      } catch (e) {
        if (e instanceof Error && /no hay preguntas/i.test(e.message)) {
          setQs([]);
        } else {
          setError("No se pudieron cargar las preguntas.");
        }
      }
      return;
    }

    setQs(fallos);
    setSesion(null);
    await abrirSesion(fallos);
  }, [abrirSesion, sesion]);

  if (error) {
    return (
      <Aviso titulo="No cargó">
        <p role="alert" className="text-tinta-2">{error}</p>
        <button onClick={() => location.reload()} className="btn btn-uva w-full max-w-xs">Intentar de nuevo</button>
        <Link href="/" className="min-h-11 px-4 flex items-center font-semibold text-enlace underline">Volver al inicio</Link>
      </Aviso>
    );
  }
  if (sesionError) {
    return (
      <Aviso titulo="No se pudo abrir la sesión">
        <p role="alert" className="text-tinta-2">
          Sin sesión no quedarían guardadas tus respuestas. Revisa la conexión e inténtalo otra vez.
        </p>
        <button
          onClick={() => {
            setSesionError(false);
            if (qs) abrirSesion(qs);
          }}
          className="btn btn-uva w-full max-w-xs"
        >
          Reintentar
        </button>
        <Link href="/" className="min-h-11 px-4 flex items-center font-semibold text-enlace underline">Volver al inicio</Link>
      </Aviso>
    );
  }
  if (!qs) return <Cargando />;

  const cierreDetenido = !!faltanRespuestas || cierreError;
  const avisoCierre = (
    <>
      {!!faltanRespuestas && (
        <div role="alert" className="rounded-medio bg-aviso-fondo text-aviso p-4 text-center flex flex-col gap-3">
          <p className="font-semibold">
            {faltanRespuestas === 1 ? "Falta 1 respuesta" : `Faltan ${faltanRespuestas} respuestas`} por enviar
          </p>
          <button onClick={intentarCierre} className="btn btn-s btn-papel">Reintentar envío</button>
        </div>
      )}
      {cierreError && (
        <div role="alert" className="rounded-medio bg-mal-fondo text-mal p-4 text-center flex flex-col gap-3">
          <p className="font-semibold">No se pudo cerrar la sesión</p>
          <button onClick={intentarCierre} className="btn btn-s btn-papel">Reintentar cierre</button>
        </div>
      )}
    </>
  );
  if (qs.length === 0)
    return (
      <Aviso titulo="No hay preguntas aquí">
        <p className="text-tinta-2">Con ese filtro no queda ninguna por ahora. Prueba con otra prueba o tema.</p>
        <Link href="/" className="btn btn-uva w-full max-w-xs">Elegir otra</Link>
      </Aviso>
    );

  // ---- Resultado del simulacro: nota, qué falló y el informe de qué mejorar ----
  if ((i >= qs.length || seAcabo) && simulacro) {
    const porId = new Map(qs.map((q) => [q.id, q]));
    const det = cierre?.detalle ?? [];
    const sinResp = cierre?.sin_responder ?? 0;
    if (!cierre) {
      return (
        <Aviso titulo="Simulacro terminado">
          {cierreDetenido ? <div className="w-full flex flex-col gap-3">{avisoCierre}</div> : <p role="status" className="text-tinta-2">Calculando tu resultado…</p>}
        </Aviso>
      );
    }
    return (
      <main className="max-w-md w-full mx-auto p-5 pb-10 flex flex-col gap-6">
        <Marcador titulo="Simulacro terminado" aciertos={cierre.score} total={cierre.total}
          nota={sinResp > 0 ? `${sinResp} sin responder` : undefined} />

        <section className="papel p-5">
          <h2 className="text-xl font-bold mb-3"><span className="marca">Qué mejorar</span></h2>
          {informe ? <Md className="entra">{informe}</Md> : (
            <div role="status">
              <p className="text-tinta-2 mb-3">Preparando tu informe…</p>
              <Hueso className="h-4 w-full mb-2" /><Hueso className="h-4 w-5/6 mb-2" /><Hueso className="h-4 w-2/3" />
            </div>
          )}
        </section>

        <Desglose items={det.flatMap((d) => {
          const q = porId.get(d.question_id);
          return q && d.acerto !== null ? [{ prueba: q.prueba, eje: q.taxonomy_ids?.[0], ok: d.acerto }] : [];
        })} />

        <ListaRespuestas filas={det.map((d, k): Fila => {
          const q = porId.get(d.question_id);
          return {
            id: d.question_id, n: k + 1, prueba: q?.prueba ?? "", ref: q?.source_ref ?? "",
            estado: d.acerto === true ? "bien" : d.acerto === false && d.selected ? "mal" : "nada",
            detalle: d.acerto === true ? undefined
              : d.acerto === null ? "Sin corregir"
              : `${d.selected ? `Marcaste ${d.selected}` : "Sin responder"}${d.correcta ? `, era ${formatearClave(d.correcta)}` : ""}`,
            abrir: q && d.correcta ? () => setRevisando({ q, n: k + 1, elegida: d.selected, clave: d.correcta! }) : undefined,
          };
        })} />
        <Revisar item={revisando} alCerrar={() => setRevisando(null)} />

        <Link href="/" className="btn btn-uva">Volver al inicio</Link>
      </main>
    );
  }

  // ---- Resultado de la práctica ----
  if (i >= qs.length) {
    const aciertos = corregidas.filter((h) => h.correcta === true).length;
    const sinCorregir = corregidas.filter((h) => h.correcta === null).length;
    const fallos = corregidas.filter((h) => h.correcta === false);
    const total = aciertos + fallos.length;
    return (
      <main className="max-w-md w-full mx-auto p-5 pb-10 flex flex-col gap-6">
        <Marcador titulo={total > 0 && aciertos === total && !sinCorregir ? "¡Todas bien!" : "¡Terminaste!"} aciertos={aciertos} total={total}
          nota={sinCorregir > 0 ? `${sinCorregir} sin corregir` : undefined} />

        {avisoCierre}

        <div className="flex flex-col gap-3">
          {cierre && fallos.length > 0 && (
            <button onClick={() => repasarFallos(fallos.map((h) => h.q))} className="btn btn-uva sube">
              <Icono n="repetir" /> {fallos.length === 1 ? "Repasar la que fallé" : `Repasar las ${fallos.length} que fallé`}
            </button>
          )}
          <Link href="/" className={`btn ${cierre && fallos.length > 0 ? "btn-papel" : "btn-uva"}`}>Volver al inicio</Link>
        </div>

        <Desglose items={corregidas.flatMap((h) =>
          h.correcta === null ? [] : [{ prueba: h.q.prueba, eje: h.q.taxonomy_ids?.[0], ok: h.correcta }])} />

        <ListaRespuestas filas={corregidas.map((h, k): Fila => {
          const clave = detalle.get(h.q.id)?.correcta; // llega al cerrar la sesión
          return {
            id: h.q.id, n: k + 1, prueba: h.q.prueba, ref: h.q.source_ref,
            estado: h.correcta === true ? "bien" : h.correcta === false ? "mal" : "nada",
            detalle: h.correcta === null ? "Sin corregir" : h.correcta ? undefined
              : `Marcaste ${h.elegida}${clave ? `, era ${formatearClave(clave)}` : ""}`,
            abrir: clave ? () => setRevisando({ q: h.q, n: k + 1, elegida: h.elegida, clave }) : undefined,
          };
        })} />
        <Revisar item={revisando} alCerrar={() => setRevisando(null)} />
      </main>
    );
  }

  // ---- Pregunta ----
  const q = qs[i];
  const tachadas = tachones[q.id] ?? leerMarcas(`q:${q.id}`).tachadas;
  const porPregunta = new Map(hechas.map((h) => [h.q.id, h.correcta]));
  const reloj = restante !== null ? enReloj(restante) : null;
  const veredicto = !res ? null : res.correct === null ? "espera" : res.correct ? "bien" : "mal";
  return (
    <>
      <header className="sticky top-0 z-20 bg-lienzo/95 backdrop-blur-sm">
        <div className="max-w-2xl mx-auto px-3 py-2 flex items-center gap-2">
          <button type="button" aria-label="Pausar o salir" aria-haspopup="dialog" onClick={() => salirRef.current?.showModal()}
            className="toca size-11 shrink-0 rounded-full grid place-items-center text-tinta-2">
            <Icono n="cerrar" className="size-6" />
          </button>
          <div role="progressbar" aria-label="Avance" aria-valuemin={0} aria-valuemax={qs.length} aria-valuenow={i}
            aria-valuetext={`Pregunta ${i + 1} de ${qs.length}`} className="flex-1 flex gap-[3px] h-3">
            {qs.map((x, k) => {
              const r = porPregunta.get(x.id);
              return (
                <span key={x.id} className={`flex-1 min-w-0 rounded-full transition-colors duration-300 ${
                  r === true ? "bg-bien" : r === false ? "bg-mal" : porPregunta.has(x.id) ? "bg-uva"
                  : k === i ? "bg-uva opacity-45" : "bg-linea"
                }`} />
              );
            })}
          </div>
          {simulacro && reloj ? (
            <span className={`min-w-18 flex items-center justify-end gap-1 font-titulo font-bold tabular-nums ${restante! < 60 ? "text-mal" : ""}`}>
              <Icono n="reloj" className="size-4" /> {reloj}
            </span>
          ) : (
            <span className="min-w-11 pr-1 text-right font-titulo font-bold tabular-nums">{i + 1}/{qs.length}</span>
          )}
        </div>
        {offlineAviso && (
          <p role="status" className="text-sm text-aviso bg-aviso-fondo px-4 py-2 text-center">{offlineAviso}</p>
        )}
      </header>

      <dialog ref={salirRef} className="hoja" aria-labelledby="salir-titulo" onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <div className="overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col gap-4">
          <h2 id="salir-titulo" className="text-2xl font-bold">¿Pausamos {simulacro ? "el simulacro" : "la práctica"}?</h2>
          <p>
            Llevas {hechas.length} de {qs.length}. Tus respuestas quedan guardadas y puedes seguir desde Inicio durante una semana.
          </p>
          {simulacro && reloj && <p className="rounded-medio bg-papel-2 p-4 text-sm">El reloj se detiene en {reloj}. Si cierras la app sin pausar, sigue corriendo.</p>}
          <button type="button" onClick={pausar} className="btn btn-uva w-full"><Icono n="pausa" /> Pausar y seguir después</button>
          <button type="button" onClick={() => salirRef.current?.close()} className="btn btn-papel w-full">Seguir ahora</button>
        </div>
      </dialog>

      <main key={q.id} ref={hojaRef} tabIndex={-1} data-prueba={q.prueba}
        className={`max-w-2xl w-full mx-auto px-4 pt-1 flex flex-col gap-4 ${i > 0 || cambiadas > 0 ? "entra" : ""} ${veredicto ? "pb-52" : "pb-32"}`}>
        <section className="papel overflow-hidden">
          <div className="bg-cf text-ct px-4 py-2 flex items-center gap-2.5">
            <Dibujo prueba={q.prueba} className="size-8" />
            <span className="flex-1 min-w-0 font-titulo font-bold truncate">{NOMBRE[q.prueba] ?? q.prueba}</span>
            {simulacro && <span className="text-sm tabular-nums">{i + 1} de {qs.length}</span>}
            <MenuPregunta key={q.id} id={q.id} prueba={q.prueba} ayuda={!simulacro} alCambiar={res || elegida ? undefined : cambiar} />
          </div>
          {q.hecha_el && !simulacro && modo !== "pendientes" && !res && !elegida && (
            <YaHecha key={q.id} fecha={q.hecha_el} alCambiar={() => cambiar()} />
          )}
          <CuerpoPregunta q={q} alResaltar={() => setPista(false)} />
        </section>

        <ul className="flex flex-col gap-2.5" role="radiogroup" aria-label="Opciones de respuesta">
          {q.options.map((o) => {
            const esClave = res?.correct !== null && esOpcionCorrecta(res?.clave, o.key);
            const mia = elegida === o.key;
            const estado = !res ? undefined : esClave ? "bien" : mia ? (res.correct === null ? "espera" : "mal") : "apagada";
            return (
              <OpcionViva key={o.key} o={o} elegida={mia} estado={estado} bloqueada={!!res} enviando={mia && !res && !simulacro}
                tachada={tachadas.includes(o.key)} alElegir={() => responder(q, o.key)} alTachar={() => tachar(q.id, o.key)} />
            );
          })}
        </ul>

        {pista && !res && !elegida && <Pista alCerrar={() => setPista(false)} />}

        {res && (
          <section ref={finRef} className="sube flex flex-col gap-3 scroll-mb-44">
            {res.explanation_md && <div className="papel p-4"><Md>{res.explanation_md}</Md></div>}
            {res.correct !== null && <Tutor key={q.id} questionId={q.id} selected={elegida} attribution={q.attribution} />}
            {q.original_url && (
              <>
                <button onClick={() => setVerOriginal((v) => !v)} aria-expanded={verOriginal}
                  className="min-h-12 px-1 flex items-center gap-2 font-semibold text-enlace text-left">
                  <Icono n="hoja" /> {verOriginal ? "Ocultar original" : "Ver original del cuadernillo"}
                </button>
                {verOriginal && <ZoomImg src={q.original_url} alt={`Original del cuadernillo, página ${q.page}`} />}
              </>
            )}
          </section>
        )}

      </main>

      {(res || (simulacro && elegida)) && (
        <footer className="sube fixed bottom-0 inset-x-0 z-20">
          <div style={{ boxShadow: "var(--sombra-alta)" }} className={`rounded-t-grande ${veredicto === "bien" ? "bg-bien-fondo text-bien" : veredicto === "mal" ? "bg-mal-fondo text-mal" : veredicto === "espera" ? "bg-aviso-fondo text-aviso" : "bg-papel"}`}>
            <div className="max-w-2xl mx-auto px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col gap-3">
              <div aria-live="polite" className={veredicto ? "flex items-center gap-3" : "sr-only"}>
                {veredicto && (
                  <span className="size-10 rounded-full bg-papel grid place-items-center shrink-0">
                    <Icono n={veredicto === "bien" ? "bien" : veredicto === "mal" ? "cerrar" : "reloj"} className="size-6" />
                  </span>
                )}
                <p className="font-titulo font-bold text-lg leading-tight">
                  {veredicto === "bien" ? "¡Correcto!"
                    : veredicto === "mal" ? `Incorrecto. La respuesta es ${formatearClave(res?.clave)}.`
                    : veredicto === "espera" ? "Guardada. Sabrás si acertaste al terminar, cuando vuelva la conexión."
                    : "Respuesta guardada"}
                </p>
              </div>
              <button onClick={siguiente} className="btn btn-uva w-full">
                {i + 1 < qs.length ? "Siguiente" : "Ver resultado"}
              </button>
            </div>
          </div>
        </footer>
      )}
    </>
  );
}

const CLAVE_PISTA = "icfes_pista_gestos";

/** Una sola vez: los gestos no se ven, así que se cuentan. Se va al cerrarla o al usar uno. */
function Pista({ alCerrar }: { alCerrar: () => void }) {
  return (
    <p className="sube pl-4 rounded-medio bg-papel-2 text-sm flex items-center gap-2">
      <span className="flex-1 py-3">{puedeResaltar() ? "Desliza de lado: una opción, para tacharla; el texto, para resaltarlo." : "Desliza de lado una opción para tacharla."}</span>
      <button type="button" onClick={alCerrar} aria-label="Entendido" className="size-12 shrink-0 grid place-items-center text-tinta-2"><Icono n="cerrar" className="size-4" /></button>
    </p>
  );
}

function Cargando() {
  return (
    <main aria-busy="true" className="max-w-2xl w-full mx-auto p-4 flex flex-col gap-4">
      <p role="status" className="sr-only">Cargando…</p>
      <Hueso className="h-3 mt-3 mb-1 rounded-full" />
      <Hueso className="h-60 rounded-grande" />
      {[0, 1, 2, 3].map((k) => <Hueso key={k} className="h-15 rounded-medio" />)}
    </main>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Cargando />}>
      <Practica />
    </Suspense>
  );
}
