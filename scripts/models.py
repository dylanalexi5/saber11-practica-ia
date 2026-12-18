"""Modelos Pydantic v2 de todo JSON que entra o sale de la ingesta (scripts/CLAUDE.md regla 2)."""
from __future__ import annotations

from pydantic import BaseModel, Field


class Figure(BaseModel):
    """Figura/gráfico de una pregunta. bbox normalizado [x0,y0,x1,y1] en 0..1 sobre la página."""
    bbox: list[float] = Field(min_length=4, max_length=4)
    caption: str = ""


class Option(BaseModel):
    key: str                      # 'A', 'B', ...
    text_md: str = ""             # vacío si la opción es solo gráfica
    figure: Figure | None = None  # opción gráfica


class ExtractedQuestion(BaseModel):
    """Salida del modelo de visión por pregunta. Transcripción literal; nunca resolver."""
    number: int                                   # número impreso ("Pregunta 12")
    group_intro_md: str | None = None             # texto compartido ("RESPONDE LAS PREGUNTAS 4 A 6…") si esta pregunta lo abre o lo usa
    stem_md: str                                  # enunciado; fórmulas en $…$; tablas en Markdown
    figures: list[Figure] = []                    # gráficos del enunciado (no tablas de texto)
    options: list[Option]
    uncertain: bool = False                       # algo ilegible o dudoso
    uncertain_note: str = ""
    bbox: list[float] | None = None               # región normalizada de TODA la pregunta (para "ver original")


class ExtractedPage(BaseModel):
    questions: list[ExtractedQuestion]


class Tag(BaseModel):
    number: int
    competencia: str                              # id de taxonomía (enum restringido en el prompt)
    tema: str
    difficulty: int = Field(ge=1, le=3)
    grado_tipico: int = Field(ge=9, le=11)   # Gemini no admite enum de enteros: se valida el rango
