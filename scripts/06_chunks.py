"""Corpus del RAG (docs/04 §Corpus): documentos oficiales → data/staging/chunks.json → Supabase.

Todo el texto sale de fuentes oficiales y de forma determinista, con PyMuPDF. **Ningún modelo
escribe contenido aquí** (regla 0 del CLAUDE.md raíz); al LLM solo se le pide el embedding.

  taxonomia  `data/taxonomy.json` (competencias, afirmaciones y pesos) + el apartado
             "Características de la prueba" de cada cuadernillo.
  teoria     Guía de orientación (capítulo "Especificaciones de las pruebas") y los Marcos de
             referencia (el capítulo de especificaciones, sin antecedentes ni bibliografía).
             Ver DOCS: son PDF públicos del portal del Icfes, descargados a ICFES/guias/ (fuera de
             git, como el resto del material del Icfes).

OJO con lo que estos documentos SÍ y NO dicen: describen qué evalúa cada prueba —afirmaciones,
evidencias, contenidos, contextos— pero no enseñan los temas. No hay en ellos una explicación de
qué es una razón o una proporción, así que el corpus sirve para situar la pregunta, no como libro
de texto.

Los embeddings se cachean por sha1 del texto en `data/.cache/emb/`, así re-ejecutar no gasta cuota.

Uso: .venv\\Scripts\\python scripts\\06_chunks.py            # dry-run: escribe el JSON y resume
     .venv\\Scripts\\python scripts\\06_chunks.py --apply    # además siembra la tabla `chunks`
"""
from __future__ import annotations

import argparse
import json
import math
import random
import re
import time
import uuid

import pymupdf

from common import DATA, EMBED_MODEL, dump_json, gemini_client, load_manifest, sb, sha1

NS = uuid.UUID("5a11e11e-0000-4000-8000-000000000011")  # el mismo del seed ⇒ ids deterministas
DIM = 768  # fijado por la migración 003
CACHE = DATA / ".cache" / "emb"

PRUEBA_LABEL = {"matematicas": "Matemáticas", "lectura_critica": "Lectura Crítica",
                "sociales": "Sociales y Ciudadanas", "ciencias_naturales": "Ciencias Naturales",
                "ingles": "Inglés"}
# Secciones del cuadernillo que describen qué evalúa la prueba. El resto de la introducción es
# portada, créditos, términos de uso e instrucciones de uso del cuadernillo: no son contenido.
SECCIONES = ("Características de la", "Competencia evaluada", "Competencias evaluadas")
RUIDO = re.compile(
    r"^(Cuadernillo de preguntas|Prueba [A-ZÁÉÍÓÚ][\wáéíóúñ ,.]*|\d{1,3}|\.|Saber 11\.º"
    # barra lateral de la Guía y encabezados de página del Marco, repetidos en cada página
    r"|Presentación|Especificaciones|Características|Contenido|Marco de referencia"
    r"|Página\s*»\s*\d+|[\wáéíóúñ ]+\s*»\s*[\wáéíóúñ]+)$")

