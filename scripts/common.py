"""Utilidades compartidas por los scripts de ingesta: rutas, .env, SSL de Windows, Gemini y PostgREST."""
from __future__ import annotations

import hashlib
import json
import os
import re
import ssl
import sys
from pathlib import Path

import httpx
import truststore
import yaml
from dotenv import load_dotenv

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")  # consola de Windows (cp1252)

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
load_dotenv(ROOT / ".env")

# Almacén de certificados de Windows (el HTTPS está interceptado en esta máquina).
SSL_CTX = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)

# Valores por defecto: las variables de modelo viven en el entorno (regla 5 de CLAUDE.md).
# Verificado el 2026-11-21 llamando a cada modelo: `gemini-flash-latest` da 404, `gemini-2.5-flash`
# queda obsoleto el 2026-12-01 y `gemini-4-hydrogen` responde "high demand". El vigente que sí
# contesta es `gemini-3.5-flash-lite`. Los nombres caducan: volver a comprobar contra /models.
VISION_MODEL = os.environ.get("VISION_MODEL") or "gemini-3.5-flash-lite"
LLM_FALLBACK = os.environ.get("LLM_FALLBACK") or "gemini-3.5-flash-lite"
EMBED_MODEL = os.environ.get("EMBED_MODEL") or "gemini-embedding-001"


def load_manifest() -> dict[str, dict]:
    m = yaml.safe_load((DATA / "manifest.yaml").read_text(encoding="utf-8"))
    return {s["id"]: s for s in m["sources"]}


def get_source(source_id: str) -> dict:
    srcs = load_manifest()
    if source_id not in srcs:
        sys.exit(f"source desconocido: {source_id} (opciones: {', '.join(srcs)})")
    return srcs[source_id]


def parse_pages(spec: str | None, default: tuple[int, int]) -> list[int]:
    a, b = default
    if spec:
        a, _, b = spec.partition("-")
        a, b = int(a), int(b or a)
    return list(range(a, b + 1))


def sha1(*parts: bytes | str) -> str:
    h = hashlib.sha1()
    for p in parts:
        h.update(p if isinstance(p, bytes) else p.encode("utf-8"))
    return h.hexdigest()


def gemini_client():
    from google import genai
    from google.genai import types

    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        sys.exit("falta GEMINI_API_KEY en .env")
    return genai.Client(api_key=key, http_options=types.HttpOptions(api_version="v1beta", timeout=180000, client_args={"verify": SSL_CTX}))


def sb_headers(extra: dict | None = None) -> dict:
    key = os.environ["SUPABASE_SERVICE_KEY"]
    h = {"apikey": key}
    if key.startswith("eyJ"):  # legacy JWT también va en Authorization; sb_secret_ solo en apikey
        h["Authorization"] = f"Bearer {key}"
    return {**h, **(extra or {})}


def sb_url(path: str) -> str:
    return os.environ["SUPABASE_URL"].rstrip("/") + path


def sb(method: str, path: str, **kw) -> httpx.Response:
    r = httpx.request(method, sb_url(path), headers=sb_headers(kw.pop("headers", None)),
                      verify=SSL_CTX, timeout=60, **kw)
    if r.status_code >= 400:
        sys.exit(f"Supabase {method} {path} → {r.status_code}: {r.text[:400]}")
    return r


def norm_text(s: str) -> str:
    """Normaliza para comparar texto del PDF contra la transcripción (sin espacios, tildes ni LaTeX)."""
    import unicodedata

    s = unicodedata.normalize("NFKD", s).lower()
    s = re.sub(r"[̀-ͯ]", "", s)
    return re.sub(r"[^a-z0-9]", "", s)


def dump_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
