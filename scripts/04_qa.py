"""QA + ensamblado: parse + claves oficiales + recortes + correcciones → <source>.final.json y HTML de revisión.

Falla fuerte (exit 1) si hay errores de estructura. Los avisos suben la pregunta a la cola de revisión.
Las correcciones a la transcripción van en data/staging/<source>.overrides.json (nº → campos a sustituir).

Uso: .venv\\Scripts\\python scripts\\04_qa.py --source mat_saber11_2026
     …  --approve all --except 7,12     (marca review_status=revisada)
Revisión: data/review/<source>/index.html (autocontenido, original | render).
"""
import argparse
import base64
import html
import json
import re
import sys

from common import DATA, dump_json, get_source, sha1

PRUEBA_LABEL = {"matematicas": "Matemáticas", "lectura_critica": "Lectura Crítica", "sociales": "Sociales y Ciudadanas",
                "ciencias_naturales": "Ciencias Naturales", "ingles": "Inglés"}


def escape_currency(t: str, has_override: bool) -> str:
    """En estos cuadernillos '$' siempre es moneda: se escapa para que KaTeX no lo lea como fórmula.

    El texto que sale del PDF nunca trae LaTeX (las fórmulas llegan partidas en fragmentos), así que
    se escapan todos. En una pregunta corregida a mano se respeta el LaTeX escrito en el override.
    """
    if has_override:
        return re.sub(r"(?<!\\)\$(?=\s?\d{1,3}(?:\.\d{3})+|\s\d)", r"\\$", t or "")
    return re.sub(r"(?<!\\)\$", r"\\$", t or "")


# Renglones que en el cuadernillo son una lista con rótulo en negrita («Paso 1.», «Restricción R2:»,
# «Ecuación 1.»). La capa de texto los entrega con un salto simple, que en Markdown se funde en un
# solo párrafo; aquí cada uno vuelve a su párrafo con el rótulo en negrita.
ROTULO = re.compile(r"(?m)^[ \t]*((?:Paso|Restricción|Requerimiento|Ecuación|Procedimiento|Juego|Afirmación|Hipótesis|Conclusión|"
                    r"Situación|Caso|Etapa|Fase|Experimento|Muestra|Tratamiento|Recipiente|Sustancia|Argumento|Fuente)\s+\S{1,4}?[.:])(?=\s)")


# «RESPONDE LAS PREGUNTAS 1 A 3 DE ACUERDO / CON LA SIGUIENTE INFORMACIÓN»: instrucción del
# cuadernillo, no parte del texto base. En práctica suelta (una pregunta del grupo, mezclada con
# otras) los números no corresponden a nada, y la capa de texto a veces trae solo el primer renglón.
ENCABEZADO = re.compile(r"(?is)^\s*RESPONDE\s+(?:LAS\s+PREGUNTAS|LA\s+PREGUNTA)\b[^\n]*"
                        r"(?:\n\s*(?:DE\s+ACUERDO\s+)?CON\s+(?:LA|EL)\s+SIGUIENTE[^\n]*)?\s*")


