"""Copia de seguridad (solo lectura) de las tablas de Supabase.

Vuelca `profiles`, `sessions`, `answers`, `review_queue`, `question_reports`,
`tutor_uso`, `questions` y `question_groups` a JSON con fecha en una carpeta
fuera de git (añadida a .gitignore).

Pagina mediante Range headers (PostgREST) para no depender de límites de servidor.
Comprueba que los conteos del volcado igualan exactamente count(*) y verifica
la restauración íntegra en una base de datos SQLite en memoria sin tocar la BD de producción.

Uso:
  .venv\\Scripts\\python scripts/07_backup.py
  .venv\\Scripts\\python scripts/07_backup.py --keep 8
  .venv\\Scripts\\python scripts/07_backup.py --verify backups/20261124_173742
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import re
import shutil
import sqlite3
import sys
from pathlib import Path

# Ajustar sys.path para importar common
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from common import ROOT, sb

TABLES = [
    "profiles",
    "question_groups",
    "questions",
    "sessions",
    "answers",
    "review_queue",
    "question_reports",
    "tutor_uso",
]

# Esquema SQLite (columnas fijas y restricciones al final) para ensayar restauración con FKs activas (O-3).
SQLITE_SCHEMA: dict[str, tuple[list[str], list[str]]] = {
    "profiles": (['"id" TEXT PRIMARY KEY'], []),
    "question_groups": (['"id" TEXT PRIMARY KEY'], []),
    "questions": (['"id" TEXT PRIMARY KEY', '"group_id" TEXT REFERENCES "question_groups"("id")'], []),
    "sessions": (['"id" TEXT PRIMARY KEY', '"profile_id" TEXT NOT NULL REFERENCES "profiles"("id")'], []),
    "answers": (
        ['"id" TEXT PRIMARY KEY', '"session_id" TEXT NOT NULL REFERENCES "sessions"("id")', '"question_id" TEXT NOT NULL REFERENCES "questions"("id")'],
        [],
    ),
    "review_queue": (
        ['"profile_id" TEXT NOT NULL REFERENCES "profiles"("id")', '"question_id" TEXT NOT NULL REFERENCES "questions"("id")'],
        ['PRIMARY KEY ("profile_id", "question_id")'],
    ),
    "question_reports": (
        ['"id" TEXT PRIMARY KEY', '"question_id" TEXT NOT NULL REFERENCES "questions"("id")', '"profile_id" TEXT REFERENCES "profiles"("id")'],
        [],
    ),
    "tutor_uso": (
        ['"profile_id" TEXT NOT NULL REFERENCES "profiles"("id")', '"dia" TEXT NOT NULL'],
        ['PRIMARY KEY ("profile_id", "dia")'],
    ),
}

TABLE_ORDER = {
    "profiles": "id.asc",
    "sessions": "id.asc",
    "answers": "id.asc",
    "review_queue": "profile_id.asc,question_id.asc",
    "question_reports": "id.asc",
    "tutor_uso": "profile_id.asc,dia.asc",
    "questions": "id.asc",
    "question_groups": "id.asc",
}

PAGE_SIZE = 500


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def volcar_tabla(tabla: str) -> tuple[list[dict], int]:
    """Descarga todos los registros de una tabla paginando con PostgREST."""
    registros: list[dict] = []
    offset = 0
    total_esperado = None
    order_clause = TABLE_ORDER.get(tabla, "id.asc")

    while True:
        rango_fin = offset + PAGE_SIZE - 1
        headers = {
            "Range-Unit": "items",
            "Prefer": "count=exact",
            "Range": f"{offset}-{rango_fin}",
        }
        res = sb("GET", f"/rest/v1/{tabla}?select=*&order={order_clause}", headers=headers)
        cr = res.headers.get("content-range", "")
        # content-range formato: "0-499/552" o "*/0"
        m = re.search(r"/(\d+)$", cr)
        if m:
            total_esperado = int(m.group(1))
        else:
            total_esperado = 0

        if total_esperado == 0:
            break

        data = res.json()
        if not data:
            break

        registros.extend(data)
        offset += len(data)

        if offset >= total_esperado or len(data) < PAGE_SIZE:
            break

    total = total_esperado if total_esperado is not None else len(registros)
    if len(registros) != total:
        raise ValueError(
            f"Discrepancia en {tabla}: descargados {len(registros)} de {total} esperados"
        )

    return registros, total


def verificar_checksums(directorio: Path, tablas: list[str]) -> dict | None:
    """Comprueba SHA-256 y conteos declarados en metadata.json si existe."""
    meta_path = directorio / "metadata.json"
    if not meta_path.exists():
        print("  [AVISO] No hay metadata.json en la carpeta; se omite cotejo de SHA-256.")
        return None
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    for t in tablas:
        archivo = directorio / f"{t}.json"
        if not archivo.exists():
            raise FileNotFoundError(f"Falta {archivo}")
        raw = archivo.read_bytes()
        info = (meta.get("tablas") or {}).get(t)
        if not info:
            raise ValueError(f"Tabla {t} ausente en metadata.json")
        actual_sha = sha256_bytes(raw)
        if actual_sha != info["sha256"]:
            raise AssertionError(f"SHA-256 distinto en {t}.json: {actual_sha} != {info['sha256']}")
        filas = json.loads(raw.decode("utf-8"))
        if len(filas) != info["filas"]:
            raise AssertionError(f"Conteo distinto en {t}.json: {len(filas)} != {info['filas']}")
        print(f"  [SHA] {t}.json OK ({len(filas)} filas, sha256:{actual_sha[:8]})")
    return meta


def probar_restauracion_en_memoria(directorio: Path, tablas: list[str]) -> None:
    """Verifica checksums, columnas, conteos e integridad referencial (FK) en SQLite."""
    print(f"\n--- Ensayo de restauración desde {directorio} (SQLite con FK activas) ---")
    verificar_checksums(directorio, tablas)

    conn = sqlite3.connect(":memory:")
    conn.execute("PRAGMA foreign_keys = ON")
    cur = conn.cursor()

    for t in tablas:
        archivo = directorio / f"{t}.json"
        filas = json.loads(archivo.read_text(encoding="utf-8"))
        ddl_cols_fijas = {"profiles": ["id"], "question_groups": ["id"], "questions": ["id", "group_id"],
                          "sessions": ["id", "profile_id"], "answers": ["id", "session_id", "question_id"],
                          "review_queue": ["profile_id", "question_id"],
                          "question_reports": ["id", "question_id", "profile_id"],
                          "tutor_uso": ["profile_id", "dia"]}
        col_defs, table_constraints = SQLITE_SCHEMA[t]

        if not filas:
            cur.execute(f'CREATE TABLE "{t}" ({", ".join(col_defs + table_constraints)})')
            print(f"  [OK] {t}: 0 filas restauradas (tabla vacía, esquema válido)")
            continue

        todas_cols = list(filas[0].keys())
        extras = [c for c in todas_cols if c not in ddl_cols_fijas[t]]
        extra_defs = [f'"{c}" TEXT' for c in extras]
        cur.execute(f'CREATE TABLE "{t}" ({", ".join(col_defs + extra_defs + table_constraints)})')

        cols_insert = ddl_cols_fijas[t] + extras
        placeholders = ", ".join("?" for _ in cols_insert)
        valores = []
        for r in filas:
            fila_vals = []
            for c in cols_insert:
                v = r.get(c)
                if isinstance(v, (dict, list)):
                    fila_vals.append(json.dumps(v, ensure_ascii=False))
                elif v is None:
                    fila_vals.append(None)
                else:
                    fila_vals.append(str(v))
            valores.append(fila_vals)

        cur.executemany(f'INSERT INTO "{t}" ({", ".join(f"""\"{c}\"""" for c in cols_insert)}) VALUES ({placeholders})', valores)
        cur.execute(f'SELECT count(*) FROM "{t}"')
        cnt = cur.fetchone()[0]
        if cnt != len(filas):
            raise AssertionError(f"Fallo al restaurar {t}: {cnt} != {len(filas)}")
        print(f"  [OK] {t}: {cnt} filas restauradas con FKs válidas")

    fk_errores = cur.execute("PRAGMA foreign_key_check").fetchall()
    if fk_errores:
        raise AssertionError(f"Violaciones de clave foránea tras restaurar: {fk_errores[:5]}")
    conn.close()
    print("Ensayo de restauración completado sin errores (0 violaciones FK).")


