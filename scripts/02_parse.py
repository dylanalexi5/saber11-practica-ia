"""Extracción DETERMINISTA del PDF con PyMuPDF. Sin ningún modelo de IA.

Saca de la capa de texto: nº de pregunta, enunciado, opciones, tablas (Markdown), estímulos
compartidos y la región de cada pregunta. Lo que la capa de texto NO puede dar (fórmulas, que
vienen partidas en fragmentos sueltos; opciones gráficas; figuras) queda MARCADO en `needs_eyes`
para revisarlo mirando la página, nunca adivinado.

Uso: .venv\\Scripts\\python scripts\\02_parse.py --source mat_saber11_2026 [--pages 6-32]
Salida: data/staging/<source>.raw.json
"""
import argparse
import re

import pymupdf

from common import DATA, ROOT, dump_json, get_source, parse_pages
from parse_common import LETTERS_ONLY, SIN_INDICES, figure_rects, page_blocks

Q_RE = re.compile(r"^\s*Pregunta\s+(\d{1,3})\s*$")
OPT_RE = re.compile(r"^\s*([A-H])\s*[.)]\s*(.*)$", re.S)
INNER_OPT = re.compile(r"(?m)^\s*[A-H]\s*[.)]\s")  # marcador de opción al inicio de una línea interna
MULTI_OPT_RE = re.compile(r"^\s*[A-H]\s*[.)][\s\t]*[A-H]\s*[.)]", re.S)  # "A.\t\t\tB." ⇒ opciones gráficas
GROUP_RE = re.compile(r"RESPONDA?E?\s+(?:LAS\s+PREGUNTAS|LA\s+PREGUNTA)\s+(\d+)(?:\s*(?:A|Y)\s*L?A?\s*(\d+))?", re.I)
# Un fragmento suelto es un trozo de fórmula o un rótulo de gráfica, no un título: lleva cifras o
# símbolos matemáticos, o es brevísimo. Un texto alfabético corto suele ser el título del estímulo.
FORMULA_BIT = re.compile(r"[0-9√±×÷≤≥∞πθαβγΔ°^_/=+]|^.{1,3}$")
# El encabezado del estímulo se parte en dos bloques: "…DE ACUERDO" / "CON LA SIGUIENTE INFORMACIÓN".
CONT_HEADER = re.compile(r"^\s*(CON\s+(LA|EL)\s+SIGUIENTE|INFORMACIÓN|SIGUIENTE\s+INFORMACIÓN)\b", re.I)


def options_by_position(page: pymupdf.Page, y_from: float, y_to: float) -> list[dict]:
    """Opciones cuando la letra y su texto están en bloques distintos (Sociales 2021).

    Localiza cada letra suelta en la columna izquierda y toma como texto todas las palabras a su
    derecha hasta la siguiente letra. Trabaja con posiciones, no con el orden de los bloques.
    """
    words = [w for w in page.get_text("words") if y_from - 2 <= (w[1] + w[3]) / 2 <= y_to + 2]
    marks = sorted((w[1], w[0], w[2], w[4].strip()[0]) for w in words
                   if re.fullmatch(r"[A-H]\s*[.)]", w[4].strip()))
    if len(marks) < 2:
        return []
    out = []
    for i, (y, x0, x1, letter) in enumerate(marks):
        y_end = marks[i + 1][0] - 2 if i + 1 < len(marks) else y_to
        toks = sorted(((round(w[1]), w[0]), w[4]) for w in words
                      if w[0] >= x1 - 1 and y - 4 <= (w[1] + w[3]) / 2 <= y_end + 6)
        out.append({"key": letter, "text_md": re.sub(r"\s+", " ", " ".join(t for _, t in toks)).strip()})
    return out


def dedupe_options(options: list[dict]) -> list[dict]:
    """Una letra, una opción. El mismo bloque puede recorrerse por dos caminos (texto por posición y
    opciones gráficas), dejando A,B,C,D,C,D. Gana la que trae imagen; si no, la de más texto."""
    best: dict[str, dict] = {}
    for o in options:
        prev = best.get(o["key"])
        if prev is None or (o.get("rect") and not prev.get("rect")) or (
                not prev.get("rect") and len(o.get("text_md", "")) > len(prev.get("text_md", ""))):
            best[o["key"]] = o
    return [best[k] for k in sorted(best)]


