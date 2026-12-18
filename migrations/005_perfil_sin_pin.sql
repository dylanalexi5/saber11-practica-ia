-- 005: el perfil no necesita PIN propio.
-- El acceso a la app ya está protegido por el passcode de familia (proxy.ts); un PIN por perfil
-- solo añadiría fricción a una app privada que usan dos personas. La columna se conserva por si
-- más adelante se quiere separar el acceso de cada perfil.
ALTER TABLE profiles ALTER COLUMN pin_hash DROP NOT NULL;

-- Un nombre identifica al perfil dentro de la familia, así que no se repite.
CREATE UNIQUE INDEX uq_profiles_name ON profiles (lower(name));