def separa_rotulos(t: str) -> str:
    # Viñetas «»»: a veces solas en su renglón y el texto en el siguiente. Como lista de Markdown,
    # cada una en su renglón; si no, quedaban todas en un mismo párrafo.
    t = re.sub(r"(?m)^[ \t]*»[ \t]*\n?", "\n- ", t)
    if len(ROTULO.findall(t)) >= 2:  # una sola mención es prosa, no una lista
        t = ROTULO.sub(lambda m: "\n**" + m.group(1) + "**", t)
    # Párrafo cortado a mitad de frase (cambio de columna o de página): «…prefiero que las» /
    # «medias y los calzones…». Si el corte cae entre minúsculas, es la misma frase.
    t = re.sub(r"(?<=[a-záéíóúüñ,;])[ \t]*\n\n(?=[a-záéíóúüñ]|\(\d+\) _)", " ", t)
    t = re.sub(r"[ \t]{2,}\n", "\n", t)  # dos espacios al final de renglón: salto forzado en Markdown
    return re.sub(r"\n{3,}", "\n\n", t).strip()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True)
    ap.add_argument("--approve", help="'all' o lista 1,2,3")
    ap.add_argument("--except", dest="exc", default="")
    a = ap.parse_args()
    src = get_source(a.source)
    st = DATA / "staging"
    raw = json.loads((st / f"{a.source}.raw.json").read_text(encoding="utf-8"))["questions"]
    keys = json.loads((st / f"{a.source}.keys.json").read_text(encoding="utf-8")) if (st / f"{a.source}.keys.json").exists() else None
    crops = json.loads((st / f"{a.source}.crops.json").read_text(encoding="utf-8")) if (st / f"{a.source}.crops.json").exists() else {}
    # Etiquetas propuestas por el asistente para las fuentes cuyo cuadernillo no publica la
    # competencia de cada ítem (Matemáticas, Sociales). No son dato oficial: `afirmacion_oficial`
    # sigue en NULL, que es lo que distingue una de otra.
    et_path = st / f"{a.source}.etiquetas.json"
    etiquetas = json.loads(et_path.read_text(encoding="utf-8"))["etiquetas"] if et_path.exists() else {}

    ov_path = st / f"{a.source}.overrides.json"
    overrides = json.loads(ov_path.read_text(encoding="utf-8")) if ov_path.exists() else {}
    prev = {}
    if (st / f"{a.source}.final.json").exists():
        prev = {str(q["number"]): q for q in json.loads((st / f"{a.source}.final.json").read_text(encoding="utf-8"))["questions"]}

    errors: list[str] = []
    out = []
    for q in raw:
        n = q["number"]
        # Un override solo de geometría (`figure_rects`, `region_pt`, opciones con solo `rect`) es
        # para 03_crops.py y no toca la transcripción; unas opciones con texto la sustituyen enteras.
        o_ov = overrides.get(str(n), {})
        texto = {k: v for k, v in o_ov.items() if not k.startswith("_") and k not in ("figure_rects", "region_pt", "region_extra", "group_figure_rects", "mask_rects")}
        if not any("text_md" in o for o in texto.get("options", [])):
            texto.pop("options", None)
        q = {**q, **texto}
        flags = list(q.get("needs_eyes", []))
        ov = bool(texto)
        if ov:
            # Una pregunta transcrita a mano ya resolvió lo que estos avisos señalaban (fórmulas
            # partidas, texto sin capturar, opciones de más o de menos).
            flags = [f for f in flags
                     if not f.startswith(("cobertura", "opciones=", "fragmento_suelto",
                                          "opciones_graficas_sin_imagen"))] + ["corregida_a_mano"]
        c = crops.get(str(n), {})
        letters = [o["key"] for o in q["options"]]
        if len(letters) < 2 or letters != list("ABCDEFGH"[: len(letters)]):
            errors.append(f"P{n}: opciones {letters}")
        if not q["stem_md"].strip():
            errors.append(f"P{n}: enunciado vacío")
        stem = escape_currency(q["stem_md"] if "stem_md" in texto else separa_rotulos(q["stem_md"]), ov)
        group_md = escape_currency(separa_rotulos(ENCABEZADO.sub("", q.get("group_intro_md") or "")), ov) or None
        options = [{"key": o["key"], "text_md": escape_currency(o.get("text_md", ""), ov),
                    "image": (c.get("option_images") or {}).get(o["key"])} for o in q["options"]]
        if any(o.get("graphic") and not opt["image"] for o, opt in zip(q["options"], options)):
            flags.append("opcion_grafica_sin_imagen")
        # Una opción sin texto y sin imagen es una opción que la estudiante no puede leer.
        vacias = [o["key"] for o in options if not o["text_md"].strip() and not o["image"]]
        if vacias:
            errors.append(f"P{n}: opciones sin texto ni imagen: {','.join(vacias)}")
        # Campo por campo: sumando toda la pregunta, cuatro opciones rotas igual (P49 de Mat, con
        # «$800.000…$» tomado por moneda) daban un total par y pasaban sin aviso. Una fórmula
        # abierta se ve como texto crudo, así que bloquea igual que una opción vacía.
        for campo, t in [("enunciado", stem), ("estímulo", group_md or "")] + [(o["key"], o["text_md"]) for o in options]:
            if t.replace("\\$", "").count("$") % 2:
                errors.append(f"P{n}: LaTeX desbalanceado en {campo}")

        clave, status, evidence, afirm = None, "pendiente", None, None
        if keys and str(n) in keys["keys"]:
            clave, status, evidence = keys["keys"][str(n)], "oficial", keys["evidence"]
            afirm = (keys.get("afirmaciones") or {}).get(str(n))
            claves_list = re.findall(r"[A-H]", clave)
            if not claves_list or not all(k in letters for k in claves_list):
                errors.append(f"P{n}: clave {clave} no está entre las opciones {letters}")
        elif keys:
            excl = {int(s) for s in a.exc.split(",") if s.strip()}
            if n in excl:
                flags.append("sin_clave_oficial")
            else:
                errors.append(f"P{n}: sin clave en la tabla oficial")

        # Banco: la tabla imprime la competencia del marco anterior; el manifiesto dice a cuál equivale.
        impresa = ((keys or {}).get("metadata") or {}).get(str(n), {}).get("competencia")
        equivale = (src.get("competencias") or {}).get(impresa)

        old = prev.get(str(n), {})
        out.append({
            "source_id": a.source, "source_ref": f"P{n}", "number": n, "page": q["page"],
            "bbox": q.get("region_pt"), "original_crop": c.get("original_crop"),
            "group_id": (q.get("group") or {}).get("gid"), "group_intro_md": group_md,
            "group_crop": c.get("group_crop"), "group_figures": c.get("group_figures", []),
            "prueba": src["prueba"], "type": q.get("type", "mcq"), "stem_md": stem,
            "figure_paths": c.get("figures", []), "options": options,
            "clave": clave, "clave_status": status, "clave_evidence": evidence,
            # El parser puede traer la etiqueta (Inglés, por la parte impresa); si no, se usa la
            # afirmación de la tabla oficial de claves (Ciencias Naturales y Lectura Crítica).
            "taxonomy_ids": q.get("taxonomy_ids")
                            or ([afirm] if afirm else [])
                            or ([etiquetas[str(n)]] if str(n) in etiquetas else [])
                            or ([equivale] if equivale else []), "afirmacion_oficial": afirm,
            "difficulty_est": None, "grado_tipico": None, "sealed": bool(src.get("sealed")),
            # El banco no trae año y numera desde 1 en cada ámbito: la página es lo que identifica el ítem.
            # Su PDF no nombra al ICFES: se atribuye así por decisión del usuario (docs/10, Q-D1).
            "attribution": f"Banco de preguntas de {PRUEBA_LABEL.get(src['prueba'], src['prueba'])} "
                           f"(procedencia sin confirmar), página {q['page']}, pregunta {n}" if src["kind"] == "banco" else
                           f"ICFES, Saber 11 {src['year']}, cuadernillo de preguntas de "
                           f"{PRUEBA_LABEL.get(src['prueba'], src['prueba'])}, pregunta {n}",
            "review_status": old.get("review_status", "staged"),
            "content_hash": sha1(a.source, re.sub(r"\s+", " ", stem), *[o["text_md"] for o in options]),
            "flags": sorted(set(flags)),
        })

    hashes = [x["content_hash"] for x in out]
    for x in out:
        if hashes.count(x["content_hash"]) > 1:
            errors.append(f"P{x['number']}: content_hash duplicado")

    if a.approve:
        if errors:
            print("NO se aprueba: hay errores")
            [print(" ", e) for e in errors]
            sys.exit(1)
        excl = {int(s) for s in a.exc.split(",") if s.strip()}
        sel = {x["number"] for x in out} if a.approve == "all" else {int(s) for s in a.approve.split(",")}
        for x in out:
            if x["number"] in sel - excl:
                x["review_status"] = "revisada"

    out.sort(key=lambda x: x["number"])
    dump_json(st / f"{a.source}.final.json", {"source_id": a.source, "questions": out})
    write_review_html(a.source, out)
    flagged = [x for x in out if x["flags"]]
    print(f"{len(out)} preguntas · con aviso: {len(flagged)} · aprobadas: {sum(x['review_status'] == 'revisada' for x in out)}")
    for x in flagged:
        print(f"  P{x['number']}: {', '.join(x['flags'])}")
    if errors:
        print("ERRORES:")
        [print(" ", e) for e in errors]
        sys.exit(1)


