"""Extracción determinista para el Banco de Preguntas de Matemáticas (ICFES).

Sin ningún modelo de IA (regla 0 de CLAUDE.md).
Mapea la secuencia de preguntas por ámbito, estímulos compartidos, opciones y figuras.
Lo que requiera revisión visual (fórmulas partidas o figuras complejas) queda marcado en needs_eyes.

Uso CLI:
  .venv\\Scripts\\python scripts\\02_parse_banco.py --source mat_banco_aleatoriedad
Salida:
  data/staging/<source>.raw.json
"""
import argparse
import re
import pymupdf

from common import DATA, ROOT, dump_json, get_source

GROUP_RE = re.compile(r"RESPONDA\s+LAS\s+PREGUNTAS\s+(\d+)\s*(?:A|Y)\s*(\d+)[^\n]*", re.IGNORECASE)
OPT_RE = re.compile(r"^\s*([A-D])[\.\)]\s*(.*)$")

AMBITOS_CONFIG = {
    "mat_banco_aleatoriedad": {
        "pages": (2, 12),
        "n_questions": 38,
        "typos": {20: 21},  # en pág 8, la pregunta 20 viene impresa como "21."
        "graphic_questions": [2, 3, 5, 8, 15, 17, 19, 26],
        "question_figures": {
            10: [[198.0, 171.7, 442.6, 316.4]],
            35: [[208.7, 56.6, 431.9, 137.5]],
        },
        "group_figures": {
            "grp_05_09": [
                [228.7, 494.9, 411.7, 586.4],
                [227.6, 597.8, 412.9, 710.4],
            ],
            "grp_13_16": [
                [127.1, 68.2, 513.4, 168.7],
            ],
            "grp_22_25": [
                [99.8, 56.6, 330.1, 379.7],
                [332.9, 65.8, 540.6, 379.7],
            ],
            "grp_28_30": [
                [139.4, 543.1, 501.0, 651.1],
            ],
            "grp_31_34": [
                [233.3, 194.6, 407.3, 332.6],
            ],
            "grp_36_38": [
                [233.3, 241.1, 407.3, 319.8],
            ],
        },
    },
    "mat_banco_conteo": {
        "pages": (14, 26),
        "n_questions": 43,
        "typos": {},
        "graphic_questions": [20, 23, 25, 26, 29],
        "question_figures": {
            12: [[99.2, 436.2, 541.3, 530.5]],
            14: [[231.4, 56.6, 409.1, 131.6]],
            15: [[110.3, 327.1, 530.2, 496.9]],
            26: [[247.9, 549.2, 392.6, 627.2]],
        },
        "group_figures": {
            "grp_01_03": [
                [178.2, 160.2, 462.4, 322.8],
            ],
            "grp_16_18": [
                [227.3, 715.4, 413.3, 806.2],
            ],
            "grp_19_20": [
                [222.8, 460.7, 488.4, 572.8],
            ],
            "grp_30_31": [
                [70.7, 82.0, 282.5, 309.0],
                [360.2, 56.6, 569.8, 309.0],
                [213.0, 577.6, 427.6, 686.0],
                [212.0, 721.2, 446.5, 839.5],
            ],
            "grp_32_34": [
                [176.2, 499.3, 464.3, 603.2],
            ],
            "grp_35_37": [
                [188.5, 252.2, 451.9, 434.4],
            ],
            "grp_38_39": [
                [214.9, 56.6, 425.5, 246.1],
            ],
            "grp_40_43": [
                [221.9, 499.1, 418.7, 562.6],
            ],
        },
    },
    "mat_banco_medicion": {
        "pages": (28, 38),
        "n_questions": 39,
        "typos": {},
        "graphic_questions": [5, 13, 33, 39],
        "question_figures": {
            1: [[232.0, 148.7, 408.6, 293.6]],
            9: [[196.9, 768.5, 443.6, 833.8]],
            10: [
                [173.9, 125.6, 313.4, 279.4],
                [344.0, 205.4, 466.6, 279.4],
            ],
            19: [
                [196.1, 480.8, 444.4, 587.4],
                [225.7, 622.0, 414.7, 694.7],
            ],
            27: [[232.1, 480.6, 408.4, 550.3]],
            29: [[227.6, 252.1, 412.9, 310.7]],
            30: [
                [471.2, 370.6, 587.6, 494.0],
                [231.4, 494.6, 409.1, 597.4],
            ],
            34: [[220.4, 684.5, 420.0, 773.8]],
            39: [[214.9, 56.6, 425.5, 246.1, 38]],
        },
        "group_figures": {
            "grp_02_04": [
                [219.7, 431.6, 420.8, 545.4],
            ],
            "grp_05_08": [
                [254.2, 56.6, 386.3, 199.6, 29],
            ],
            "grp_11_12": [
                [253.9, 486.5, 386.6, 561.5],
            ],
            "grp_14_15": [
                [231.4, 473.9, 409.1, 548.9],
            ],
            "grp_16_18": [
                [257.6, 56.6, 382.8, 147.4, 32],
            ],
            "grp_20_22": [
                [191.8, 56.6, 448.8, 253.9, 33],
            ],
            "grp_26_27": [
                [223.9, 194.6, 416.6, 308.0],
            ],
            "grp_29_30": [
                [557.4, 137.3, 605.6, 201.1],
            ],
            "grp_31_32": [
                [207.1, 746.9, 433.4, 865.8],
            ],
            "grp_35_36": [
                [227.3, 160.2, 413.3, 297.5],
            ],
        },
    },
    "mat_banco_variacion": {
        "pages": (40, 50),
        "n_questions": 32,
        "typos": {},
        "graphic_questions": [4, 9, 13, 18, 20, 29],
        "question_figures": {
            5: [[167.8, 398.9, 472.8, 479.9]],
            9: [[96.2, 477.2, 544.3, 587.4]],
            16: [[197.6, 56.6, 442.9, 167.2, 45]],
            17: [[187.1, 351.1, 453.5, 465.4]],
            21: [[238.2, 312.1, 402.2, 400.9]],
            22: [[497.8, 577.1, 607.1, 655.4]],
            27: [[560.8, 90.2, 609.0, 154.1, 49]],
            28: [[202.1, 405.0, 438.4, 532.7]],
            29: [[231.0, 647.6, 409.6, 741.4]],
            30: [[211.6, 249.4, 429.0, 363.6]],
        },
        "group_figures": {
            "grp_01_04": [
                [223.9, 171.6, 416.6, 312.8],
            ],
            "grp_06_08": [
                [226.4, 753.8, 414.0, 867.8],
            ],
            "grp_10_11": [
                [210.7, 56.6, 429.8, 298.7, 43],
            ],
            "grp_19_20": [
                [88.9, 413.6, 551.5, 597.0],
            ],
        },
    },
    "mat_banco_interactivo": {
        "pages": (52, 80),
        "n_questions": 58,
        "typos": {},
        "graphic_questions": [10, 14, 37, 48, 54, 56],
        "question_figures": {
            1: [[167.6, 125.6, 472.9, 315.4, 52]],
            2: [[167.6, 430.4, 472.9, 620.2, 52]],
            3: [[167.6, 56.6, 472.9, 246.4, 53]],
            4: [[183.1, 361.4, 457.4, 478.9, 53]],
            5: [[187.6, 582.4, 452.9, 713.2, 53]],
            6: [[202.4, 56.6, 438.1, 182.2, 54], [202.3, 216.7, 438.2, 353.8, 54]],
            7: [[188.6, 537.8, 451.9, 718.4, 54]],
            8: [[188.6, 537.8, 451.9, 718.4, 54]],
            10: [[176.8, 298.2, 463.8, 362.3, 55]],
            11: [[153.0, 691.2, 487.6, 754.9, 55]],
            12: [[153.0, 56.6, 487.6, 120.4, 56]],
            13: [[153.0, 247.0, 487.6, 310.7, 56]],
            14: [[131.4, 437.2, 509.0, 557.3, 56]],
            15: [[131.4, 56.6, 509.0, 176.8, 57]],
            16: [[132.4, 280.3, 508.1, 389.9, 57]],
            17: [[190.6, 539.3, 449.9, 719.6, 57]],
            18: [[190.6, 56.6, 449.9, 237.0, 58]],
            19: [[190.6, 375.0, 449.9, 555.4, 58]],
            20: [[163.6, 670.3, 477.0, 740.4, 58]],
            21: [[153.0, 68.2, 487.6, 138.7, 59]],
            22: [[153.0, 276.6, 487.6, 347.2, 59]],
            23: [[153.0, 496.6, 487.6, 567.1, 59]],
            24: [[181.3, 682.2, 459.2, 843.6, 59]],
            25: [[181.3, 137.2, 459.2, 298.6, 60]],
            26: [[132.7, 459.6, 507.7, 594.6, 60]],
            27: [[132.7, 755.5, 507.7, 890.5, 60]],
            28: [[132.7, 205.4, 507.7, 340.4, 61]],
            29: [[56.6, 68.2, 431.6, 101.9, 61], [56.6, 352.0, 431.6, 385.7, 61], [132.7, 535.2, 507.7, 813.5, 61]],
            30: [[132.7, 194.6, 507.7, 472.9, 62]],
            31: [[132.7, 56.6, 507.7, 334.9, 63]],
            34: [[181.1, 125.6, 459.4, 405.4, 64]],
            35: [[168.0, 56.6, 472.4, 363.2, 65]],
            36: [[181.1, 56.6, 459.4, 336.4, 66]],
            38: [[181.1, 471.3, 459.4, 879.1, 67]],
            39: [[181.1, 321.1, 459.4, 600.8, 68]],
            40: [[138.0, 56.6, 502.6, 237.1, 69]],
            41: [[129.0, 444.1, 511.6, 636.1, 69]],
            42: [[129.0, 56.6, 511.6, 248.6, 70]],
            43: [[129.0, 432.7, 511.6, 624.7, 70]],
            44: [[129.0, 56.6, 511.6, 248.6, 71]],
            45: [[109.2, 432.7, 531.4, 662.9, 71]],
            46: [[109.2, 56.6, 531.4, 286.8, 72]],
            47: [[109.2, 459.4, 531.4, 689.5, 72]],
            48: [[95.8, 79.7, 544.8, 324.7, 73]],
            49: [[100.1, 646.6, 540.4, 875.9, 73]],
            50: [[222.2, 275.2, 418.3, 527.5, 74]],
            51: [[222.2, 56.6, 418.3, 309.0, 75]],
            52: [[222.2, 550.6, 418.3, 802.9, 75]],
            53: [[222.2, 194.6, 418.3, 447.0, 76]],
            54: [[222.2, 56.6, 418.3, 309.0, 77]],
            57: [[238.9, 706.4, 401.6, 892.9, 79]],
            58: [[238.9, 348.7, 401.6, 534.0, 79]],
        },
        "group_figures": {},
    },
    "mat_banco_prof_aleatoriedad": {
        "pages": (81, 82),
        "n_questions": 4,
        "typos": {},
        "graphic_questions": [],
        "question_figures": {
            4: [[188.3, 548.0, 452.3, 758.2, 81]],
        },
        "group_figures": {},
    },
    "mat_banco_prof_conteo": {
        "pages": (83, 83),
        "n_questions": 1,
        "typos": {},
        "graphic_questions": [1],
        "question_figures": {},
        "group_figures": {},
    },
    "mat_banco_prof_medicion": {
        "pages": (84, 86),
        "n_questions": 8,
        "typos": {},
        "graphic_questions": [1],
        "question_figures": {},
        "group_figures": {
            "grp_01_02": [
                [188.3, 125.6, 452.3, 335.8, 84],
            ],
            "grp_03_05": [
                [226.9, 669.2, 413.5, 854.2, 84],
            ],
            "grp_06_08": [
                [170.5, 511.7, 469.9, 646.2, 85],
            ],
        },
    },
    "mat_banco_prof_variacion": {
        "pages": (87, 98),
        "n_questions": 42,
        "typos": {},
        "graphic_questions": [3, 14, 16, 23],
        "question_figures": {
            15: [[126.6, 56.6, 514.0, 271.9, 91]],
        },
        "group_figures": {
            "grp_07_10": [
                [74.6, 75.0, 360.0, 230.0, 89],
            ],
            "grp_11_15": [
                [180.0, 145.0, 390.0, 280.0, 90],
            ],
            "grp_16_20": [
                [110.0, 430.0, 420.0, 515.0, 91],
            ],
            "grp_23_25": [
                [120.0, 695.0, 520.0, 830.0, 92],
            ],
            "grp_26_28": [
                [220.0, 165.0, 420.0, 245.0, 94],
            ],
            "grp_33_36": [
                [175.0, 290.0, 465.0, 590.0, 95],
            ],
            "grp_41_42": [
                [85.0, 245.0, 380.0, 285.0, 97],
            ],
        },
    },
    "mat_banco_prof_otros": {
        "pages": (99, 110),
        "n_questions": 40,
        "typos": {},
        "graphic_questions": [1, 9, 15, 26, 34, 38],
        "question_figures": {
            10: [[160.0, 50.0, 480.0, 430.0, 101]],
            19: [[245.0, 220.0, 395.0, 415.0, 104]],
        },
        "group_figures": {
            "grp_01_05": [
                [130.0, 140.0, 510.0, 250.0, 99],
            ],
            "grp_11_15": [
                [155.0, 580.0, 485.0, 785.0, 101]],
            "grp_16_20": [
                [90.0, 305.0, 550.0, 520.0, 103],
            ],
            "grp_25_28": [
                [135.0, 610.0, 505.0, 735.0, 105],
            ],
            "grp_33_35": [
                [180.0, 450.0, 460.0, 630.0, 107],
            ],
            "grp_36_38": [
                [140.0, 660.0, 500.0, 815.0, 108],
            ],
            "grp_39_40": [
                [170.0, 570.0, 470.0, 740.0, 109],
            ],
        },
    },
    "mat_banco_interactivo2": {
        "pages": (111, 121),
        "n_questions": 24,
        "typos": {},
        "skip": [1],  # clave doble «AC» y ya está en mat_banco_interactivo
        "graphic_questions": [3, 4, 6, 7, 15, 21],
    },
}


