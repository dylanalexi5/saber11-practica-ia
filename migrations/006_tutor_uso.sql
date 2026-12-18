-- 006: tope diario de mensajes al tutor por perfil.
-- La cuota gratuita de Groq/Gemini está reservada para el tutor; una tarde de clics no debe agotarla.
-- Solo cuentan las llamadas que gastan cuota (una explicación ya guardada no cuenta).
CREATE TABLE tutor_uso (
  profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  dia        DATE NOT NULL,                 -- día en hora de Colombia, lo calcula la app
  n          INT  NOT NULL DEFAULT 0,
  PRIMARY KEY (profile_id, dia)
);
ALTER TABLE tutor_uso ENABLE ROW LEVEL SECURITY;  -- deny-all, como el resto (004): solo la service key

-- Suma uno y devuelve el nuevo total, o NULL si ya estaba en el tope (no suma). Atómico: dos
-- pestañas a la vez no pueden pasarse del tope.
CREATE FUNCTION tutor_consumir(p_profile UUID, p_dia DATE, p_tope INT) RETURNS INT
LANGUAGE sql AS $$
  INSERT INTO tutor_uso AS u (profile_id, dia, n) VALUES (p_profile, p_dia, 1)
  ON CONFLICT (profile_id, dia) DO UPDATE SET n = u.n + 1 WHERE u.n < p_tope
  RETURNING n;
$$;
