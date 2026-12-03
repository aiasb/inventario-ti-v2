CREATE TABLE tecnicos_geo (
  id SERIAL PRIMARY KEY,
  nome VARCHAR(160) NOT NULL CHECK (btrim(nome) <> ''),
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX idx_tecnicos_geo_nome
  ON tecnicos_geo (lower(nome)) WHERE deleted_at IS NULL;

CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON tecnicos_geo
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE manutencoes_radios
  ADD COLUMN tecnico_id INTEGER REFERENCES tecnicos_geo(id);
