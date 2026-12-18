"""Staging → Supabase (idempotente). Dry-run por defecto; --apply escribe de verdad (scripts/CLAUDE.md regla 5).

  base       sources (manifest.yaml) + taxonomy (taxonomy.json)
  questions  data/staging/<source>.final.json → question_groups + questions (+ figuras a Storage)

Uso: .venv\\Scripts\\python scripts\\05_seed.py base [--apply]
     .venv\\Scripts\\python scripts\\05_seed.py questions --source mat_saber11_2026 [--apply]
"""
import argparse
import json
import uuid

import httpx

from common import DATA, SSL_CTX, load_manifest, sb, sb_headers, sb_url, sha1

NS = uuid.UUID("5a11e11e-0000-4000-8000-000000000011")  # espacio fijo ⇒ ids deterministas ⇒ re-ejecutar no duplica

# Estímulos cuyo `group_crop` (*_orig.webp) ya fue inspeccionado página a página y está transcrito
# completo en `group_intro_md` (P-1). Omitirlo en `question_groups.figure_paths` evita mostrar el
# texto base dos veces en pantalla; el recorte sigue disponible en `questions.original_crop`.
GRUPOS_TRANSCRITOS_COMPLETOS = {
    "cn_saber11_2026/g0_orig.webp",
    "lc_saber11_2026/g0_orig.webp",
    "lc_saber11_2026/g1_orig.webp",
    "lc_saber11_2026/g3_orig.webp",
    "lc_saber11_2026/g4_orig.webp",
    "lc_saber11_2026/g7_orig.webp",
    "lc_saber11_2026/g8_orig.webp",
    "lc_saber11_2026/g9_orig.webp",
    "lc_saber11_2026/g11_orig.webp",
    "lc_saber11_2026/g12_orig.webp",
    "lc_saber11_2026/g13_orig.webp",
    "lc_saber11_2026/g15_orig.webp",
    "lc_saber11_2026/g16_orig.webp",
    "lc_saber11_2026/g17_orig.webp",
    "mat_banco_aleatoriedad/grp_19_21_orig.webp",
    "mat_banco_aleatoriedad/grp_36_38_orig.webp",
    "mat_banco_conteo/grp_19_20_orig.webp",
    "mat_banco_conteo/grp_21_23_orig.webp",
    "mat_banco_conteo/grp_30_31_orig.webp",
    "mat_banco_medicion/grp_23_25_orig.webp",
    "mat_banco_prof_aleatoriedad/grp_01_03_orig.webp",
    "mat_banco_prof_otros/grp_06_10_orig.webp",
    "mat_banco_prof_otros/grp_21_24_orig.webp",
    "mat_banco_prof_otros/grp_29_31_orig.webp",
    "mat_banco_prof_variacion/grp_01_02_orig.webp",
    "mat_banco_prof_variacion/grp_03_06_orig.webp",
    "mat_banco_prof_variacion/grp_21_22_orig.webp",
    "mat_banco_prof_variacion/grp_29_32_orig.webp",
    "mat_banco_prof_variacion/grp_33_36_orig.webp",
    "mat_banco_prof_variacion/grp_37_40_orig.webp",
    "mat_banco_variacion/grp_24_26_orig.webp",
    "mat_banco_variacion/grp_31_32_orig.webp",
    "mat_saber11_2026/g0_orig.webp",
    "mat_saber11_2026/g1_orig.webp",
}


def rows_sources() -> list[dict]:
    rows = []
    for s in load_manifest().values():
        if s.get("status") in ("ignore",):
            continue
        rows.append({
            "id": s["id"], "file_name": s["file"].split("/")[-1], "prueba": s.get("prueba"),
            "exam_year": s.get("year"), "kind": s["kind"],
            "has_official_key": (s.get("key") or {}).get("type") == "table",
            "sealed": bool(s.get("sealed")), "notes": s.get("notes"),
        })
    return rows


def rows_taxonomy() -> list[dict]:
    tax = json.loads((DATA / "taxonomy.json").read_text(encoding="utf-8"))
    rows: list[dict] = []
    for prueba, p in tax["pruebas"].items():
        pref = {"matematicas": "mat", "lectura_critica": "lc", "sociales": "soc", "ciencias_naturales": "cn", "ingles": "ing"}[prueba]
        for c in p["competencias"]:
            rows.append({"id": c["id"], "prueba": prueba, "level": "competencia", "parent_id": None,
                         "label": c["label"], "weight_pct": c.get("weight_pct")})
            for af in c["afirmaciones"]:
                rows.append({"id": af["id"], "prueba": prueba, "level": "afirmacion", "parent_id": c["id"],
                             "label": af["label"], "weight_pct": af.get("weight_pct")})
        for t in p["temas"]:
            rows.append({"id": f"tema:{pref}.{t}", "prueba": prueba, "level": "tema", "parent_id": None,
                         "label": t.replace("_", " "), "weight_pct": None})
    return rows


def upsert(table: str, rows: list[dict], conflict: str, apply: bool) -> None:
    print(f"{table}: {len(rows)} filas {'→ upsert' if apply else '(dry-run)'}")
    if not apply or not rows:
        return
    sb("POST", f"/rest/v1/{table}?on_conflict={conflict}", json=rows,
       headers={"Prefer": "resolution=merge-duplicates,return=minimal"})