GUIAS = DATA.parent / "ICFES" / "guias"
# Descargados del portal del Icfes el 2026-11-22 (publicaciones gratuitas, uso académico, regla 4).
# La Guía 2026-2 que cita `data/taxonomy.json` ya no está en línea; la vigente publicada es la 2026-1.
DOCS = {
    "guia_2026_1": {
        "file": "guia_orientacion_2026_1.pdf",
        "cita": "Icfes, Guía de orientación del examen Saber 11.º 2026-1",
        "url": "https://www.icfes.gov.co/wp-content/uploads/2025/12/02-diciembre-guia-de-orientacion-saber-11-2026.pdf",
    },
    "mr_matematicas": {"file": "mr_matematicas.pdf", "prueba": "matematicas",
                       "cita": "Icfes, Marco de referencia de la prueba de Matemáticas Saber 11.º (2019)",
                       "url": "https://www.icfes.gov.co/wp-content/uploads/2024/11/Marco-de-referencia-Prueba-de-matematicas-saber-11.pdf"},
    "mr_lectura_critica": {"file": "mr_lectura_critica.pdf", "prueba": "lectura_critica",
                           "cita": "Icfes, Marco de referencia de la prueba de Lectura Crítica (2021)",
                           "url": "https://www.icfes.gov.co/wp-content/uploads/2025/02/31-mayo-marco-de-referencia-modulo-lectura-cri-250217-140033.pdf"},
    "mr_sociales": {"file": "mr_sociales.pdf", "prueba": "sociales",
                    "cita": "Icfes, Marco de referencia de la prueba de Sociales y Ciudadanas Saber 11.º (2019)",
                    "url": "https://www.icfes.gov.co/wp-content/uploads/2024/11/Marco-de-referencia-Prueba-de-sociales-y-ciudadanas-saber-11.pdf"},
    "mr_ciencias_naturales": {"file": "mr_ciencias_naturales.pdf", "prueba": "ciencias_naturales",
                              "cita": "Icfes, Marco de referencia de la prueba de Ciencias Naturales Saber 11.º (2019)",
                              "url": "https://www.icfes.gov.co/wp-content/uploads/2024/11/Marco-de-referencia-Prueba-de-ciencias-naturales-Saber-11-2.pdf"},
    "mr_ingles": {"file": "mr_ingles.pdf", "prueba": "ingles",
                  "cita": "Icfes, Marco de referencia del módulo de Inglés (2023)",
                  "url": "https://www.icfes.gov.co/wp-content/uploads/2025/03/Marcos-de-referencia-ingle%CC%81s-saber-11-tyt-pro-1.pdf"},
}
# Dónde empieza y acaba lo que sirve. Antes están los antecedentes y la teoría de la evaluación;
# después, la bibliografía. Se buscan por texto, no por número de página, para que no se rompa si
# el Icfes republica el PDF.
INICIO_MARCO = ("Definición del objeto de evaluación", "Especificaciones de la prueba")
FIN_MARCO = "Referencias"
# En la Guía, cada prueba abre con su título y de ahí hasta el siguiente todo es de esa prueba.
GUIA_SECCIONES = [("A. Matemáticas", "matematicas"), ("B. Lectura Crítica", "lectura_critica"),
                  ("C. Sociales y Ciudadanas", "sociales"), ("D. Ciencias Naturales", "ciencias_naturales"),
                  ("E. Inglés", "ingles"), ("F. Cuestionarios auxiliares", None)]
OBJETIVO = 1500  # caracteres por chunk: entra de sobra en el modelo y mantiene el contexto junto


def limpia(txt: str) -> str:
    """Quita encabezado, pie y número de página, y vuelve a unir las líneas partidas por la columna."""
    lineas = [l.strip() for l in txt.splitlines()]
    lineas = [l for l in lineas if l and not RUIDO.match(l)]
    # El PDF corta cada línea al ancho de la columna; se rearma el párrafo y se respetan los títulos.
    out: list[str] = []
    for l in lineas:
        if out and not out[-1].endswith((".", ":")) and l[:1].islower():
            out[-1] = f"{out[-1]} {l}"
        else:
            out.append(l)
    return "\n".join(out).strip()


def caracteristicas(src: dict) -> str | None:
    """Texto oficial de 'qué evalúa esta prueba' de las páginas introductorias del cuadernillo."""
    doc = pymupdf.open(src["file"])
    partes = []
    for i in range(src["question_pages"][0] - 1):
        t = doc[i].get_text()
        if any(s in t for s in SECCIONES):
            partes.append(limpia(t))
    return "\n\n".join(partes) or None


def partir(paginas: list[tuple[int, str]], doc: str, prueba: str | None, etiqueta: str) -> list[dict]:
    """Junta las páginas y las corta en trozos de ~OBJETIVO caracteres, sin partir un párrafo."""
    parrafos = [(n, p.strip()) for n, txt in paginas for p in txt.split("\n") if len(p.strip()) > 2]
    chunks, buf, pags = [], [], []
    for n, p in parrafos:
        buf.append(p)
        pags.append(n)
        if sum(len(x) for x in buf) >= OBJETIVO:
            chunks.append((pags[0], pags[-1], "\n".join(buf)))
            buf, pags = [], []
    if sum(len(x) for x in buf) > 300:  # una cola corta se pega al trozo anterior, no vale sola
        chunks.append((pags[0], pags[-1], "\n".join(buf)))
    elif buf and chunks:
        a, _, t = chunks[-1]
        chunks[-1] = (a, pags[-1], t + "\n" + "\n".join(buf))

    cita = DOCS[doc]["cita"]
    salida = []
    for a, b, texto in chunks:
        rango = f"pág. {a}" if a == b else f"págs. {a}-{b}"
        salida.append({
            "kind": "teoria", "prueba": prueba, "taxonomy_ids": [],
            "ref_id": f"{doc}:p{a}-{b}",
            "content": f"[{etiqueta} | {cita}, {rango}]\n{texto}",
        })
    return salida