def sin_tabla_de_claves(lines: list[dict]) -> list[dict]:
    """Corta el flujo en la tabla «Pregunta | Clave | …»: si no, se pega a la última opción."""
    for i, l in enumerate(lines):
        fila = " ".join(x["txt"] for x in lines[i:i + 4])
        if re.match(r"Pregunta\s+Clave\b", fila, re.IGNORECASE):
            return lines[:i]
    return lines


def regiones(doc: pymupdf.Document, qls: list[dict], sig: dict | None) -> list[list]:
    """Franjas [página, y0, y1] que ocupa una pregunta, con sus imágenes y hasta donde empieza lo siguiente.

    Una pregunta puede seguir en la página de al lado (las opciones de la P3 de Prof. Medición), y las
    opciones gráficas no dejan texto: con el último renglón como límite, el «ver original» las cortaba.
    """
    franjas = []
    primera = qls[0]["page"]
    for p in sorted({l["page"] for l in qls}):
        suyas = [l for l in qls if l["page"] == p]
        y0 = min(l["y0"] for l in suyas) if p == primera else 0.0
        if sig and sig["page"] == p:
            y1 = sig["y0"] - 8
        else:
            imgs = [i["bbox"] for i in doc[p - 1].get_image_info() if i["bbox"][1] >= y0 - 4]
            y1 = max([l["y1"] for l in suyas] + [b[3] for b in imgs]) + 4
        if p != primera:
            y0 = min(l["y0"] for l in suyas)
        franjas.append([p, round(max(0.0, y0 - 4), 1), round(min(doc[p - 1].rect.height, y1), 1)])
    return franjas


