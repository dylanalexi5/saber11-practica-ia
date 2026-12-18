"""Claves oficiales del Banco de Preguntas de Matemáticas (ICFES).

100% determinista (PyMuPDF), sin IA.
Extrae la tabla oficial de claves, ámbitos y competencias por sección:
- Aleatoriedad: página 13 (preguntas 1-38)
- Conteo: página 27 (preguntas 1-43)
- Medición: página 39 (preguntas 1-39)
- Variación: página 51 (preguntas 1-32)

Soporta claves dobles (ej: "A, B" o "B - C") presentes en las tablas oficiales pre-2014.

Uso CLI:
  .venv\\Scripts\\python scripts\\keys_banco.py --ambito aleatoriedad
  .venv\\Scripts\\python scripts\\keys_banco.py --ambito all
"""
import argparse
import re
from pathlib import Path
import pymupdf

from common import DATA, ROOT, dump_json

PDF_FILE = ROOT / "ICFES" / "Matemáticas [Banco de preguntas ICFES].pdf"

SECCIONES = {
    "aleatoriedad": {"page": 13, "n_questions": 38, "ambito_nombre": "Aleatoriedad"},
    "conteo": {"page": 27, "n_questions": 43, "ambito_nombre": "Conteo"},
    "medicion": {"page": 39, "n_questions": 39, "ambito_nombre": "Medición"},
    "variacion": {"page": 51, "n_questions": 32, "ambito_nombre": "Variación"},
    "prof_aleatoriedad": {"page": 82, "n_questions": 4, "ambito_nombre": "Aleatoriedad"},
    "prof_conteo": {"page": 83, "n_questions": 1, "ambito_nombre": "Conteo"},
    "prof_medicion": {"page": 86, "n_questions": 8, "ambito_nombre": "Medición"},
    "prof_variacion": {"page": 98, "n_questions": 42, "ambito_nombre": "Variación"},
    "prof_otros": {"page": 110, "n_questions": 40, "ambito_nombre": "Sin Ámbitos"},
}


def normalizar_clave(raw: str) -> str:
    """Normaliza la clave a formato consistente 'A' o 'A, B'."""
    letras = re.findall(r"[A-H]", raw.upper())
    if not letras:
        raise ValueError(f"Clave sin letras válidas: {raw!r}")
    return ", ".join(letras)


def normalizar_competencia(raw: str) -> str:
    t = raw.strip()
    tl = t.lower()
    if "inter" in tl:
        return "Interpretativa"
    if "arg" in tl or "hipótesis" in tl:
        return "Argumentativa"
    if "prop" in tl or "condiciones" in tl:
        return "Propositiva"
    return t.capitalize()


def extraer_tabla_seccion(doc: pymupdf.Document, page_num: int, n_expected: int) -> dict[int, dict[str, str]]:
    page = doc[page_num - 1]
    words = page.get_text("words")

    # Detectar posición de encabezados para calcular límites de columnas
    headers = {}
    h_y_max = 0.0
    for w in words:
        if w[4] in ["Pregunta", "Clave", "Ámbito", "Tópico", "Competencia"]:
            headers[w[4]] = w[0]
            if w[3] > h_y_max:
                h_y_max = w[3]

    col_pregunta = headers.get("Pregunta", 140.0)
    col_clave = headers.get("Clave", 220.0)
    col_ambito = headers.get("Ámbito", headers.get("Tópico", 320.0))
    col_comp = headers.get("Competencia", 420.0)

    b1 = (col_pregunta + col_clave) / 2
    b2 = (col_clave + col_ambito) / 2
    b3 = (col_ambito + col_comp) / 2

    # Agrupar palabras por fila según coordenada vertical
    rows: dict[float, list[tuple]] = {}
    for w in words:
        if w[1] < h_y_max - 2.0 or w[4] in ["Pregunta", "Clave", "Ámbito", "Tópico", "Competencia"]:
            continue
        y = round(w[1], 1)
        matched = next((ry for ry in rows if abs(ry - y) < 4.5), None)
        if matched is None:
            matched = y
            rows[matched] = []
        rows[matched].append(w)

    resultado: dict[int, dict[str, str]] = {}
    for y in sorted(rows):
        rw = sorted(rows[y], key=lambda w: w[0])
        q_raw = " ".join(w[4] for w in rw if w[0] < b1).strip().rstrip("*")
        clave_raw = " ".join(w[4] for w in rw if b1 <= w[0] < b2).strip()
        ambito_raw = " ".join(w[4] for w in rw if b2 <= w[0] < b3).strip()
        comp_raw = " ".join(w[4] for w in rw if w[0] >= b3).strip()

        if re.fullmatch(r"\d{1,3}", q_raw):
            num = int(q_raw)
            if 1 <= num <= n_expected:
                resultado[num] = {
                    "clave": normalizar_clave(clave_raw),
                    "ambito": ambito_raw,
                    "competencia": normalizar_competencia(comp_raw),
                }

    faltantes = [n for n in range(1, n_expected + 1) if n not in resultado]
    if faltantes:
        raise ValueError(f"Página {page_num}: faltan preguntas en la tabla: {faltantes}")

    return resultado


