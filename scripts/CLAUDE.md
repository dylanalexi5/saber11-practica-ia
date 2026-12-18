# scripts/CLAUDE.md — Scripts offline de ingesta (Python)

Alcance: solo esta carpeta. Complementa el `CLAUDE.md` raíz; si hay conflicto, manda el raíz.

## Naturaleza
Herramientas locales de un solo uso. **Nunca se despliegan** y no son un servicio. Corren a mano, en orden numérico, sobre `ICFES/` (solo lectura) y escriben en `data/`.

## Entorno
- Python 3.12+ en venv local (`.venv/`, ignorado por git). Dependencias en `scripts/requirements.txt`: `pymupdf`, `pydantic>=2`, `pyyaml`, `google-genai` (visión/embeddings), `httpx`, `python-dotenv`, `supabase`.
- Sin Tesseract, sin Poppler más allá de `pdftotext`: **todo el render/recorte es PyMuPDF**.
- Secretos por `os.environ.get(...)` / `.env` raíz (ignorado). Nunca hardcodear claves ni nombres de modelo (`VISION_MODEL`, `EMBED_MODEL`).

## Pipeline (ver `docs/03_ingestion_pipeline.md`)
**Ningún script llama a un modelo de IA.** Todo sale de la capa de texto y de dibujo del PDF.
```
01_render.py   PDF → PNG por página (para mirar lo dudoso)
02_parse.py    PyMuPDF → preguntas, opciones, tablas, estímulos, regiones y `needs_eyes`
03_crops.py    recortes WebP: "ver original" por pregunta, figuras y estímulo
keys.py        tabla oficial de respuestas (por posición) + afirmación oficial
04_qa.py       ensambla + valida + HTML de revisión + --approve
05_seed.py     staging → Supabase (idempotente, --apply explícito)
06_chunks.py   corpus del RAG: taxonomía + "qué evalúa la prueba" → chunks (embeddings cacheados)
```
Lo que `needs_eyes` marque (fórmulas partidas, opciones gráficas, escaneos) se corrige **mirando la
página** y se escribe en `data/staging/<source>.overrides.json` (nº → campos). Nunca se adivina.

## Reglas
1. **Idempotencia**: re-ejecutar no duplica ni gasta cuota. Caché en `data/.cache/<sha1 de la página>.json`.
2. **Pydantic v2** para TODO JSON que entra o sale (`scripts/models.py`: `ExtractedQuestion`, `Option`, `Figure`, `Group`). Salida del LLM sin validar = rechazada.
3. **Cuotas**: lotes pequeños, backoff exponencial con jitter, respetar 429; registrar progreso para poder reanudar.
4. **Nunca inventar**: si el modelo marca `uncertain`, se conserva y sube a la cola de revisión; no se "corrige" por heurística.
5. **No tocar producción** salvo `05_seed.py` y `load_keys.py`, y ambos con `--dry-run` por defecto (`--apply` explícito).
6. **Procedencia siempre**: cada pregunta sale con `source_id`, `page`, `bbox`, `original_crop`.
7. Antes de usar un nombre de modelo, verificar vigencia contra `/models` (los alias caducan).
8. Pruebas: `pytest` mínimo para parsers puros (tabla de claves, normalización, hash). No se prueban llamadas a LLM; se prueban con fixtures grabadas.
9. Salidas en `data/` con nombres estables (`staging/<source_id>.json`) y logs legibles en `data/logs/`.

## Estilo
Funciones pequeñas con tipos, `argparse` con `--source <id>` y `--pages a-b` para acotar corridas. Mensajes y docstrings en español.