def teoria_guia() -> list[dict]:
    """Capítulo 'Especificaciones de las pruebas' de la Guía, repartido por prueba."""
    doc = pymupdf.open(GUIAS / DOCS["guia_2026_1"]["file"])
    inicios: dict[str, int] = {}
    for i in range(len(doc)):
        # Por el tamaño de letra, no por el texto: los mismos títulos están en el índice y ahí
        # van en cuerpo pequeño. Con `in` se tomaría el índice como principio de cada sección.
        titulares = {s["text"].strip() for b in doc[i].get_text("dict")["blocks"]
                     for l in b.get("lines", []) for s in l["spans"] if s["size"] >= 14}
        for titulo, _ in GUIA_SECCIONES:
            if titulo not in inicios and any(t.startswith(titulo) for t in titulares):
                inicios[titulo] = i
    chunks: list[dict] = []
    for (titulo, prueba), (siguiente, _) in zip(GUIA_SECCIONES, GUIA_SECCIONES[1:]):
        if prueba is None or titulo not in inicios or siguiente not in inicios:
            continue
        paginas = [(i + 1, limpia(doc[i].get_text())) for i in range(inicios[titulo], inicios[siguiente])]
        chunks += partir(paginas, "guia_2026_1", prueba, f"{PRUEBA_LABEL[prueba]} | qué evalúa y cómo")
    return chunks


def teoria_marco(doc_id: str) -> list[dict]:
    """Capítulo de especificaciones del Marco de referencia: sin antecedentes ni bibliografía."""
    info = DOCS[doc_id]
    doc = pymupdf.open(GUIAS / info["file"])
    textos = [doc[i].get_text() for i in range(len(doc))]
    inicio = next((i for marca in INICIO_MARCO
                   for i in range(3, len(textos)) if marca.lower() in textos[i].lower()), None)
    fin = max((i for i in range(len(textos)) if FIN_MARCO in textos[i]), default=len(textos))
    if inicio is None or fin <= inicio:
        raise SystemExit(f"{doc_id}: no se encontró el capítulo de especificaciones")
    paginas = [(i + 1, limpia(textos[i])) for i in range(inicio, fin)]
    return partir(paginas, doc_id, info["prueba"], f"{PRUEBA_LABEL[info['prueba']]} | marco de referencia")


def construir() -> list[dict]:
    tax = json.loads((DATA / "taxonomy.json").read_text(encoding="utf-8"))
    fuentes = {s["prueba"]: s for s in load_manifest().values()
               if s.get("status") != "ignore" and s.get("kind") == "cuadernillo" and s.get("question_pages")}
    chunks: list[dict] = []

    for prueba, p in tax["pruebas"].items():
        etiqueta = PRUEBA_LABEL[prueba]
        if (src := fuentes.get(prueba)) and (texto := caracteristicas(src)):
            chunks.append({
                "kind": "taxonomia", "prueba": prueba, "taxonomy_ids": [],
                "ref_id": f"{src['id']}:caracteristicas",
                "content": f"[{etiqueta} | qué evalúa la prueba | Icfes, cuadernillo Saber 11]\n{texto}",
            })
        for c in p["competencias"]:
            afirmaciones = "\n".join(f"- {a['label']}" for a in c["afirmaciones"])
            peso = f"Pesa el {c['weight_pct']} % de la prueba.\n" if c.get("weight_pct") else ""
            chunks.append({
                "kind": "taxonomia", "prueba": prueba,
                "taxonomy_ids": [c["id"], *[a["id"] for a in c["afirmaciones"]]], "ref_id": c["id"],
                "content": (f"[{etiqueta} | competencia {c['label']} | Icfes, Guía de orientación Saber 11.º]\n"
                            f"Competencia «{c['label']}» de la prueba de {etiqueta}.\n{peso}"
                            f"Lo que se espera que la estudiante sepa hacer:\n{afirmaciones}"),
            })
    chunks += teoria_guia()
    for doc_id in DOCS:
        if doc_id.startswith("mr_"):
            chunks += teoria_marco(doc_id)

    for ch in chunks:  # id estable: re-ejecutar actualiza, no duplica
        ch["id"] = str(uuid.uuid5(NS, f"chunk:{ch['ref_id']}"))
    return chunks


