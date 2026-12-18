"""Utilidades compartidas de extracción determinista con PyMuPDF (sin IA).

Las usan `02_parse.py` (cuadernillos de Mat/CN/LC/Sociales) y `02_parse_ingles.py`.
"""
import re

import pymupdf

HEADER_FOOTER = re.compile(r"^(Cuadernillo de preguntas|Prueba\s|Saber\s|\d{1,3}\s*$|\.\s*$)")


def table_md(page: pymupdf.Page, table) -> str:
    """Markdown de una tabla, rellenando cada celda con las palabras que caen dentro.

    Ni `to_markdown()` ni `extract()` conservan los espacios (el PDF los expresa como posición, no
    como carácter) y devuelven cosas como "Cantidadmáxima deestudiantes". Las palabras de
    `get_text("words")` sí vienen separadas, así que se reparten por celda según su posición.
    """
    words = [(pymupdf.Rect(w[:4]), w[4]) for w in page.get_text("words")]

    def celda(rect) -> str:
        if rect is None:
            return ""
        r = pymupdf.Rect(rect)
        dentro = [(round(wr.y0 / 3), wr.x0, t) for wr, t in words
                  if r.contains(pymupdf.Point((wr.x0 + wr.x1) / 2, (wr.y0 + wr.y1) / 2))]
        txt = " ".join(t for _, _, t in sorted(dentro))
        # Con subíndices y superíndices si el texto de la celda es el mismo («1s²2s²2p⁶», «P₄»).
        idx = " ".join(texto_con_indices(b) for b in page.get_text("dict", clip=r)["blocks"] if b.get("type") == 0)
        if idx != re.sub(r"[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₀₁₂₃₄₅₆₇₈₉₊₋]", "", idx) and \
                re.sub(r"[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₀₁₂₃₄₅₆₇₈₉₊₋\d+\-−\s]", "", idx) == re.sub(r"[\d+\-−\s]", "", txt):
            return idx
        return txt

    rows = [[celda(c) for c in row.cells] for row in table.rows]
    clean = [[re.sub(r"\s+", " ", c).strip().replace("|", "\\|") for c in r] for r in rows]
    clean = [r for r in clean if any(r)]
    if not clean:
        return ""
    w = max(len(r) for r in clean)
    clean = [r + [""] * (w - len(r)) for r in clean]
    head, *body = clean
    out = ["| " + " | ".join(head) + " |", "|" + "---|" * w]
    out += ["| " + " | ".join(r) + " |" for r in body]
    return "\n".join(out)


