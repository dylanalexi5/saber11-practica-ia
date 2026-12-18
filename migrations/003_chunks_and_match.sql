-- 003: RAG (docs/04). Embeddings gemini-embedding-001 → 768 dim, normalizados L2 en ingesta y consulta.
-- hnsw (no ivfflat como en CNSC): funciona bien con tabla vacía y crece sin reindexar.
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

CREATE TABLE chunks (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         TEXT NOT NULL CHECK (kind IN ('taxonomia','pregunta_resuelta','teoria')),
  prueba       TEXT,
  taxonomy_ids TEXT[] NOT NULL DEFAULT '{}',
  ref_id       TEXT,                            -- id de pregunta / afirmación / ficha, para citar
  content      TEXT NOT NULL,                   -- con cabecera [Prueba | Competencia | Tema | Fuente]
  embedding    extensions.vector(768) NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_chunks_embedding ON chunks USING hnsw (embedding extensions.vector_cosine_ops);
CREATE INDEX idx_chunks_filter ON chunks (kind, prueba);

CREATE OR REPLACE FUNCTION match_chunks(
  query_embedding extensions.vector(768),
  match_count     INT   DEFAULT 5,
  match_threshold FLOAT DEFAULT 0.75,
  filter_prueba   TEXT  DEFAULT NULL
)
RETURNS TABLE (id UUID, kind TEXT, prueba TEXT, ref_id TEXT, content TEXT, similarity FLOAT)
LANGUAGE sql STABLE
SET search_path = public, extensions
AS $$
  SELECT c.id, c.kind, c.prueba, c.ref_id, c.content,
         1 - (c.embedding <=> query_embedding) AS similarity
  FROM chunks c
  WHERE (filter_prueba IS NULL OR c.prueba = filter_prueba)
    AND 1 - (c.embedding <=> query_embedding) >= match_threshold
  ORDER BY c.embedding <=> query_embedding
  LIMIT match_count;
$$;