def parse_tabla_pares(texto: str) -> dict[int, str]:
    """Tabla de solo «Pregunta | Clave», en una o dos columnas. Un «?» impreso es una pregunta sin clave."""
    tabla = texto[re.search(r"Pregunta\s+Clave", texto).start():]
    pares = re.findall(r"(?m)^\s*(\d{1,2})\s*\n\s*([A-D]{1,2}|\?)\s*$", tabla)
    return {int(n): normalizar_clave(c) for n, c in pares if c != "?"}


def procesar_interactivo2(doc: pymupdf.Document) -> None:
    claves = parse_tabla_pares(doc[120].get_text())
    if sorted(claves) != [n for n in range(1, 25) if n != 16]:  # la 16 imprime «?»
        raise ValueError(f"Página 121: claves leídas {sorted(claves)}")
    dump_json(DATA / "staging" / "mat_banco_interactivo2.keys.json", {
        "source_id": "mat_banco_interactivo2",
        "file": "ICFES/Matemáticas [Banco de preguntas ICFES].pdf",
        "page": 121,
        "n_questions": 24,
        "evidence": "Tabla oficial página 121",
        "keys": {str(n): c for n, c in sorted(claves.items())},
        "afirmaciones": {},
        "metadata": {},
    })
    print(f"[interactivo2] {len(claves)}/24 claves (la 16 imprime «?»)")


def procesar_seccion(doc: pymupdf.Document, sec_id: str) -> None:
    info = SECCIONES[sec_id]
    p_num = info["page"]
    n_exp = info["n_questions"]
    tabla = extraer_tabla_seccion(doc, p_num, n_exp)

    keys_dict = {str(k): v["clave"] for k, v in sorted(tabla.items())}
    meta_dict = {str(k): {"ambito": v["ambito"], "competencia": v["competencia"]} for k, v in sorted(tabla.items())}

    out_file = DATA / "staging" / f"mat_banco_{sec_id}.keys.json"
    dump_json(
        out_file,
        {
            "source_id": f"mat_banco_{sec_id}",
            "file": "ICFES/Matemáticas [Banco de preguntas ICFES].pdf",
            "page": p_num,
            "n_questions": n_exp,
            "evidence": f"Tabla oficial página {p_num}",
            "keys": keys_dict,
            "afirmaciones": {},
            "metadata": meta_dict,
        },
    )
    print(f"[{sec_id}] {len(tabla)}/{n_exp} claves y metadatos extraídos con éxito -> {out_file.name}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--ambito", choices=list(SECCIONES.keys()) + ["interactivo2", "all"], default="aleatoriedad")
    args = ap.parse_args()

    doc = pymupdf.open(PDF_FILE)
    if args.ambito == "all":
        for sec in SECCIONES:
            procesar_seccion(doc, sec)
        procesar_interactivo2(doc)
    elif args.ambito == "interactivo2":
        procesar_interactivo2(doc)
    else:
        procesar_seccion(doc, args.ambito)


if __name__ == "__main__":
    main()
