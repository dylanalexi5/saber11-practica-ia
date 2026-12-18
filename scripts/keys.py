"""Claves oficiales desde la tabla final del cuadernillo. 100% determinista (PyMuPDF), sin IA.

Empareja por POSICIÓN: en cada banda horizontal de la tabla, el número de posición con la letra
suelta que le sigue a la derecha. Sirve para los cuatro formatos vistos (Mat 2026: dos columnas;
CN/LC 2026: posición + afirmación + respuesta; Sociales 2021: dos pares "N L" por fila;
Inglés 2024: posición + respuesta + dificultad).

Uso CLI: .venv\\Scripts\\python scripts\\keys.py --source mat_saber11_2026
Salida: data/staging/<source>.keys.json
"""
import argparse
import json
import re
import unicodedata

import pymupdf

from common import DATA, ROOT, dump_json, get_source

LETTERS = "ABCDEFGH"
BAND = 6.0  # puntos: dos palabras en la misma fila de la tabla


def rows_from_words(words: list[tuple]) -> list[list[tuple[float, str]]]:
    """Agrupa las palabras (x0,y0,x1,y1,texto,…) en filas por su centro vertical."""
    items = sorted(((w[1] + w[3]) / 2, w[0], w[4].strip()) for w in words if w[4].strip())
    rows: list[list[tuple[float, str]]] = []
    last_y = None
    for y, x, t in items:
        if last_y is None or abs(y - last_y) > BAND:
            rows.append([])
            last_y = y
        rows[-1].append((x, t))
    return [sorted(r) for r in rows]


def parse_key_rows(rows: list[list[tuple[float, str]]], n_max: int) -> dict[int, str]:
    """Por fila, de izquierda a derecha: nº de posición ⇒ primera letra suelta a su derecha."""
    keys: dict[int, str] = {}
    for row in rows:
        pending: int | None = None
        for _, t in row:
            if re.fullmatch(r"\d{1,3}", t):
                n = int(t)
                pending = n if 1 <= n <= n_max else None
            elif pending is not None and re.fullmatch(rf"[{LETTERS}]", t):
                if pending in keys and keys[pending] != t:
                    raise ValueError(f"posición {pending} con claves distintas: {keys[pending]} y {t}")
                keys[pending] = t
                pending = None
    return keys


def parse_key_text(text: str) -> dict[int, str]:
    """Variante por líneas (número y letra en líneas consecutivas). Se conserva para los tests."""
    toks = [t.strip() for t in text.splitlines() if t.strip()]
    keys: dict[int, str] = {}
    for a, b in zip(toks, toks[1:]):
        if re.fullmatch(r"\d{1,3}", a) and re.fullmatch(rf"[{LETTERS}]", b):
            n = int(a)
            if n in keys and keys[n] != b:
                raise ValueError(f"posición {n} con claves distintas: {keys[n]} y {b}")
            keys[n] = b
    return keys


def validate_keys(keys: dict[int, str], n_expected: int) -> None:
    missing = [n for n in range(1, n_expected + 1) if n not in keys]
    extra = [n for n in keys if n > n_expected or n < 1]
    if missing or extra:
        raise ValueError(f"tabla de claves incompleta: faltan {missing}, sobran {extra}")


def squash(s: str) -> str:
    """Normaliza para comparar afirmaciones: sin tildes, espacios ni puntuación (el PDF las pega)."""
    s = unicodedata.normalize("NFKD", s).lower()
    return re.sub(r"[^a-z]", "", s)


def map_afirmaciones(doc, pages: range, prueba: str, n_max: int) -> dict[int, str]:
    """Columna "Afirmación" de la tabla ⇒ id canónico de data/taxonomy.json.

    Se compara por similitud y no por igualdad: el PDF pega las palabras y rompe las ligaduras
    ("Identifcar"), y los cuadernillos redactan la afirmación en infinitivo. Por debajo del umbral
    no se asume nada (regla: no inventar etiquetas).
    """
    import difflib

    tax = json.loads((DATA / "taxonomy.json").read_text(encoding="utf-8"))["pruebas"].get(prueba)
    if not tax:
        return {}
    cands = [(af["id"], squash(af["label"])) for c in tax["competencias"] for af in c["afirmaciones"]]
    out: dict[int, str] = {}
    for p in pages:
        for t in doc[p - 1].find_tables().tables:
            for row in t.extract():
                cells = [(c or "") for c in row]
                nums = [int(c) for c in cells if re.fullmatch(r"\s*\d{1,3}\s*", c) and 1 <= int(c) <= n_max]
                text = squash(" ".join(c for c in cells if len(squash(c)) > 20))
                if not nums or len(text) < 25:
                    continue
                best, score = max(((tid, difflib.SequenceMatcher(None, text, lab).ratio()) for tid, lab in cands),
                                  key=lambda x: x[1])
                if score >= 0.75:
                    out[nums[0]] = best
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True)
    a = ap.parse_args()
    src = get_source(a.source)
    kp = src["key"]
    if kp["type"] != "table":
        raise SystemExit(f"{a.source}: key.type={kp['type']}, no hay tabla oficial que parsear")
    doc = pymupdf.open(ROOT / src["file"])
    first, last = kp["pages"][0], kp["pages"][-1]
    n_exp = src["n_questions"]
    rows, keys = [], {}
    for p in range(first, last + 1):
        page_rows = rows_from_words(doc[p - 1].get_text("words"))
        rows += page_rows
        page_keys = parse_key_rows(page_rows, n_exp)
        # Si la numeración reinicia en otra página (Inglés: Examen 1 y Examen 2), se desplaza.
        offset = max(keys) if keys and min(page_keys, default=1) <= max(keys) else 0
        for n, v in page_keys.items():
            keys[n + offset] = v
    validate_keys(keys, n_exp)
    afir = (map_afirmaciones(doc, range(first, last + 1), src.get("prueba", ""), n_exp)
            if src.get("labels") == "afirmacion" else {})
    dump_json(DATA / "staging" / f"{a.source}.keys.json",
              {"source_id": a.source, "evidence": f"tabla oficial p{first}-{last}",
               "keys": {str(k): v for k, v in sorted(keys.items())},
               "afirmaciones": {str(k): v for k, v in sorted(afir.items())}})
    print(f"{len(keys)} claves oficiales OK" + (f"; {len(afir)}/{n_exp} afirmaciones mapeadas" if afir else ""))


if __name__ == "__main__":
    main()