def podar_respaldos(raiz_backups: Path, conservar: int) -> None:
    """Conserva las últimas N carpetas YYYYMMDD_HHMMSS con metadata.json.

    Una carpeta con cualquier archivo que no sea del volcado (datos borrados, CONSERVAR.txt) nunca se
    borra ni cuenta: puede ser la única copia de algo que ya no está en producción.
    """
    del_volcado = {f"{t}.json" for t in TABLES} | {"metadata.json"}
    if conservar <= 0 or not raiz_backups.exists():
        return
    validas = sorted(
        [
            p for p in raiz_backups.iterdir()
            if p.is_dir() and re.fullmatch(r"\d{8}_\d{6}", p.name) and (p / "metadata.json").exists()
            and {x.name for x in p.iterdir()} <= del_volcado
        ],
        key=lambda p: p.name,
        reverse=True,
    )
    sobrantes = validas[conservar:]
    for vieja in sobrantes:
        shutil.rmtree(vieja)
        print(f"  [PODADO] Carpeta antigua eliminada (retención={conservar}): {vieja.name}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Backup de solo lectura de Supabase y ensayo de restauración.")
    parser.add_argument("--out", type=str, default="", help="Directorio destino del backup.")
    parser.add_argument("--verify", type=str, default="", help="Solo verifica y ensaya restauración desde una carpeta existente.")
    parser.add_argument("--keep", type=int, default=0, help="Si > 0, conserva solo las últimas N carpetas en backups/.")
    parser.add_argument("--mirror", type=str, default="", help="Copia también el respaldo creado a esta ruta externa.")
    args = parser.parse_args()

    if args.verify:
        probar_restauracion_en_memoria(Path(args.verify), TABLES)
        return

    ts = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d_%H%M%S")
    dest = Path(args.out) if args.out else (ROOT / "backups" / ts)

    dest.mkdir(parents=True, exist_ok=True)
    print(f"Iniciando copia de seguridad en: {dest}")

    resumen: dict[str, dict] = {}
    total_general = 0

    for t in TABLES:
        print(f"  Volcando {t}...", end=" ", flush=True)
        filas, total = volcar_tabla(t)
        archivo = dest / f"{t}.json"
        contenido_bytes = json.dumps(filas, ensure_ascii=False, indent=2).encode("utf-8")
        archivo.write_bytes(contenido_bytes)
        checksum = sha256_bytes(contenido_bytes)

        resumen[t] = {
            "filas": total,
            "archivo": archivo.name,
            "bytes": len(contenido_bytes),
            "sha256": checksum,
        }
        total_general += total
        print(f"{total} filas ({len(contenido_bytes):,} bytes) · sha256:{checksum[:8]}")

    metadata = {
        "timestamp_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "total_tablas": len(TABLES),
        "total_filas": total_general,
        "tablas": resumen,
    }
    (dest / "metadata.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nRespaldo finalizado: {total_general} filas en {len(TABLES)} tablas.")

    # Verificación de restauración
    probar_restauracion_en_memoria(dest, TABLES)

    if args.mirror:
        destino_ext = Path(args.mirror) / dest.name
        destino_ext.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(dest, destino_ext, dirs_exist_ok=True)
        print(f"[ESPEJO] Copia replicada en: {destino_ext}")

    if args.keep > 0 and not args.out:
        podar_respaldos(ROOT / "backups", args.keep)


if __name__ == "__main__":
    main()
