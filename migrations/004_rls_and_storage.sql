-- 004: RLS activado SIN políticas ⇒ anon/authenticated no leen nada.
-- La app accede solo desde API routes con la service key (bypassa RLS).
ALTER TABLE sources          ENABLE ROW LEVEL SECURITY;
ALTER TABLE taxonomy         ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_groups  ENABLE ROW LEVEL SECURITY;
ALTER TABLE questions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles         ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions         ENABLE ROW LEVEL SECURITY;
ALTER TABLE answers          ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_queue     ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE chunks           ENABLE ROW LEVEL SECURITY;

-- Bucket de figuras: público de solo lectura por URL directa (sin política de listado).
-- Escritura solo con service key (scripts de ingesta).
INSERT INTO storage.buckets (id, name, public)
VALUES ('figures', 'figures', true)
ON CONFLICT (id) DO NOTHING;
