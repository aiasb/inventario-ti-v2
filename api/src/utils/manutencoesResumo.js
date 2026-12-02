import { query } from '../db.js';

export async function resumoMensalManutencoes(geotecnologia) {
  const table = geotecnologia ? 'manutencoes_radios' : 'manutencoes';
  const { rows } = await query(`
    WITH periodo AS (
      SELECT date_trunc('month', CURRENT_DATE)::date AS atual
    ), meses AS (
      SELECT generate_series(atual - interval '5 months', atual, interval '1 month') AS inicio
      FROM periodo
    )
    SELECT to_char(meses.inicio, 'YYYY-MM') AS mes,
           count(*) FILTER (WHERE m.tipo = 'Corretiva')::int AS corretiva,
           count(*) FILTER (WHERE m.tipo <> 'Corretiva')::int AS preventiva
    FROM meses
    LEFT JOIN ${table} m ON m.data >= meses.inicio AND m.data < meses.inicio + interval '1 month'
      AND m.deleted_at IS NULL
    GROUP BY meses.inicio
    ORDER BY meses.inicio
  `);
  return rows;
}