def upload_figures(paths: set[str], apply: bool) -> None:
    print(f"figuras: {len(paths)} archivos {'→ Storage figures/' if apply else '(dry-run)'}")
    if not apply:
        return
    for p in sorted(paths):
        r = httpx.post(sb_url(f"/storage/v1/object/figures/{p}"), content=(DATA / "figures" / p).read_bytes(), verify=SSL_CTX, timeout=60,
                       headers=sb_headers({"Content-Type": "image/webp", "x-upsert": "true"}))
        if r.status_code >= 400:
            raise SystemExit(f"upload {p} → {r.status_code}: {r.text[:200]}")


def avisar_huerfanos(source: str, nuevos_ids: set[str]) -> None:
    """Avisa si en Supabase quedaron estímulos de esta fuente que ya no usa ninguna pregunta (M-2)."""
    bd_groups = sb("GET", f"/rest/v1/question_groups?select=id&source_id=eq.{source}&limit=1000").json()
    bd_q_gids = {
        q["group_id"]
        for q in sb("GET", f"/rest/v1/questions?select=group_id&source_id=eq.{source}&limit=1000").json()
        if q.get("group_id")
    }
    sobrantes = [g["id"] for g in bd_groups if g["id"] not in nuevos_ids and g["id"] not in bd_q_gids]
    if sobrantes:
        print(f"AVISO ({source}): {len(sobrantes)} estímulos huérfanos en Supabase sin preguntas (no se borran solos): {sobrantes[:5]}")


def seed_questions(source: str, apply: bool, only_groups: bool = False) -> None:
    final = json.loads((DATA / "staging" / f"{source}.final.json").read_text(encoding="utf-8"))["questions"]
    groups: dict[str, dict] = {}
    rows, paths = [], set()
    omitidos = 0
    for q in final:
        gid = None
        if q.get("group_intro_md") or q.get("group_crop") or q.get("group_figures"):
            # Mismo estímulo ⇒ mismo id (uuid5 sobre su texto y su recorte), así el seed es idempotente.
            clave_g = q.get("group_id") or sha1(q.get("group_intro_md") or "", q.get("group_crop") or "")
            gid = str(uuid.uuid5(NS, f"{source}:g:{clave_g}"))
            gfigs = list(q.get("group_figures", []))
            # El recorte del estímulo también se muestra salvo si el estímulo ya trae su figura o si
            # ya fue verificado como transcrito completo en `prompt_md` (P-1).
            gcrop = q.get("group_crop")
            if gcrop and not gfigs:
                if gcrop in GRUPOS_TRANSCRITOS_COMPLETOS:
                    if gid not in groups:
                        omitidos += 1
                else:
                    gfigs.append(gcrop)
            groups[gid] = {"id": gid, "source_id": source, "prompt_md": q.get("group_intro_md"),
                           "figure_paths": gfigs,
                           # Inglés parte 1: la bolsa A-G es común a todo el grupo.
                           "shared_options": q["options"] if q.get("type") == "match" else None}
        paths |= set(q["figure_paths"]) | set(q.get("group_figures", [])) \
            | {o["image"] for o in q["options"] if o["image"]} \
            | ({q["original_crop"]} if q["original_crop"] else set()) \
            | ({q["group_crop"]} if q.get("group_crop") and q["group_crop"] not in GRUPOS_TRANSCRITOS_COMPLETOS else set())
        rows.append({
            "id": str(uuid.uuid5(NS, f"{source}:{q['source_ref']}")), "source_id": source, "source_ref": q["source_ref"],
            "page": q["page"], "bbox": q["bbox"], "original_crop": q["original_crop"], "group_id": gid,
            "group_order": None, "prueba": q["prueba"], "type": q["type"], "stem_md": q["stem_md"],
            "figure_paths": q["figure_paths"], "options": q["options"], "clave": q["clave"],
            "clave_status": q["clave_status"], "clave_evidence": q["clave_evidence"], "taxonomy_ids": q["taxonomy_ids"],
            "difficulty_est": q["difficulty_est"], "grado_tipico": q["grado_tipico"], "sealed": q["sealed"],
            "attribution": q["attribution"], "review_status": q["review_status"], "content_hash": q["content_hash"],
        })
    if omitidos:
        print(f"P-1 ({source}): {omitidos} grupos ya transcritos completos omiten recorte _orig duplicado")
    if only_groups:
        upsert("question_groups", list(groups.values()), "id", apply)
        avisar_huerfanos(source, set(groups.keys()))
        return
    upload_figures(paths, apply)
    upsert("question_groups", list(groups.values()), "id", apply)
    upsert("questions", rows, "id", apply)
    avisar_huerfanos(source, set(groups.keys()))
    live = sum(r["review_status"] == "revisada" and r["clave_status"] in ("oficial", "ia_consenso") for r in rows)
    print(f"servibles en questions_live tras el seed: {live}/{len(rows)}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["base", "questions"])
    ap.add_argument("--source")
    ap.add_argument("--only-groups", action="store_true", help="Actualiza solo question_groups (sin tocar questions ni figuras).")
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    if a.what == "base":
        upsert("sources", rows_sources(), "id", a.apply)
        upsert("taxonomy", rows_taxonomy(), "id", a.apply)  # competencias antes que afirmaciones (FK parent_id): el orden de rows ya lo garantiza
    else:
        if not a.source:
            raise SystemExit("questions requiere --source")
        seed_questions(a.source, a.apply, only_groups=a.only_groups)


if __name__ == "__main__":
    main()
