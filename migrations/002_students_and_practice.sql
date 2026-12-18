-- 002: perfiles, sesiones, respuestas, repaso espaciado, reportes (docs/02)
CREATE TABLE profiles (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  pin_hash   TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student','admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id   UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  mode         TEXT NOT NULL CHECK (mode IN ('practica','simulacro','repaso','diagnostico')),
  filters      JSONB NOT NULL DEFAULT '{}',
  question_ids UUID[] NOT NULL,                 -- orden fijo (permite reanudar)
  time_limit_s INT,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ,
  score        INT,
  report_md    TEXT
);
CREATE INDEX idx_sessions_profile ON sessions (profile_id, started_at DESC);

CREATE TABLE answers (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id    UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  question_id   UUID NOT NULL REFERENCES questions(id),
  selected      TEXT,
  is_correct    BOOLEAN,
  seconds_taken INT,
  flagged       BOOLEAN NOT NULL DEFAULT false,
  confidence    SMALLINT CHECK (confidence BETWEEN 1 AND 3),
  error_cause   TEXT CHECK (error_cause IN ('concepto','lectura','calculo','confusion','tiempo','adivine')),
  UNIQUE (session_id, question_id)              -- idempotente ante reintentos/offline
);
CREATE INDEX idx_answers_session ON answers (session_id);
CREATE INDEX idx_answers_question ON answers (question_id);

CREATE TABLE review_queue (                     -- repaso espaciado (Leitner)
  profile_id  UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES questions(id),
  box         SMALLINT NOT NULL DEFAULT 1 CHECK (box BETWEEN 1 AND 5),
  due_at      TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (profile_id, question_id)
);
CREATE INDEX idx_review_due ON review_queue (profile_id, due_at);

CREATE TABLE question_reports (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES questions(id),
  profile_id  UUID REFERENCES profiles(id) ON DELETE SET NULL,
  reason      TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