SUP = str.maketrans("0123456789+-−", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻")
SUB = str.maketrans("0123456789+-−", "₀₁₂₃₄₅₆₇₈₉₊₋₋")
SIN_INDICES = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₀₁₂₃₄₅₆₇₈₉₊₋", "0123456789+-0123456789+-")


def texto_con_indices(block: dict) -> str:
    """Texto del bloque con subíndices y superíndices (CO₂, 10³, dm²) en Unicode.

    La capa de texto los da como un tramo de letra más pequeña: sin esto, «CO₂» llegaba como
    «CO2» y «10³ = I/I₀» como «103 =». Se marca índice un tramo corto de dígitos o signos con
    letra < 80 % de la del renglón; arriba o abajo según su línea base. Lo que no tiene carácter
    Unicode (letras) se deja como está.
    """
    out = []
    for line in block["lines"]:
        spans = line["spans"]
        if not spans:
            continue
        grande = max(s["size"] for s in spans)
        base = max((s["origin"][1] for s in spans if s["size"] >= 0.95 * grande), default=None)
        partes = []
        for s in spans:
            t = s["text"]
            if (base is not None and s["size"] < 0.8 * grande and t.strip()
                    and len(t.strip()) <= 3 and re.fullmatch(r"[0-9+\-−]+", t.strip())):
                partes.append(t.strip().translate(SUP if s["origin"][1] < base - 0.5 else SUB))
            else:
                partes.append(t)
        out.append("".join(partes))
    return "\n".join(out)


def page_blocks(page: pymupdf.Page, detect_tables: bool = True) -> tuple[list[dict], list[tuple]]:
    """Bloques de texto útiles (sin encabezado/pie) y tablas como (bbox, markdown).

    `detect_tables=False` en cuadernillos sin tablas de datos (Inglés): allí el detector agrupa
    las listas de opciones en una falsa tabla y se traga los ítems.
    """
    h = page.rect.height
    tables = []
    for t in (page.find_tables().tables if detect_tables else []):
        try:
            tables.append((pymupdf.Rect(t.bbox), table_md(page, t)))
        except Exception:  # tabla mal formada: se ignora y el texto crudo queda como estaba
            pass
    blocks = []
    # Por caja y no por número de bloque: en las páginas con imágenes la numeración de "dict" y
    # la de "blocks" no coinciden y se cruzaban textos de bloques distintos.
    con_indices = {tuple(round(v, 1) for v in d["bbox"]): texto_con_indices(d)
                   for d in page.get_text("dict")["blocks"] if d.get("type") == 0}
    for b in page.get_text("blocks"):
        x0, y0, x1, y1 = b[0], b[1], b[2], b[3]
        propio = con_indices.get(tuple(round(v, 1) for v in b[:4]))
        # Solo si es el mismo texto salvo los índices; si no, se queda el original.
        if propio is None or re.sub(r"[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₀₁₂₃₄₅₆₇₈₉₊₋\d+\-−\s]", "", propio) != re.sub(r"[\d+\-−\s]", "", b[4]):
            propio = b[4]
        txt = propio.strip()
        if not txt or y0 < 0.1 * h:
            continue
        # Cerca del pie solo se descarta lo que parece pie (rótulo o número): una opción puede
        # caer ahí y perderla deja la pregunta coja.
        if (y1 > 0.94 * h and not re.match(r"^\s*([A-H]\s*[.)]|Pregunta\b)", txt)
                and (HEADER_FOOTER.match(txt) or len(txt) < 25)):
            continue
        if HEADER_FOOTER.match(txt):
            continue
        r = pymupdf.Rect(x0, y0, x1, y1)
        if any(r.intersects(tb) and (r & tb).get_area() > 0.5 * r.get_area() for tb, _ in tables):
            continue  # el contenido de la tabla lo aporta to_markdown()
        blocks.append({"x0": x0, "y0": y0, "x1": x1, "y1": y1, "txt": txt})
    for tb, md in tables:
        blocks.append({"x0": tb.x0, "y0": tb.y0, "x1": tb.x1, "y1": tb.y1, "txt": md, "table": True})
    blocks.sort(key=lambda b: (round(b["y0"]), b["x0"]))
    return blocks, tables


def figure_rects(page: pymupdf.Page, blocks: list[dict]) -> list[pymupdf.Rect]:
    """Clusters de dibujo vectorial / imágenes que no son texto: candidatos a figura."""
    rects = [pymupdf.Rect(d["rect"]) for d in page.get_drawings()]
    rects += [pymupdf.Rect(page.get_image_bbox(i)) for i in page.get_images(full=True)]
    # Los trazos diminutos (rótulos de eje convertidos a curvas) no entran en el agrupamiento, o
    # encadenarían toda la página; se añaden después, con `with_labels`, sin unir clusters.
    small = [r for r in rects if r.width <= 4 or r.height <= 4]
    rects = [r for r in rects if r.width > 4 and r.height > 4 and r.get_area() < 0.9 * page.rect.get_area()]
    clusters: list[pymupdf.Rect] = []
    for r in sorted(rects, key=lambda r: (r.y0, r.x0)):
        for i, c in enumerate(clusters):
            grown = pymupdf.Rect(c) + (-12, -12, 12, 12)
            if grown.intersects(r):
                clusters[i] = c | r
                break
        else:
            clusters.append(pymupdf.Rect(r))
    merged = True
    while merged:  # segunda pasada: unir clusters que quedaron contiguos
        merged = False
        for i in range(len(clusters)):
            for j in range(i + 1, len(clusters)):
                if (pymupdf.Rect(clusters[i]) + (-12, -12, 12, 12)).intersects(clusters[j]):
                    clusters[i] |= clusters[j]
                    del clusters[j]
                    merged = True
                    break
            if merged:
                break
    # Umbral bajo a propósito: una opción gráfica puede ser estrecha (un cilindro mide ~31 pt de
    # ancho) y exigir 40 la hacía desaparecer. El área mínima descarta viñetas e iconos sueltos.
    keep = [c for c in clusters if c.width > 22 and c.height > 22 and c.get_area() > 900]
    # Lo descartado por pequeño también puede ser rótulo: «Figura» viene como curvas, y sus letras
    # anchas forman clusters diminutos que, si no se ofrecen aquí, dejan la palabra cortada («Fig»).
    small += [c for c in clusters if c not in keep]
    return [with_labels(page, c, keep, small) for c in keep]


def with_labels(page: pymupdf.Page, rect: pymupdf.Rect, others: list, small: list,
                gap: float = 30.0) -> pymupdf.Rect:
    """Amplía el recorte para abarcar los rótulos de la figura (ejes, leyendas, nombres de puntos).

    Sin ellos, dos gráficas de igual forma y distinta escala se ven idénticas. Los rótulos pueden
    ser texto o trazos vectoriales. La caja nunca invade otro cluster, así que las opciones
    gráficas vecinas (A B / C D) no se contaminan entre sí.
    """
    out = pymupdf.Rect(rect)
    vecinos = [o for o in others if o != rect]
    # Tope absoluto de crecimiento: un rótulo está pegado al dibujo; el enunciado, más lejos.
    limite = pymupdf.Rect(rect) + (-2 * gap, -2 * gap, 2 * gap, 2 * gap)
    # Un rótulo es un renglón corto pegado al dibujo. Si su renglón se sale del tope, la palabra es
    # del enunciado que corre por encima o por debajo: tomarla dejaba en la figura renglones
    # cortados del texto que la estudiante ya lee arriba.
    words = page.get_text("words")
    renglon: dict[tuple, pymupdf.Rect] = {}
    for w in words:
        renglon[w[5], w[6]] = renglon.get((w[5], w[6]), pymupdf.Rect(w[:4])) | pymupdf.Rect(w[:4])
    cand = [(pymupdf.Rect(w[:4]), len(w[4])) for w in words if limite.contains(renglon[w[5], w[6]])] \
        + [(r, 1) for r in small]
    for _ in range(3):  # al crecer la caja pueden quedar a tiro nuevos rótulos
        grown = pymupdf.Rect(out) + (-gap, -gap, gap, gap)
        for r, ln in cand:
            if ln > 14 or out.contains(r) or not grown.intersects(r) or not limite.contains(r):
                continue
            nuevo = pymupdf.Rect(out) | r
            if any(nuevo.intersects(v) for v in vecinos):
                continue  # pisaría la figura de al lado
            out = nuevo
    return out


LETTERS_ONLY = re.compile(r"^(?:\s*[A-H]\s*[.)]\s*)+$", re.S)  # bloque que es solo las letras (Sociales 2021)


