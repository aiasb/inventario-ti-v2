import { createApp } from './app.js';
import { runMigrations } from './migrate.js';
import { query } from './db.js';
import { config } from './config.js';

async function main() {
  await runMigrations();
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_ACCOUNTS !== 'true') {
    const { rowCount } = await query(
      "SELECT 1 FROM usuarios WHERE ativo AND NOT bloqueado AND deleted_at IS NULL AND senha_hash = crypt($1, senha_hash) LIMIT 1",
      ['Usina@123']
    );
    if (rowCount) throw new Error('Altere as senhas de exemplo ou habilite ALLOW_DEMO_ACCOUNTS apenas para testes.');
  }
  // Chaves de idempotência só precisam sobreviver o suficiente para cobrir o
  // reenvio de operações da fila offline do app mobile — não há necessidade
  // de retê-las indefinidamente.
  await query(`DELETE FROM idempotency_keys WHERE created_at < now() - interval '7 days'`).catch((err) => {
    console.error('[api] falha ao limpar idempotency_keys antigas:', err);
  });
  const app = createApp();
  app.listen(config.port, () => {
    console.log(`[api] Inventário TI ouvindo na porta ${config.port}`);
    console.log(`[api] Documentação: http://localhost:${config.port}/api/docs`);
  });
}

main().catch((err) => {
  console.error('[api] falha ao iniciar:', err);
  process.exit(1);
});