def write_review_html(source: str, qs: list[dict]) -> None:
    rdir = DATA / "review" / source
    rdir.mkdir(parents=True, exist_ok=True)

    def img(path: str) -> str:  # autocontenido: las imágenes van en base64
        return "data:image/webp;base64," + base64.b64encode((DATA / "figures" / path).read_bytes()).decode()

    cards = []
    for q in qs:
        orig = f'<img src="{img(q["original_crop"])}">' if q["original_crop"] else "<i>sin recorte</i>"
        if q.get("group_crop"):
            orig = f'<details><summary>Estímulo compartido</summary><img src="{img(q["group_crop"])}"></details>' + orig
        figs = "".join(f'<img class="fig" src="{img(p)}">' for p in q["figure_paths"] + q.get("group_figures", []))
        opts = "".join(f'<li{" class=ok" if o["key"] == q["clave"] else ""}><b>{o["key"]}.</b> '
                       f'<span class="md">{html.escape(o["text_md"])}</span>'
                       + (f'<img class="fig" src="{img(o["image"])}">' if o["image"] else "") + "</li>" for o in q["options"])
        intro = f'<details><summary>Texto base</summary><div class="md">{html.escape(q["group_intro_md"])}</div></details>' if q.get("group_intro_md") else ""
        flags = f'<p class="flags">⚠ {html.escape(", ".join(q["flags"]))}</p>' if q["flags"] else ""
        cards.append(f'<section id="q{q["number"]}"><h3>P{q["number"]} · pág. {q["page"]} · clave {q["clave"]} '
                     f'({q["clave_status"]}) · {", ".join(q["taxonomy_ids"]) or "sin etiqueta"}</h3>{flags}'
                     f'<div class="row"><div class="col">{orig}</div>'
                     f'<div class="col">{intro}<div class="md">{html.escape(q["stem_md"])}</div>{figs}'
                     f'<ol type="A">{opts}</ol></div></div></section>')
    nav = " ".join(f'<a href="#q{q["number"]}"{" class=w" if q["flags"] else ""}>{q["number"]}</a>' for q in qs)
    page = ("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
            "<title>Revisión</title>"
            "<link rel=stylesheet href='https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.9/katex.min.css'>"
            "<script src='https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.9/katex.min.js'></script>"
            "<script src='https://cdnjs.cloudflare.com/ajax/libs/marked/4.3.0/marked.min.js'></script>"
            "<style>body{font:15px system-ui;margin:12px;max-width:1300px}section{border:1px solid #ccc;border-radius:8px;margin:14px 0;padding:10px}"
            ".row{display:flex;gap:16px;flex-wrap:wrap}.col{flex:1 1 420px;min-width:0}.col img{max-width:100%}"
            "img.fig{max-width:70%;display:block;margin:6px 0}li.ok{background:#e7f6e7}.flags{color:#b45309;margin:4px 0}"
            "nav a{display:inline-block;padding:2px 6px;margin:1px;border:1px solid #ccc;border-radius:4px;text-decoration:none;color:#333}"
            "nav a.w{background:#fde68a}table{border-collapse:collapse}td,th{border:1px solid #999;padding:2px 6px}"
            "details{margin:4px 0}summary{cursor:pointer;color:#555}</style>"
            f"<h2>{html.escape(source)} — original (izq.) vs. render (der.). Verde = clave oficial</h2>"
            f"<nav>{nav}</nav>" + "".join(cards) +
            # Igual que la app (remark-math): las fórmulas se apartan ANTES del Markdown. Si marked
            # actúa primero, convierte «\$» en «$» y «\,» en «,», y la revisión muestra fallos
            # que en la app no existen (y oculta los que sí).
            "<script>document.querySelectorAll('.md').forEach(e=>{const m=[];"
            r"const t=e.textContent.replace(/\$\$([\s\S]+?)\$\$|(?<!\\)\$((?:\\.|[^$\\])+?)\$/g,(s,d,i)=>"
            "{m.push(katex.renderToString(d??i,{displayMode:!!d,throwOnError:false}));return '@@M'+(m.length-1)+'@@'});"
            r"e.innerHTML=marked.parse(t).replace(/@@M(\d+)@@/g,(s,k)=>m[k])})</script>")
    (rdir / "index.html").write_text(page, encoding="utf-8")


if __name__ == "__main__":
    main()
