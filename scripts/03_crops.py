"""Recortes a WebP: "ver original" de cada pregunta y sus figuras. Determinista (PyMuPDF + Pillow).

Las coordenadas vienen de `02_parse.py` (capa de texto y dibujo vectorial del PDF), no de un modelo.
Uso: .venv\\Scripts\\python scripts\\03_crops.py --source mat_saber11_2026
Salida: data/figures/<source>/*.webp y data/staging/<source>.crops.json
"""
import argparse
import json

import pymupdf
from PIL import Image

from common import DATA, ROOT, dump_json, get_source

DPI = 200
PAD = 6  # puntos de margen para no cortar rótulos ni ejes


def save(page: pymupdf.Page, rect: pymupdf.Rect, path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pix = page.get_pixmap(dpi=DPI, clip=rect)
    if pix.width > 1200:
        pix = page.get_pixmap(dpi=round(DPI * 1200 / pix.width), clip=rect)
    pix.pil_save(path, format="WEBP", quality=85)


def apilar(path, extra) -> None:
    """Añade debajo de `path` las franjas de las páginas siguientes (pregunta partida entre dos páginas)."""
    partes = [path] + extra
    ims = [Image.open(p).convert("RGB") for p in partes]
    hoja = Image.new("RGB", (max(i.width for i in ims), sum(i.height for i in ims)), "white")
    y = 0
    for im in ims:
        hoja.paste(im, (0, y))
        y += im.height
    hoja.save(path, format="WEBP", quality=85)
    for p in extra:
        p.unlink()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True)
    a = ap.parse_args()
    src = get_source(a.source)
    raw = json.loads((DATA / "staging" / f"{a.source}.raw.json").read_text(encoding="utf-8"))["questions"]
    doc = pymupdf.open(ROOT / src["file"])
    out_dir = DATA / "figures" / a.source
    result: dict[str, dict] = {}
    # La geometría también se corrige a mano, mirando la página: `figure_rects` y `region_pt`
    # sustituyen a los del parser, y `"rect": null` en una opción le quita una imagen mal asignada.
    ov_path = DATA / "staging" / f"{a.source}.overrides.json"
    overrides = json.loads(ov_path.read_text(encoding="utf-8")) if ov_path.exists() else {}

    # `group_figure_rects` en el override de cualquier pregunta del estímulo vale para todo el grupo:
    # una infografía que es imagen no tiene capa de texto y el parser no la ve como figura.
    gov = {q["group"]["gid"]: overrides[str(q["number"])]["group_figure_rects"] for q in raw
           if q.get("group") and "group_figure_rects" in overrides.get(str(q["number"]), {})}

    for q in raw:
        ov = overrides.get(str(q["number"]), {})
        if q.get("group") and q["group"]["gid"] in gov:
            q = {**q, "group": {**q["group"], "figure_rects": gov[q["group"]["gid"]]}}
        q = {**q, **{k: ov[k] for k in ("figure_rects", "region_pt") if k in ov}}
        geo = {o["key"]: o for o in ov.get("options", [])}
        q["options"] = [{**o, **geo.get(o["key"], {})} for o in q["options"]]
        n, page = q["number"], doc[q["page"] - 1]
        y0, y1 = q["region_pt"]
        name = f"q{n:02d}_orig.webp"
        save(page, pymupdf.Rect(0, max(0, y0 - PAD), page.rect.width, min(page.rect.height, y1 + PAD)), out_dir / name)
        extra = []
        for k, (p2, e0, e1) in enumerate(ov.get("region_extra", q.get("region_extra", []))):
            pag2, tmp = doc[p2 - 1], out_dir / f"q{n:02d}_orig_extra{k}.webp"
            save(pag2, pymupdf.Rect(0, max(0, e0 - PAD), pag2.rect.width, min(pag2.rect.height, e1 + PAD)), tmp)
            extra.append(tmp)
        if extra:
            apilar(out_dir / name, extra)
        # `mask_rects`: texto del enunciado que solapa la caja de la figura y no se puede dejar fuera con
        # un rectángulo. Se tapa solo en los recortes de figura: el «ver original» ya se guardó arriba.
        for r in ov.get("mask_rects", []):  # quinto valor opcional: la página, como en las figuras
            (doc[r[4] - 1] if len(r) == 5 else page).draw_rect(pymupdf.Rect(*r[:4]), color=None, fill=(1, 1, 1))
        figs = []
        for i, item in enumerate(q.get("figure_rects", [])):
            if len(item) == 5:
                r, fpage = item[:4], doc[item[4] - 1]
            else:
                r, fpage = item, page
            fname = f"q{n:02d}_f{i}.webp"
            save(fpage, pymupdf.Rect(*r) + (-PAD, -PAD, PAD, PAD), out_dir / fname)
            figs.append(f"{a.source}/{fname}")
        opt_imgs = {}
        for o in q["options"]:  # opciones que son imágenes (A B / C D en rejilla)
            if r := o.get("rect"):
                oname = f"q{n:02d}_opt{o['key']}.webp"
                opage = doc[o.get("page", q["page"]) - 1]
                save(opage, pymupdf.Rect(*r) + (-PAD, -PAD, PAD, PAD), out_dir / oname)
                opt_imgs[o["key"]] = f"{a.source}/{oname}"
        gfigs, gcrop = [], None
        if g := q.get("group"):  # estímulo compartido: su recorte y sus figuras (mapa, caricatura, gráfica)
            gpage = doc[g["page"] - 1]
            gy0, gy1 = g["region_pt"]
            gname = f"{g['gid']}_orig.webp"
            # Se recorta siempre, aunque el archivo exista: el id gN es la posición del estímulo en
            # el cuadernillo y cambia si el parser encuentra uno más o uno menos. Saltarse los que
            # ya existían dejó estímulos con la imagen de otro (LC P4-P5 con la infografía de la P6).
            if gy1 > gy0:  # sin región no hay recorte del estímulo (Inglés: el texto va en group_intro_md)
                save(gpage, pymupdf.Rect(0, max(0, gy0 - PAD), gpage.rect.width,
                                         min(gpage.rect.height, gy1 + PAD)), out_dir / gname)
                gcrop = f"{a.source}/{gname}"
            for i, item in enumerate(g["figure_rects"]):
                if len(item) == 5:
                    r, fpage_num = item[:4], item[4]
                    fpage = doc[fpage_num - 1]
                else:
                    r, fpage_num = item, g["page"]
                    fpage = gpage
                fname = f"{g['gid']}_f{i}_p{fpage_num}.webp"
                save(fpage, pymupdf.Rect(*r) + (-PAD, -PAD, PAD, PAD), out_dir / fname)
                gfigs.append(f"{a.source}/{fname}")
        result[str(n)] = {"original_crop": f"{a.source}/{name}", "figures": figs,
                          "option_images": opt_imgs, "group_crop": gcrop, "group_figures": gfigs}

    dump_json(DATA / "staging" / f"{a.source}.crops.json", result)
    print(f"{len(result)} recortes de pregunta · {sum(len(v['figures']) for v in result.values())} figuras")


if __name__ == "__main__":
    main()
