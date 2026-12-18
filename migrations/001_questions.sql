-- 001: preguntas, estímulos compartidos y vista servible (docs/02)
CREATE TABLE question_groups (                  -- estímulo compartido ("Responda las preguntas 36 a 39…")
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id      TEXT NOT NULL REFERENCES sources(id),
  prompt_md      TEXT,
  figure_paths   TEXT[] NOT NULL DEFAULT '{}',
  shared_options JSONB                          -- bolsa de opciones para type='match'
);

CREATE TABLE questions (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id          TEXT NOT NULL REFERENCES sources(id),
  source_ref         TEXT NOT NULL,             -- 'P7' (número en el cuadernillo)
  page               INT NOT NULL,
  bbox               JSONB,
  original_crop      TEXT,                      -- ruta Storage del recorte completo ("ver original")
  group_id           UUID REFERENCES question_groups(id),
  group_order        INT,
  prueba             TEXT NOT NULL,
  type               TEXT NOT NULL DEFAULT 'mcq' CHECK (type IN ('mcq','match','cloze','multi_key')),
  stem_md            TEXT NOT NULL,             -- Markdown + LaTeX
  figure_paths       TEXT[] NOT NULL DEFAULT '{}',
  options            JSONB NOT NULL,            -- [{"key":"A","text_md":"…","image":"path?"}] (nº variable)
  clave              TEXT,
  clave_status       TEXT NOT NULL DEFAULT 'pendiente'
                     CHECK (clave_status IN ('oficial','ia_consenso','ia_dudosa','pendiente')),
  clave_evidence     TEXT,
  taxonomy_ids       TEXT[] NOT NULL DEFAULT '{}',
  difficulty_est     SMALLINT CHECK (difficulty_est BETWEEN 1 AND 3),
  afirmacion_oficial TEXT,
  cefr_level         TEXT,
  grado_tipico       SMALLINT CHECK (grado_tipico IN (9,10,11)),
  sealed             BOOLEAN NOT NULL DEFAULT false,
  attribution        TEXT NOT NULL,
  explanation_md     TEXT,
  explanation_status TEXT NOT NULL DEFAULT 'none' CHECK (explanation_status IN ('none','draft','revisada')),
  review_status      TEXT NOT NULL DEFAULT 'staged' CHECK (review_status IN ('staged','revisada','rechazada')),
  content_hash       TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_id, source_ref)
);
CREATE INDEX idx_questions_live_filter ON questions (prueba, review_status, clave_status);
CREATE INDEX idx_questions_taxonomy ON questions USING gin (taxonomy_ids);
CREATE UNIQUE INDEX uq_questions_content_hash ON questions (content_hash);

-- Único origen que lee la app: solo lo servible (clave confiable + revisión humana)
CREATE VIEW questions_live WITH (security_invoker = true) AS
  SELECT * FROM questions
  WHERE review_status = 'revisada' AND clave_status IN ('oficial','ia_consenso');
