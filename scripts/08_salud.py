"""Chequeo de salud de solo lectura del sistema (docs/10 §O-4).

Verifica sin escribir en la base ni en disco:
1. Preguntas activas (`questions_live`) por prueba frente a lo aprobado en `data/staging/*.final.json`
   y frente al tamaño de un examen completo (`data/exam_config.json`).
2. Imágenes referenciadas por preguntas activas y sus estímulos en el bucket `figures` (HEAD 200).
3. Estímulos huérfanos en `question_groups` (sin ninguna fila en `questions` que apunte a ellos).
4. Preguntas activas sin etiqueta en `taxonomy_ids`.
5. Reportes de estudiantes en `question_reports`.

Uso:
  .venv\\Scripts\\python scripts/08_salud.py
  .venv\\Scripts\\python scripts/08_salud.py --skip-images
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from common import DATA, SSL_CTX, sb, sb_url


def fetch_all(tabla_query: str, order: str = "id.asc") -> list[dict]:
    """Lee todas las filas de una tabla/vista de PostgREST paginando con Range."""
    filas: list[dict] = []
    offset = 0
    paso = 500
    sep = "&" if "?" in tabla_query else "?"
    while True:
        r = sb(
            "GET",
            f"/rest/v1/{tabla_query}{sep}order={order}",
            headers={"Range-Unit": "items", "Range": f"{offset}-{offset + paso - 1}"},
        )
        lote = r.json()
        if not lote:
            break
        filas.extend(lote)
        if len(lote) < paso:
            break
        offset += len(lote)
    return filas


def expected_local_live() -> tuple[Counter[str], dict[str, int]]:
    """Cuenta cuántas preguntas deberían estar vivas según data/staging/*.final.json."""
    por_prueba: Counter[str] = Counter()
    por_fuente: dict[str, int] = {}
    for p in sorted((DATA / "staging").glob("*.final.json")):
        src = p.name.removesuffix(".final.json")
        data = json.loads(p.read_text(encoding="utf-8"))
        vivas = 0
        for q in data.get("questions", []):
            if q.get("review_status") == "revisada" and q.get("clave_status") in ("oficial", "ia_consenso"):
                por_prueba[q["prueba"]] += 1
                vivas += 1
        por_fuente[src] = vivas
    return por_prueba, por_fuente


def check_images(paths: set[str]) -> list[tuple[str, str]]:
    """Verifica con HTTP HEAD que todas las rutas públicas en `figures` devuelvan 200."""
    if not paths:
        return []
    fallos: list[tuple[str, str]] = []
    with httpx.Client(verify=SSL_CTX, timeout=15, follow_redirects=True) as client:
        def head_one(path: str) -> tuple[str, int | str]:
            url = sb_url(f"/storage/v1/object/public/figures/{path}")
            try:
                r = client.head(url)
                return path, r.status_code
            except Exception as e:
                return path, str(e)

        with ThreadPoolExecutor(max_workers=12) as pool:
            futs = [pool.submit(head_one, p) for p in sorted(paths)]
            for fut in as_completed(futs):
                path, status = fut.result()
                if status != 200:
                    fallos.append((path, str(status)))
    return sorted(fallos)


def main() -> None:
    ap = argparse.ArgumentParser(description="Chequeo de salud de solo lectura (O-4).")
    ap.add_argument("--skip-images", action="store_true", help="No probar HTTP HEAD sobre las imágenes.")
    args = ap.parse_args()

    exam_cfg = json.loads((DATA / "exam_config.json").read_text(encoding="utf-8"))["pruebas"]
    esp_prueba, esp_fuente = expected_local_live()

    live = fetch_all(
        "questions_live?select=id,source_id,source_ref,prueba,group_id,figure_paths,original_crop,options,taxonomy_ids"
    )
    all_qs = fetch_all("questions?select=id,source_id,source_ref,group_id,review_status,clave_status")
    groups = fetch_all("question_groups?select=id,source_id,figure_paths")
    reports = fetch_all("question_reports?select=id,question_id,reason,created_at", order="created_at.desc")

    bd_prueba = Counter(q["prueba"] for q in live)
    bd_fuente = Counter(q["source_id"] for q in live)
    errores_criticos = 0
    avisos = 0

    print("=== 1. Preguntas activas (`questions_live`) por prueba ===")
    todas_pruebas = sorted(set(exam_cfg) | set(bd_prueba) | set(esp_prueba))
    for pr in todas_pruebas:
        act = bd_prueba[pr]
        esp = esp_prueba[pr]
        req = exam_cfg.get(pr, {}).get("items_total", 0)
        delta_local = "" if act == esp else f" [DIFERENCIA vs staging={esp}]"
        if act != esp:
            errores_criticos += 1
        falta_ex = f" (faltan {req - act} para examen de {req})" if req and act < req else " (examen completo)"
        print(f"  - {pr:20s}: {act:3d} activas | staging={esp:3d}{falta_ex}{delta_local}")
    print(f"  Total: {len(live)} activas en BD / {sum(esp_prueba.values())} en staging / {len(all_qs)} filas totales en questions")

    diff_fuentes = {
        s: (bd_fuente.get(s, 0), esp_fuente.get(s, 0))
        for s in sorted(set(bd_fuente) | set(esp_fuente))
        if bd_fuente.get(s, 0) != esp_fuente.get(s, 0)
    }
    if diff_fuentes:
        print("  [FALLO] Diferencia por fuente (BD vs staging):", diff_fuentes)

    print("\n=== 2. Activas sin etiqueta de taxonomía ===")
    sin_etiqueta = [q for q in live if not (q.get("taxonomy_ids") or [])]
    print(f"  - Sin etiqueta: {len(sin_etiqueta)}")
    for q in sin_etiqueta[:20]:
        print(f"    · {q['source_id']} {q['source_ref']} ({q['prueba']})")
    if len(sin_etiqueta) > 20:
        print(f"    ... y {len(sin_etiqueta) - 20} más")
    if sin_etiqueta:
        avisos += 1

    print("\n=== 3. Estímulos huérfanos (`question_groups` sin preguntas) ===")
    usados = {q["group_id"] for q in all_qs if q.get("group_id")}
    huerfanos = [g for g in groups if g["id"] not in usados]
    por_src = Counter(g["source_id"] for g in huerfanos)
    print(f"  - Huérfanos: {len(huerfanos)} de {len(groups)} totales -> {dict(por_src)}")
    if huerfanos:
        avisos += 1

    print("\n=== 4. Imágenes de preguntas activas en Storage ===")
    gmap = {g["id"]: g for g in groups}
    img_paths: set[str] = set()
    for q in live:
        img_paths.update(p for p in (q.get("figure_paths") or []) if p)
        if q.get("original_crop"):
            img_paths.add(q["original_crop"])
        for o in q.get("options") or []:
            if o.get("image"):
                img_paths.add(o["image"])
        gid = q.get("group_id")
        if gid and gid in gmap:
            img_paths.update(p for p in (gmap[gid].get("figure_paths") or []) if p)

    if args.skip_images:
        print(f"  - Omitido (--skip-images). Rutas referenciadas: {len(img_paths)}")
    else:
        fallos_img = check_images(img_paths)
        print(f"  - Comprobadas {len(img_paths)} rutas únicas: {len(img_paths) - len(fallos_img)} OK, {len(fallos_img)} fallos")
        if fallos_img:
            errores_criticos += len(fallos_img)
            for path, st in fallos_img[:15]:
                print(f"    [FALLO] {path} -> {st}")

    print("\n=== 5. Reportes de estudiantes (`question_reports`) ===")
    print(f"  - Total reportes: {len(reports)}")
    qmap_all = {q["id"]: q for q in all_qs}
    for r in reports[:20]:
        qm = qmap_all.get(r["question_id"], {})
        print(f"    · {r['created_at']} | {qm.get('source_id','?')} {qm.get('source_ref','?')} | {r['reason']}")
    if reports:
        avisos += 1

    print("\n=== Diagnóstico final ===")
    if errores_criticos == 0 and avisos == 0:
        print("BIEN: todo consistente y sin avisos.")
    elif errores_criticos == 0:
        print(f"BIEN (con {avisos} avisos conocidos: revisar arriba huérfanos/etiquetas/reportes).")
    else:
        print(f"ATENCIÓN: {errores_criticos} fallos críticos y {avisos} avisos.")
        sys.exit(1)


if __name__ == "__main__":
    main()
