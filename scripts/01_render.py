"""PDF → PNG por página (PyMuPDF). Las figuras se recortan después, con el bbox que devuelve 02_extract.

Uso: .venv\\Scripts\\python scripts\\01_render.py --source mat_saber11_2026 [--pages 6-32] [--dpi 200]
Salida: data/pages/<source>/p<NN>.png (ignorado por git) y p<NN>.txt (capa de texto, pista para QA).
"""
import argparse

import pymupdf

from common import DATA, ROOT, get_source, parse_pages


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True)
    ap.add_argument("--pages")
    ap.add_argument("--dpi", type=int, default=200)
    a = ap.parse_args()

    src = get_source(a.source)
    qp = src.get("question_pages") or [1, src["pages"]]
    pages = parse_pages(a.pages, (qp[0], qp[1]))
    out = DATA / "pages" / a.source
    out.mkdir(parents=True, exist_ok=True)
    doc = pymupdf.open(ROOT / src["file"])
    for n in pages:
        png = out / f"p{n:02d}.png"
        if png.exists():
            continue  # idempotente
        page = doc[n - 1]
        page.get_pixmap(dpi=a.dpi).save(png)
        (out / f"p{n:02d}.txt").write_text(page.get_text(), encoding="utf-8")
        print("ok", png.name)
    print(f"{len(pages)} páginas en {out}")


if __name__ == "__main__":
    main()
