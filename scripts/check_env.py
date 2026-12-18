"""Verifica el .env de la raíz SIN imprimir ningún valor secreto.

Uso:  .venv\\Scripts\\python scripts\\check_env.py
Comprueba: variables presentes, Supabase (URL + service key), Gemini y Groq (clave válida y
modelos vigentes, regla de CLAUDE.md: los nombres de modelo caducan).
"""
import os
import sys
from pathlib import Path

import ssl

sys.stdout.reconfigure(encoding="utf-8")  # consola de Windows (cp1252) no soporta flechas/tildes

import httpx
import truststore
from dotenv import load_dotenv

# Usa el almacén de certificados de Windows (antivirus/proxy que intercepta HTTPS) en vez de certifi.
truststore.inject_into_ssl()
_CTX = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
_get = httpx.get
httpx.get = lambda *a, **k: _get(*a, verify=_CTX, **k)

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

REQUIRED = ["SUPABASE_URL", "SUPABASE_SERVICE_KEY", "APP_PASSCODE", "ADMIN_PASSCODE",
            "GEMINI_API_KEY", "GROQ_API_KEY"]
ok = True


def say(good: bool, msg: str) -> None:
    global ok
    ok = ok and good
    print(("  OK  " if good else " FALLA ") + msg)


for k in REQUIRED:
    v = os.environ.get(k, "")
    say(bool(v) and not v.startswith("cambia-esto"), f"{k}: " + ("presente" if v else "VACÍA"))
say(os.environ.get("APP_PASSCODE") != os.environ.get("ADMIN_PASSCODE"), "los dos passcodes son distintos")

url, key = os.environ.get("SUPABASE_URL", ""), os.environ.get("SUPABASE_SERVICE_KEY", "")
if url and key:
    kind = ("secret (nueva)" if key.startswith("sb_secret_") else "publishable (NO sirve: es la pública)" if key.startswith("sb_publishable_")
            else "JWT legacy (anon o service_role)" if key.startswith("eyJ") else "formato desconocido")
    print(f"        tipo de clave Supabase: {kind}; largo {len(key)}")
    # Las claves nuevas sb_secret_* NO son JWT: van solo en `apikey`; las legacy JWT también en Authorization.
    hdr = {"apikey": key}
    if key.startswith("eyJ"):
        hdr["Authorization"] = f"Bearer {key}"
    r = httpx.get(f"{url}/rest/v1/sources?select=id&limit=1", headers=hdr, timeout=20)
    say(r.status_code == 200, f"Supabase service key → HTTP {r.status_code} (200 = clave de servicio válida)")
    if r.status_code != 200:
        print("        detalle:", r.text[:200])

g = os.environ.get("GEMINI_API_KEY", "")
if g:
    r = httpx.get("https://generativelanguage.googleapis.com/v1beta/models", params={"key": g, "pageSize": 200}, timeout=20)
    say(r.status_code == 200, f"Gemini → HTTP {r.status_code}")
    if r.status_code == 200:
        names = [m["name"].removeprefix("models/") for m in r.json().get("models", [])]
        emb = [n for n in names if "embedding" in n]
        flash = [n for n in names if "flash" in n and "latest" in n]
        print("        embeddings:", emb[:4] or "ninguno")
        print("        flash alias:", flash[:4] or "ninguno")

q = os.environ.get("GROQ_API_KEY", "")
if q:
    r = httpx.get("https://api.groq.com/openai/v1/models", headers={"Authorization": f"Bearer {q}"}, timeout=20)
    say(r.status_code == 200, f"Groq → HTTP {r.status_code}")
    if r.status_code == 200:
        print("        modelos:", sorted(m["id"] for m in r.json().get("data", []))[:12])

print("\nTODO OK" if ok else "\nHAY PROBLEMAS (ver FALLA arriba)")
sys.exit(0 if ok else 1)