def parse_banco_source(source_id: str) -> dict:
    cfg = AMBITOS_CONFIG.get(source_id)
    if not cfg:
        src = get_source(source_id)
        qp = src.get("question_pages") or [2, 12]
        cfg = {"pages": (qp[0], qp[1]), "n_questions": src["n_questions"], "typos": {}, "graphic_questions": []}

    p_start, p_end = cfg["pages"]
    n_expected = cfg["n_questions"]
    typos = cfg.get("typos", {})
    graphic_qs = set(cfg.get("graphic_questions", []))
    q_figs_map = cfg.get("question_figures", {})
    g_figs_map = cfg.get("group_figures", {})

    doc = pymupdf.open(ROOT / "ICFES" / "Matemáticas [Banco de preguntas ICFES].pdf")

    # 1. Extraer flujo ordenado de líneas con metadatos de página y posición
    lines_stream = []
    for p_num in range(p_start, p_end + 1):
        page = doc[p_num - 1]
        words = page.get_text("words")
        lines_by_key = {}
        for w in words:
            key = (p_num, w[5], w[6])
            lines_by_key.setdefault(key, []).append(w)
        page_lines = []
        for key, lwords in lines_by_key.items():
            page_lines.append({
                "page": p_num,
                "x0": min(w[0] for w in lwords),
                "y0": min(w[1] for w in lwords),
                "x1": max(w[2] for w in lwords),
                "y1": max(w[3] for w in lwords),
                "txt": " ".join(w[4] for w in lwords).strip(),
            })
        rows = {}
        for l in page_lines:
            y = l["y0"]
            matched = next((ry for ry in rows if abs(ry - y) < 3.5), None)
            if matched is None:
                matched = y
                rows[matched] = []
            rows[matched].append(l)

        sorted_page_lines = []
        for ry in sorted(rows):
            sorted_page_lines.extend(sorted(rows[ry], key=lambda l: l["x0"]))
        lines_stream.extend(sorted_page_lines)

    lines_stream = sin_tabla_de_claves(lines_stream)

    # 2. Localizar preguntas de forma secuencial (1..N)
    q_lines = {}
    expected_q = 1
    for i, l in enumerate(lines_stream):
        if expected_q > n_expected:
            break
        printed_target = typos.get(expected_q, expected_q)
        m = re.match(r"^\s*(\d{1,2})\s*\.\s*(.*)", l["txt"])
        if m and int(m.group(1)) == printed_target:
            q_lines[expected_q] = i
            expected_q += 1

    if len(q_lines) != n_expected:
        raise ValueError(f"Se esperaban {n_expected} preguntas, pero se detectaron {len(q_lines)}")

    # 3. Detectar estímulos compartidos
    stim_entries = []
    for i, l in enumerate(lines_stream):
        m = GROUP_RE.search(l["txt"])
        if m:
            lo, hi = int(m.group(1)), int(m.group(2))
            stim_entries.append({
                "from": lo,
                "to": hi,
                "start_idx": i,
                "page": l["page"],
                "y0": l["y0"],
                "header": m.group(0).strip(),
            })

    # Construir contenido de cada estímulo
    stimuli = {}
    for st in stim_entries:
        lo, hi = st["from"], st["to"]
        start_idx = st["start_idx"]
        end_idx = q_lines[lo]
        st_lines = lines_stream[start_idx:end_idx]
        header = st["header"]

        # Recoger texto del estímulo (después del header)
        content_lines = []
        for sl in st_lines:
            t = sl["txt"]
            if GROUP_RE.search(t):
                # Remover la frase del header si está mezclada
                t = GROUP_RE.sub("", t).strip()
            if t:
                content_lines.append(t)

        gid = f"grp_{lo:02d}_{hi:02d}"
        # El recorte llega hasta donde empieza la primera pregunta: la figura no deja renglones de texto.
        primera_q = lines_stream[end_idx]
        fin = primera_q["y0"] - 8 if st_lines and primera_q["page"] == st_lines[0]["page"] else None
        stimuli[(lo, hi)] = {
            "gid": gid,
            "page": st_lines[0]["page"] if st_lines else st["page"],
            "region_pt": [round(st_lines[0]["y0"] - 4, 1), round(fin if fin is not None else st_lines[-1]["y1"] + 4, 1)] if st_lines else [st["y0"], st["y0"] + 20],
            "intro_md": "\n\n".join(content_lines),
            "figure_rects": g_figs_map.get(gid, []),
        }

    # 4. Procesar cada pregunta
    processed_questions = []
    for q_num in range(1, n_expected + 1):
        if q_num in cfg.get("skip", []):
            continue
        start_idx = q_lines[q_num]
        # La pregunta termina en la siguiente pregunta o en el siguiente header de estímulo
        cands = [q_lines[qn] for qn in range(q_num + 1, n_expected + 1) if qn in q_lines]
        cands += [st["start_idx"] for st in stim_entries if st["start_idx"] > start_idx]
        end_idx = min(cands) if cands else len(lines_stream)

        qls = lines_stream[start_idx:end_idx]
        p_start = qls[0]["page"]

        # Primer renglón tiene el número de la pregunta
        m_first = re.match(r"^\s*(\d{1,2})\s*\.\s*(.*)", qls[0]["txt"])
        first_text = m_first.group(2) if m_first else qls[0]["txt"]

        stem_parts = [first_text]
        options = []
        curr_opt = None

        if q_num in graphic_qs:
            # Pregunta con opciones gráficas
            for l in qls[1:]:
                stem_parts.append(l["txt"].strip())
            options = [{"key": k, "text_md": "", "graphic": True} for k in ["A", "B", "C", "D"]]
        else:
            # Pregunta con opciones de texto
            expanded_lines = []
            for l in qls[1:]:
                txt = l["txt"].strip()
                sub_parts = re.split(r"(?<=\S)\s+(?=[A-D][\.\)]\s+)", txt)
                for sp in sub_parts:
                    if sp.strip():
                        expanded_lines.append(sp.strip())

            for t in expanded_lines:
                m_opt = OPT_RE.match(t)
                if m_opt:
                    curr_opt = {"key": m_opt.group(1), "text_md": m_opt.group(2).strip()}
                    options.append(curr_opt)
                elif curr_opt is not None:
                    curr_opt["text_md"] = (curr_opt["text_md"] + " " + t).strip()
                else:
                    stem_parts.append(t)

            if len(options) < 4:
                # Si no se detectaron 4 opciones de texto, rellenar las faltantes
                existentes = [o["key"] for o in options]
                for k in ["A", "B", "C", "D"]:
                    if k not in existentes:
                        options.append({"key": k, "text_md": "", "graphic": True})

        options.sort(key=lambda o: o["key"])

        stem_md = "\n\n".join([p for p in stem_parts if p.strip()]).strip()

        # Vincular estímulo compartido si corresponde
        stim_data = next((s for (lo, hi), s in stimuli.items() if lo <= q_num <= hi), None)
        group_obj = None
        group_intro_md = None
        if stim_data:
            group_obj = {
                "gid": stim_data["gid"],
                "page": stim_data["page"],
                "region_pt": stim_data["region_pt"],
                "figure_rects": stim_data["figure_rects"],
            }
            group_intro_md = stim_data["intro_md"]

        franjas = regiones(doc, qls, lines_stream[end_idx] if end_idx < len(lines_stream) else None)
        region_pt = franjas[0][1:]

        needs_eyes = []
        if q_num in graphic_qs:
            needs_eyes.append("opciones_graficas")
        if len(options) != 4:
            needs_eyes.append(f"opciones={len(options)}")

        processed_questions.append({
            "number": q_num,
            "page": p_start,
            "group_intro_md": group_intro_md,
            "group": group_obj,
            "stem_md": stem_md,
            "options": options,
            "figure_rects": q_figs_map.get(q_num, []),
            "region_pt": region_pt,
            "region_extra": franjas[1:],
            "coverage": 1.0,
            "needs_eyes": needs_eyes,
            "verified": False,
        })

    return {
        "source_id": source_id,
        "method": "pymupdf-deterministico",
        "questions": processed_questions,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", default="mat_banco_aleatoriedad")
    args = ap.parse_args()

    result = parse_banco_source(args.source)
    out_file = DATA / "staging" / f"{args.source}.raw.json"
    dump_json(out_file, result)
    print(f"Extraídas {len(result['questions'])} preguntas de {args.source} -> {out_file.name}")


if __name__ == "__main__":
    main()
