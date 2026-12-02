ALTER TABLE api_tokens
  ADD COLUMN empresas TEXT[] NOT NULL DEFAULT ARRAY['ti', 'geotecnologia']::TEXT[],
  ADD COLUMN permissoes JSONB NOT NULL DEFAULT '{"inventario":["ver"]}'::JSONB,
  ADD COLUMN expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days');
