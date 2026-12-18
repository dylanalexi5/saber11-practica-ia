"""Extracción determinista del cuadernillo de Inglés (PyMuPDF, sin IA).

Su estructura no se parece a la de los demás: dos exámenes de 25 preguntas, siete partes con
instrucciones propias, ítems numerados "1." (no "Pregunta 1"), ejemplos con "0." que no son
preguntas, y formatos `match` (parte 1: bolsa compartida A-G) y `cloze` (partes 4 y 7).

**Numeración:** manda el rango del encabezado ("RESPONDE LAS PREGUNTAS 7 Y 8"), no el número
impreso en el ítem. El cuadernillo 2024 trae una errata —la parte 3 del Examen 1 imprime "6." y
"7." donde van las preguntas 7 y 8— y la tabla oficial de claves va por posición, así que usar el
número impreso desalinearía las respuestas. Si el nº de ítems no coincide con el rango, falla.

Posición global: Examen 1 → 1..25, Examen 2 → 26..50 (igual que la tabla de claves, p23 y p24).

Uso: .venv\\Scripts\\python scripts\\02_parse_ingles.py --source ing_saber11_2024
"""
import argparse
import re

import pymupdf

from common import DATA, ROOT, dump_json, get_source
from parse_common import figure_rects, page_blocks

EXAM_RE = re.compile(r"EXAMEN\s*(\d)")
PART_RE = re.compile(r"·\s*Parte\s*(\d)\s*·")
RANGE_RE = re.compile(r"RESPONDE\s+(?:LAS\s+PREGUNTAS|LA\s+PREGUNTA)\s+(\d+)(?:\s*(?:A|Y)\s*(\d+))?", re.I)
ITEM_RE = re.compile(r"^\s*(\d{1,2})\s*[.)]\s*(.*)$", re.S)
OPT_RE = re.compile(r"^\s*([A-H])\s*[.)]\s*(.*)$", re.S)
SKIP = re.compile(r"^(Ejemplo:|Respuesta:|La opción\s|En las preguntas|En la pregunta|Lea\s|Complete\s|Lee\s)", re.I)
PER_EXAM = 25
TYPE_BY_PART = {1: "match", 4: "cloze", 7: "cloze"}
# Opciones por parte según la Guía de orientación 2026-2 (la parte 1 comparte una bolsa A-G, más la
# palabra del ejemplo que el cuadernillo imprime en la misma columna).
OPTS_BY_PART = {1: (7, 8), 2: (3, 3), 3: (3, 3), 4: (3, 3), 5: (3, 3), 6: (4, 4), 7: (4, 4)}


