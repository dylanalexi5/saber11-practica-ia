-- 000: fuentes (PDFs) y taxonomía oficial (docs/02, data/taxonomy.json)
CREATE TABLE sources (
  id               TEXT PRIMARY KEY,            -- ej. 'mat_saber11_2026' (= id del manifest)
  file_name        TEXT NOT NULL,
  prueba           TEXT,                        -- NULL si multi-prueba
  exam_year        INT,
  kind             TEXT NOT NULL,               -- 'cuadernillo' | 'banco' | 'ejemplos' | 'simulacro_escaneado'
  has_official_key BOOLEAN NOT NULL DEFAULT false,
  sealed           BOOLEAN NOT NULL DEFAULT false, -- reservada para simulacros finales
  notes            TEXT
);

CREATE TABLE taxonomy (                         -- prueba → competencia → afirmación → tema
  id          TEXT PRIMARY KEY,                 -- ej. 'mat.c1', 'mat.a1', 'tema:mat.razones_proporciones'
  prueba      TEXT NOT NULL,
  level       TEXT NOT NULL CHECK (level IN ('competencia','afirmacion','tema')),
  parent_id   TEXT REFERENCES taxonomy(id),
  label       TEXT NOT NULL,
  weight_pct  NUMERIC,
  description TEXT
);
CREATE INDEX idx_taxonomy_prueba ON taxonomy (prueba, level);