def trim_options(options: list[dict]) -> None:
    """Corta el arrastre: una opción que repite dentro de sí el texto completo de otra (layout a dos bloques)."""
    for o in options:
        for other in options:
            if other is o or len(other.get("text_md", "")) < 8:
                continue
            j = o["text_md"].find(other["text_md"], 1)
            if j > 0:
                o["text_md"] = o["text_md"][:j].strip()


def absorb(cur: dict, txt: str) -> None:
    """Añade texto a la última opción, partiéndolo si trae más opciones dentro del mismo bloque.

    El PDF agrupa en una sola caja la cola de una opción y el comienzo de las siguientes
    ("emociones.\\nB.\\tLa etología es…"), así que el marcador al inicio de línea abre una opción.
    """
    pieces = re.split(r"(?m)^\s*([A-H])\s*[.)]\s*", txt)
    cur["options"][-1]["text_md"] = (cur["options"][-1]["text_md"] + " " + re.sub(r"\s+", " ", pieces[0])).strip()
    for i in range(1, len(pieces) - 1, 2):
        cur["options"].append({"key": pieces[i], "text_md": re.sub(r"\s+", " ", pieces[i + 1]).strip()})


def assign_graphic_options(page: pymupdf.Page, q: dict, figs: list) -> None:
    """Opciones que son imágenes: empareja cada letra con el dibujo que tiene al lado o debajo.

    El cuadernillo las dispone en rejilla (A B / C D), así que se busca por posición: el cluster más
    cercano cuyo origen esté a la derecha o por debajo de la letra. Lo que no case queda marcado.
    """
    marks = sorted((w[1], w[0], w[4].strip()[0]) for w in page.get_text("words")
                   if re.fullmatch(r"[A-H]\s*[.)]", w[4].strip()) and q["y0"] - 10 <= w[1] <= q["y1"] + 10)
    libres = [f for f in figs if f.height > 30 and f.width > 30]
    usados: set[int] = set()
    for y, x, letter in marks:
        best, best_d = None, 1e9
        for i, f in enumerate(libres):
            # La imagen de una opción está pegada a su letra; si el único candidato queda muy
            # abajo es de otra pregunta, y tomarlo estiraría la región hasta ella.
            if i in usados or f.x1 < x - 12 or f.y1 < y - 12 or f.y0 > y + 160:
                continue
            d = (f.x0 - x) ** 2 + (f.y0 - y) ** 2
            if d < best_d:
                best, best_d = i, d
        for o in q["options"]:
            if o["key"] == letter and o.get("graphic") and not o.get("rect") and best is not None:
                o["rect"] = [round(v, 1) for v in libres[best]]
                usados.add(best)
                break
    # Si varias opciones comparten un mismo cluster (sus dibujos quedaron pegados), se reparte ese
    # cluster por las posiciones de las letras: cada opción se queda con su franja vertical.
    sin = [(y, x, k) for y, x, k in marks
           if any(o["key"] == k and o.get("graphic") and not o.get("rect") for o in q["options"])]
    for y, x, letter in sin:
        cubre = [f for f in libres if f.x0 <= x + 40 and f.x1 > x and f.y1 > y - 12]
        if not cubre:
            continue
        caja = min(cubre, key=lambda f: abs(f.y0 - y))
        hermanos = sorted(xx for yy, xx, _ in marks
                          if caja.x0 - 40 <= xx <= caja.x1 and abs(yy - y) < 40)
        if len(hermanos) < 2:
            continue
        i = hermanos.index(x)
        x0 = x - 4 if i == 0 else (hermanos[i - 1] + x) / 2
        x1 = caja.x1 if i == len(hermanos) - 1 else (hermanos[i + 1] + x) / 2
        for o in q["options"]:
            if o["key"] == letter and not o.get("rect"):
                o["rect"] = [round(max(caja.x0, x0), 1), round(caja.y0, 1), round(min(caja.x1, x1), 1), round(caja.y1, 1)]
                break

    # Una opción puede constar de varios dibujos (CN 1: los cilindros "Líquido" y "Gas"), que el
    # agrupamiento deja separados. Se unen los que caen dentro de la celda de esa letra.
    for y, x, letter in marks:
        o = next((o for o in q["options"] if o["key"] == letter and o.get("rect")), None)
        if o is None:
            continue
        der = [xx for yy, xx, _ in marks if abs(yy - y) < 40 and xx > x + 20]
        izq = [xx for yy, xx, _ in marks if abs(yy - y) < 40 and xx < x - 20]
        aba = [yy for yy, _, _ in marks if yy > y + 40]
        caja = pymupdf.Rect(o["rect"])
        # La celda baja al menos hasta donde llega el dibujo ya asignado: la región de la pregunta
        # puede ser más corta que sus propias opciones gráficas.
        celda = pymupdf.Rect((max(izq) + x) / 2 if izq else 0, y - 6,
                             (min(der) + x) / 2 if der else page.rect.width,
                             (min(aba) - 8) if aba else max(q["y1"], caja.y1 + 4))
        for f in libres:  # por el centro: un dibujo puede asomar del borde de su celda
            if celda.contains(pymupdf.Point((f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2)) and not caja.contains(f):
                caja |= f
        o["rect"] = [round(v, 1) for v in caja]

    # Último recurso: recortar la celda de la rejilla que le toca a la letra (hasta la columna
    # siguiente y hasta la fila siguiente). Sirve cuando el dibujo no formó un cluster propio.
    ancho = page.rect.width
    for y, x, letter in marks:
        o = next((o for o in q["options"] if o["key"] == letter and o.get("graphic") and not o.get("rect")), None)
        if o is None:
            continue
        # La celda se centra en la letra: el cuadernillo la pone encima del dibujo, no a su
        # izquierda, así que arrancar en la letra cortaría la mitad izquierda de la figura.
        derecha = [xx for yy, xx, _ in marks if abs(yy - y) < 40 and xx > x + 20]
        izquierda = [xx for yy, xx, _ in marks if abs(yy - y) < 40 and xx < x - 20]
        abajo = [yy for yy, _, _ in marks if yy > y + 40]
        x0 = (max(izquierda) + x) / 2 if izquierda else 40
        x1 = (min(derecha) + x) / 2 if derecha else ancho - 40
        y1 = min(abajo) - 8 if abajo else q["y1"]
        if x1 - x0 > 60 and y1 - y > 40:
            o["rect"] = [round(x0, 1), round(y - 6, 1), round(x1, 1), round(y1, 1)]

    faltan = [o["key"] for o in q["options"] if o.get("graphic") and not o.get("rect")]
    if faltan:
        q["needs_eyes"].append(f"opciones_graficas_sin_imagen:{','.join(faltan)}")


def new_stimulus(state: dict, n: int, b: dict, rng: tuple[int, int] | None) -> None:
    state["group_ref"] = {"from": rng[0] if rng else None, "to": rng[1] if rng else None,
                          "md": [b["txt"]], "page": n, "y0": b["y0"], "y1": b["y1"], "figure_rects": []}
    state["groups"].append(state["group_ref"])
    state["cur"] = None


def parse_page(page: pymupdf.Page, n: int, state: dict) -> None:
    blocks, _ = page_blocks(page)
    figs = figure_rects(page, blocks)
    opt_x = state.get("opt_x")

    for b in blocks:
        if b.get("consumed"):
            continue
        cur = state.get("cur")
        txt, first = b["txt"], b["txt"].split("\n")[0]

        if m := Q_RE.match(first):
            g = state.get("group_ref")
            cur = {"number": int(m.group(1)), "page": n, "stem_parts": [], "options": [],
                   "y0": b["y0"], "y1": b["y1"], "needs_eyes": []}
            state["questions"].append(cur)
            state["cur"] = cur
            if g is not None:  # el estímulo abierto cubre esta pregunta
                g.setdefault("members", []).append(cur["number"])
            continue

        if m := GROUP_RE.search(txt):  # estímulo con encabezado y rango explícito
            lo = int(m.group(1))
            new_stimulus(state, n, b, (lo, int(m.group(2) or lo)))
            continue
        if CONT_HEADER.match(txt):  # 2.ª línea del encabezado, que viene en su propio bloque
            if g := state.get("group_ref"):
                g["y1"] = max(g["y1"], b["y1"])
            continue

        # Texto largo tras una pregunta ya cerrada ⇒ estímulo del siguiente bloque de preguntas
        # (Lectura Crítica y Sociales presentan el texto base sin encabezado).
        if (cur is not None and cur["options"] and len(txt) > 160 and not OPT_RE.match(txt)
                and not INNER_OPT.search(txt)              # trae opciones dentro: es cola de opción
                and (opt_x is None or b["x0"] < opt_x - 8)):  # y no está en la columna de las opciones
            new_stimulus(state, n, b, None)
            continue

        if state.get("group_ref") is not None and state.get("cur") is None:
            g = state["group_ref"]
            g["md"].append(txt)
            g["y1"] = max(g["y1"], b["y1"])
            g["last_page"] = n
            continue

        if cur is None:
            continue
        cur["y1"] = max(cur["y1"], b["y1"])

        if LETTERS_ONLY.match(txt) and not cur["options"]:
            end = min([o["y0"] for o in blocks if o["y0"] > b["y0"] + 4 and Q_RE.match(o["txt"].split("\n")[0])]
                      + [page.rect.height * 0.94])
            opts = options_by_position(page, b["y0"], end)
            # Solo si hay texto a la derecha; si vienen todas vacías, las opciones son imágenes y
            # las arma la rama MULTI_OPT_RE de abajo (una por bloque de letras).
            if opts and any(o["text_md"] for o in opts):
                cur["options"] += opts
                cur["y1"] = max(cur["y1"], end)
                # Los bloques que ya se leyeron por posición no se vuelven a leer: el texto de las
                # cuatro opciones es un bloque largo y la regla de «texto largo tras pregunta
                # cerrada» lo tomaba por un estímulo nuevo, que se colgaba de todas las preguntas
                # siguientes (Sociales: el «texto base» eran las opciones de la anterior).
                # Solo cuando las cuatro son frases de verdad: con opciones gráficas el «texto» son
                # rótulos de ejes y marcar sus bloques cambiaba el camino que arma las imágenes.
                if all(len(o["text_md"].split()) >= 3 for o in opts):
                    leido = re.sub(r"\s+", "", "".join(o["text_md"] for o in opts))
                    for o in blocks:
                        if (o is not b and b["y0"] - 2 <= o["y0"] and o["y1"] <= end + 2
                                and (LETTERS_ONLY.match(o["txt"]) or re.sub(r"\s+", "", o["txt"]) in leido)):
                            o["consumed"] = True
                continue
        if MULTI_OPT_RE.match(txt):  # "A.\t\t\tB." ⇒ las opciones son imágenes
            cur["options"] += [{"key": k, "text_md": "", "graphic": True, "y0": b["y0"], "x0": b["x0"]}
                               for k in re.findall(r"([A-H])\s*[.)]", txt)]
            cur["graphic_options"] = True
            continue
        if (m := OPT_RE.match(txt)) and (opt_x is None or abs(b["x0"] - opt_x) < 25):
            opt_x = b["x0"] if opt_x is None else opt_x
            state["opt_x"] = opt_x
            cur["options"].append({"key": m.group(1), "text_md": re.sub(r"\s+", " ", m.group(2)).strip()})
            continue
        if cur["options"]:  # continuación de la última opción, o fragmento suelto (fórmula)
            if b["x0"] > (opt_x or 0) + 60 and len(txt) < 30 and FORMULA_BIT.search(txt):
                cur.setdefault("loose", []).append((txt[:20], [b["x0"], b["y0"], b["x1"], b["y1"]]))
            else:
                absorb(cur, txt)
            continue
        caja = pymupdf.Rect(b["x0"], b["y0"], b["x1"], b["y1"])
        if re.fullmatch(r"(?:Figura|Tabla|Gráfica|Gráfico|Imagen|Mapa|Esquema)(?:\s+\d+)?", txt.strip()):
            continue  # pie de figura o tabla: suelto en el enunciado no dice nada
        if (not b.get("table") and len(txt) <= 30 and not txt.rstrip().endswith(("?", ":"))
                and any((caja & f).get_area() > 0.8 * caja.get_area() for f in figs)):
            # Rótulo dentro de una figura («Figura», «Faro superior», «Con bacteria»): ya se ve en
            # la imagen, y en el enunciado quedaba como una palabra suelta sin sentido. Solo si es
            # corto: un enunciado entero dentro de un marco dibujado también cae dentro de una
            # «figura», y ese no se toca.
            cur.setdefault("loose", []).append((txt[:20], [b["x0"], b["y0"], b["x1"], b["y1"]]))
        elif b.get("table"):
            cur["stem_parts"].append(txt)
        elif b["x0"] > (blocks[0]["x0"] if blocks else 0) + 90 and len(txt) < 30 and FORMULA_BIT.search(txt):
            cur.setdefault("loose", []).append((txt[:20], [b["x0"], b["y0"], b["x1"], b["y1"]]))
        else:
            cur["stem_parts"].append(re.sub(r"[ \t]+", " ", txt))

    for g in state["groups"]:  # figuras del estímulo compartido (mapas, caricaturas, gráficas)
        if g.get("last_page", g["page"]) != n and g["page"] != n:
            continue
        for f in figs:
            if f.y0 >= g["y0"] - 5 and f.y1 <= g["y1"] + 20:
                r = [round(v, 1) for v in f]
                if r not in g["figure_rects"]:
                    g["figure_rects"].append(r)

    for q in state["questions"]:
        # También cuando una opción quedó sin texto: su contenido es un dibujo (tablas y esquemas
        # que el PDF trae vectorizados, sin capa de texto), así que necesita imagen.
        vacias = [o for o in q["options"] if not o.get("text_md", "").strip() and not o.get("rect")]
        if q["page"] != n or not (q.get("graphic_options") or vacias):
            continue
        for o in vacias:
            o["graphic"] = True
        assign_graphic_options(page, q, figs)  # cada letra con la imagen que le corresponde
        # Segunda pasada: ya se sabe cuáles son imagen. Si dos o más hermanas lo son, una opción
        # cuyo "texto" no es una frase (corto y sin punto final) son los rótulos de su gráfica.
        if sum(1 for o in q["options"] if o.get("rect")) >= 2:
            rezagadas = [o for o in q["options"] if not o.get("rect")
                         and len(o.get("text_md", "")) < 60 and not o["text_md"].rstrip().endswith(".")]
            for o in rezagadas:
                o["graphic"], o["text_md"] = True, ""
            if rezagadas:
                q["needs_eyes"] = [f for f in q["needs_eyes"] if not f.startswith("opciones_graficas_sin_imagen")]
                assign_graphic_options(page, q, figs)

    for q in state["questions"]:
        if q["page"] != n:
            continue
        de_opcion = [pymupdf.Rect(o["rect"]) for o in q["options"] if o.get("rect")]
        for f in figs:  # figuras dentro de la región de la pregunta
            if any((f & r).get_area() > 0.8 * f.get_area() for r in de_opcion):
                continue  # ya se muestra como imagen de su opción; repetirla bajo el enunciado confunde
            if f.y0 >= q["y0"] - 5 and f.y1 <= q["y1"] + 20:
                q.setdefault("figure_rects", []).append([round(v, 1) for v in f])
        # La región debe abarcar también las imágenes (figuras y opciones gráficas), que suelen
        # quedar por debajo del último bloque de texto: si no, el recorte "ver original" se corta.
        abajo = [r[3] for r in q.get("figure_rects", [])] + [o["rect"][3] for o in q["options"] if o.get("rect")]
        if abajo:
            q["y1"] = max(q["y1"], max(abajo) + 6)
        # Cobertura: qué parte del texto crudo de la región quedó realmente capturada.
        clip = pymupdf.Rect(0, q["y0"], page.rect.width, q["y1"] + 2)
        # El texto que cae dentro de una figura o de una opción gráfica se ve en su imagen.
        imgs = [pymupdf.Rect(r) for r in q.get("figure_rects", [])] + de_opcion
        fuera = " ".join(w[4] for w in page.get_text("words", clip=clip)
                         if not any(pymupdf.Rect(w[:4]) in r for r in imgs))
        raw = set(re.findall(r"[0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{3,}", fuera))
        got = set(re.findall(r"[0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{3,}",
                             (" ".join(q["stem_parts"]) + " " + " ".join(o["text_md"] for o in q["options"]))
                             .translate(SIN_INDICES)))  # «1s²» cuenta como el «1s2» de la capa de texto
        raw -= {"Pregunta", "Cuadernillo", "preguntas", "Prueba"}
        q["coverage"] = round(len(raw & got) / len(raw), 3) if raw else 1.0


def finish(state: dict, src: dict) -> list[dict]:
    gmap: dict[int, dict] = {}
    for gi, g in enumerate(state["groups"]):
        info = {"md": "\n\n".join(g["md"]), "gid": f"g{gi}", "page": g["page"],
                "region_pt": [round(g["y0"], 1), round(g["y1"], 1)], "figure_rects": g["figure_rects"]}
        # Rango explícito del encabezado si lo hay; si no, las preguntas que siguieron al estímulo.
        nums = range(g["from"], g["to"] + 1) if g["from"] else g.get("members", [])
        for i in nums:
            gmap[i] = info
    out = []
    for q in state["questions"]:
        n = q["number"]
        q["options"] = dedupe_options(q["options"])
        trim_options(q["options"])
        eyes = sorted(set(q["needs_eyes"]))
        # Un fragmento suelto solo es un problema si NO quedó dentro de una figura recortada: si
        # cae dentro, es un rótulo de la gráfica y la estudiante lo ve en la imagen.
        cajas = [pymupdf.Rect(r) for r in q.get("figure_rects", [])] +                 [pymupdf.Rect(o["rect"]) for o in q["options"] if o.get("rect")]
        capturado = re.sub(r"\s+", "", " ".join(q["stem_parts"]) + "".join(o["text_md"] for o in q["options"]))
        for txt, r in q.get("loose", []):
            rr = pymupdf.Rect(r)
            if any(c.intersects(rr) and (c & rr).get_area() > 0.6 * rr.get_area() for c in cajas):
                continue  # rótulo dentro de una figura: se ve en la imagen
            if re.sub(r"\s+", "", txt) and re.sub(r"\s+", "", txt) in capturado:
                continue  # ese texto ya quedó recogido en el enunciado o en una opción
            eyes.append(f"fragmento_suelto:{txt!r}")
        # Tener figura no es un problema: ya se recorta y se muestra junto a la pregunta. Solo se
        # marca cuando el enunciado es tan corto que la pregunta vive dentro de la imagen.
        if q.get("figure_rects") and len(" ".join(q["stem_parts"])) < 40:
            eyes.append("enunciado_en_la_figura")
        if len(q["options"]) != (src.get("n_options") or 4):
            eyes.append(f"opciones={len(q['options'])}")
        if q.get("coverage", 1) < 0.95:  # quedó texto de la región sin capturar ⇒ mirar la página
            eyes.append(f"cobertura={q['coverage']}")
        g = gmap.get(n)
        out.append({
            "number": n, "page": q["page"],
            "group_intro_md": g["md"] if g else None,
            "group": {k: g[k] for k in ("gid", "page", "region_pt", "figure_rects")} if g else None,
            "stem_md": "\n\n".join(q["stem_parts"]).strip(),
            "options": [{k: v for k, v in o.items() if k not in ("y0", "x0")} for o in q["options"]],
            "figure_rects": q.get("figure_rects", []),
            "region_pt": [round(q["y0"], 1), round(q["y1"], 1)],
            "coverage": q.get("coverage", 1.0),
            "needs_eyes": sorted(set(eyes)),
            "verified": False,  # True solo cuando una persona (o yo, mirando la página) lo confirma
        })
    return sorted(out, key=lambda q: q["number"])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True)
    ap.add_argument("--pages")
    a = ap.parse_args()
    src = get_source(a.source)
    qp = src.get("question_pages") or [1, src["pages"]]
    pages = parse_pages(a.pages, (qp[0], qp[1]))
    doc = pymupdf.open(ROOT / src["file"])
    state: dict = {"questions": [], "groups": [], "cur": None, "group_ref": None}
    for n in pages:
        parse_page(doc[n - 1], n, state)
    qs = finish(state, src)
    dump_json(DATA / "staging" / f"{a.source}.raw.json",
              {"source_id": a.source, "method": "pymupdf-deterministico", "questions": qs})
    nums = [q["number"] for q in qs]
    expected = src.get("n_questions")
    print(f"{len(qs)} preguntas {nums[:3]}…{nums[-3:] if nums else ''} (esperadas {expected})")
    if expected and isinstance(expected, int):
        falta = sorted(set(range(1, expected + 1)) - set(nums))
        print("  faltan:", falta or "ninguna")
    need = [q["number"] for q in qs if q["needs_eyes"]]
    print(f"  requieren mirar la página: {len(need)} → {need}")


if __name__ == "__main__":
    main()