def parse_options(txt: str) -> list[dict]:
    """Opciones dentro de un bloque: 'A. uno\\nB. dos\\nC. tres'."""
    parts = re.split(r"(?m)^\s*([A-H])\s*[.)]\s*", "\n" + txt)
    out = []
    for i in range(1, len(parts) - 1, 2):
        out.append({"key": parts[i], "text_md": re.sub(r"\s+", " ", parts[i + 1]).strip()})
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True)
    a = ap.parse_args()
    src = get_source(a.source)
    doc = pymupdf.open(ROOT / src["file"])
    first, last = src["question_pages"]

    exam, part, rng = 1, None, None
    parts: list[dict] = []          # una entrada por parte: instrucciones, rango, ítems, bolsa
    cur_part: dict | None = None

    for n in range(first, last + 1):
        page = doc[n - 1]
        blocks, _ = page_blocks(page, detect_tables=False)
        figs = figure_rects(page, blocks)
        text = page.get_text()
        if m := EXAM_RE.search(text):
            exam = int(m.group(1))
        in_example = False

        for b in blocks:
            txt = b["txt"]
            if PART_RE.search(txt):
                part = int(PART_RE.search(txt).group(1))
                cur_part = {"exam": exam, "part": part, "range": None, "intro": [], "items": [],
                            "bag": [], "page": n, "figure_rects": []}
                parts.append(cur_part)
                in_example = False
                continue
            if m := RANGE_RE.search(txt):
                rng = (int(m.group(1)), int(m.group(2) or m.group(1)))
                if cur_part is not None:
                    cur_part["range"] = rng
                in_example = False
                continue
            if cur_part is None:
                continue
            if re.match(r"^\s*Ejemplo\s*:", txt, re.I):
                in_example = True
                continue
            m_item = ITEM_RE.match(txt)
            if m_item and int(m_item.group(1)) == 0:
                in_example = True       # el ejemplo "0." y lo que lo acompaña no son preguntas
                continue
            if m_item:
                in_example = False
                # El enunciado llega hasta la primera opción que venga en el mismo bloque.
                rest = m_item.group(2)
                cut = re.search(r"(?m)^\s*[A-H]\s*[.)]\s", "\n" + rest)
                stem = rest[: cut.start() - 1] if cut else rest
                cur_part["items"].append({"printed": int(m_item.group(1)), "page": n,
                                          "text": re.sub(r"\s+", " ", stem).strip(),
                                          "y0": b["y0"], "y1": b["y1"], "x0": b["x0"],
                                          "options": parse_options(txt)})
                continue
            if in_example:
                continue
            if OPT_RE.match(txt):
                opts = parse_options(txt)
                if cur_part["part"] == 1:          # parte 1: una sola bolsa A-G para todo el grupo
                    cur_part["bag"] += opts
                elif cur_part["items"] and b["x0"] > cur_part["items"][-1]["x0"] + 100:
                    tgt = min(cur_part["items"], key=lambda it: abs(it["y0"] - b["y0"]))
                    tgt["options"] += opts
                    tgt["y1"] = max(tgt["y1"], b["y1"])  # el «ver original» debe abarcar las opciones
                else:
                    cur_part["bag"] += opts
                continue
            if SKIP.match(txt) or len(txt) < 3:
                continue
            if (cur_part["items"] and b["x0"] > cur_part["items"][-1]["x0"] + 100
                    and not re.match(r"\s*[A-H]\s*[.)]", txt)):
                # Renglón suelto en la columna de las opciones: es la cola de la última opción del
                # ítem de arriba (P45/P46 perdían «they visit in Colombia.» y «the farm.»).
                arriba = [it for it in cur_part["items"] if it["y0"] <= b["y0"] and it["options"]]
                if arriba:
                    tgt = max(arriba, key=lambda it: it["y0"])
                    tgt["options"][-1]["text_md"] = (tgt["options"][-1]["text_md"] + " "
                                                     + re.sub(r"\s+", " ", txt)).strip()
                    tgt["y1"] = max(tgt["y1"], b["y1"])
                    continue
            if cur_part["items"]:
                # Continuación del enunciado del ítem más cercano (va partido en varios bloques).
                tgt = min(cur_part["items"], key=lambda it: abs(it["y0"] - b["y0"]))
                if abs(tgt["y0"] - b["y0"]) < 30:
                    tgt["text"] = (tgt["text"] + " " + re.sub(r"\s+", " ", txt)).strip()
                    continue
            (cur_part["intro"] if not cur_part["items"] else cur_part.setdefault("tail", [])).append(txt)

        if cur_part is not None:  # figuras de la parte activa en esta página (avisos, viñetas)
            cur_part["figure_rects"] += [[round(v, 1) for v in f] for f in figs]
            cur_part["last_page"] = n

    out, errors = [], []
    for p in parts:
        if not p["range"] or not p["items"]:
            continue
        lo, hi = p["range"]
        expected = hi - lo + 1
        if len(p["items"]) != expected:
            errors.append(f"Examen {p['exam']} parte {p['part']}: {len(p['items'])} ítems para el rango {lo}-{hi}")
        offset = (p["exam"] - 1) * PER_EXAM
        bag = p["bag"]
        for k, it in enumerate(p["items"]):
            pos = lo + k
            number = pos + offset
            opts = it["options"] or bag
            eyes = []
            if it["printed"] != pos:
                # Errata del cuadernillo (Examen 1, parte 3). Se deja como nota, no como pendiente:
                # la posición del encabezado es la buena y es la que usa la tabla de claves.
                nota = f"el cuadernillo imprime {it['printed']}; por posición es la {pos}"
            lo_n, hi_n = OPTS_BY_PART.get(p["part"], (3, 4))
            if not lo_n <= len(opts) <= hi_n:
                eyes.append(f"opciones={len(opts)}_esperadas={lo_n if lo_n == hi_n else f'{lo_n}-{hi_n}'}")
            stem = it["text"]
            nota = None
            if TYPE_BY_PART.get(p["part"]) == "cloze":
                # En cloze el enunciado es el texto con huecos (va en group_intro); el ítem es el hueco.
                stem = f"¿Qué palabra va en el espacio ({it['printed']}) del texto?"
            # El enunciado vive dentro de la imagen (avisos de la parte 2): hay que mirarlo.
            # En la parte 5 el enunciado es una frase corta que la opción completa ("Stopping
            # painting was" + "her own decision."), así que lo corto no basta: se marca solo si
            # prácticamente no hay enunciado y el contenido vive en la imagen.
            if p["figure_rects"] and len(stem) < 10:
                eyes.append("enunciado_grafico")
            out.append({
                "number": number, "page": it["page"], "exam": p["exam"], "part": p["part"],
                "printed_number": it["printed"], "position_in_exam": pos,
                "type": TYPE_BY_PART.get(p["part"], "mcq"),
                "group_intro_md": "\n\n".join(p["intro"]) or None,
                "group": {"gid": f"e{p['exam']}p{p['part']}", "page": p["page"],
                          "region_pt": [0.0, 0.0], "figure_rects": p["figure_rects"]},
                "stem_md": stem,
                # La parte viene impresa en el cuadernillo, así que la habilidad que evalúa cada
                # pregunta es dato oficial, no una suposición (ing.p1..p7 en data/taxonomy.json).
                "taxonomy_ids": [f"ing.p{p['part']}"],
                "options": [{"key": o["key"], "text_md": o["text_md"]} for o in opts],
                "shared_options": bool(bag and not it["options"]),
                "figure_rects": [],
                "region_pt": [round(it["y0"], 1), round(it["y1"], 1)],
                "coverage": 1.0,
                "needs_eyes": sorted(set(eyes)),
                "nota": nota,
                "verified": False,
            })

    out.sort(key=lambda q: q["number"])
    dump_json(DATA / "staging" / f"{a.source}.raw.json",
              {"source_id": a.source, "method": "pymupdf-deterministico", "questions": out})
    nums = [q["number"] for q in out]
    print(f"{len(out)} preguntas (esperadas {src['n_questions']}); faltan: "
          f"{sorted(set(range(1, src['n_questions'] + 1)) - set(nums)) or 'ninguna'}")
    print(f"  requieren mirar la página: {len([q for q in out if q['needs_eyes']])}")
    for e in errors:
        print("  AVISO:", e)


if __name__ == "__main__":
    main()