def embeber(textos: list[str]) -> list[list[float]]:
    """Embedding por texto, cacheado en disco. Normalizado L2 (docs/04: mismo modelo en ingesta y consulta)."""
    CACHE.mkdir(parents=True, exist_ok=True)
    pendientes = [t for t in textos if not (CACHE / f"{sha1(EMBED_MODEL, t)}.json").exists()]
    if pendientes:
        cliente = gemini_client()
        from google.genai import types
        for i, t in enumerate(pendientes, 1):
            # El plan gratuito limita por tokens por minuto (30 000), así que un corpus de más de
            # ~60 chunks choca con un 429. Se respeta la espera que pide el servidor y se sigue;
            # cada vector ya cacheado no se vuelve a pedir, así que la corrida se puede reanudar.
            for intento in range(6):
                try:
                    r = cliente.models.embed_content(
                        model=EMBED_MODEL, contents=t,
                        config=types.EmbedContentConfig(task_type="RETRIEVAL_DOCUMENT", output_dimensionality=DIM),
                    )
                    break
                except Exception as e:
                    if "RESOURCE_EXHAUSTED" not in str(e) and "429" not in str(e):
                        raise
                    espera = min(90, 20 * 2 ** intento) + random.uniform(0, 5)
                    print(f"  429: espero {espera:.0f}s y reintento ({i}/{len(pendientes)})")
                    time.sleep(espera)
            else:
                raise SystemExit("429 repetido: vuelve a correrlo más tarde (lo ya embebido queda en caché)")
            v = list(r.embeddings[0].values)
            (CACHE / f"{sha1(EMBED_MODEL, t)}.json").write_text(json.dumps(v), encoding="utf-8")
            if i % 10 == 0 or i == len(pendientes):
                print(f"  embedding {i}/{len(pendientes)}")
    vectores = []
    for t in textos:
        v = json.loads((CACHE / f"{sha1(EMBED_MODEL, t)}.json").read_text(encoding="utf-8"))
        # Por debajo de 3072 dimensiones el modelo NO devuelve el vector normalizado: hay que hacerlo
        # aquí, porque match_chunks compara por coseno.
        n = math.sqrt(sum(x * x for x in v)) or 1.0
        vectores.append([x / n for x in v])
    return vectores


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()

    chunks = construir()
    dump_json(DATA / "staging" / "chunks.json", {"modelo": EMBED_MODEL, "dim": DIM, "chunks": chunks})
    por_tipo: dict[str, int] = {}
    for c in chunks:
        por_tipo[c["kind"]] = por_tipo.get(c["kind"], 0) + 1
    print(f"{len(chunks)} chunks {por_tipo} · {sum(len(c['content']) for c in chunks)} caracteres")
    por_prueba: dict[str, int] = {}
    for c in chunks:
        por_prueba[c["prueba"] or "-"] = por_prueba.get(c["prueba"] or "-", 0) + 1
    print(" ", por_prueba)
    if not a.apply:
        print("(dry-run: no se escribió en Supabase; usa --apply)")
        return

    vectores = embeber([c["content"] for c in chunks])
    filas = [{**c, "embedding": v} for c, v in zip(chunks, vectores)]
    sb("POST", "/rest/v1/chunks?on_conflict=id", json=filas,
       headers={"Prefer": "resolution=merge-duplicates,return=minimal"})
    print(f"chunks: {len(filas)} filas → upsert")


if __name__ == "__main__":
    main()
