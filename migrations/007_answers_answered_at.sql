-- 007: cuándo se respondió cada pregunta, para no repetirla en 48 horas.
-- `answers` no tenía fecha; la de la sesión no sirve, porque una sesión puede reanudarse días después.
-- El upsert de un reintento no toca esta columna, así que conserva la primera fecha.
ALTER TABLE answers ADD COLUMN answered_at TIMESTAMPTZ NOT NULL DEFAULT now();
UPDATE answers a SET answered_at = s.started_at FROM sessions s WHERE s.id = a.session_id;
CREATE INDEX idx_answers_answered_at ON answers (answered_at DESC);
