import { createHash } from 'node:crypto';
import { query, transaction } from '../db.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function idempotentHandler(handler) {
  return asyncHandler(async (req, res) => {
    const key = req.get('Idempotency-Key');
    if (key && !uuid.test(key)) return res.status(400).json({ error: { message: 'Idempotency-Key inválida.' } });
    const actor = req.user.viaApiToken ? 'token/' + req.user.apiTokenId : 'usuario/' + req.user.id;
    const hash = createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    const result = await transaction(async () => {
      let saved;
      if (key) {
        await query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key.toLowerCase()]);
        const { rows } = await query('SELECT * FROM idempotency_keys WHERE key = $1', [key]);
        saved = rows[0];
      }
      if (saved) {
        if (saved.actor !== actor || saved.method !== req.method || saved.path !== req.originalUrl || saved.request_hash !== hash) {
          return { status: 409, body: { error: { message: 'Chave já utilizada em outra operação.' } } };
        }
        return { status: saved.status_code, body: saved.response_body };
      }
      const response = { status: 200, body: null };
      const buffered = {
        status(code) { response.status = code; return this; },
        json(body) { response.body = body; },
        send(body) { response.body = body ?? null; },
      };
      await handler(req, buffered);
      if (key) await query(
        'INSERT INTO idempotency_keys (key, actor, method, path, request_hash, status_code, response_body) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [key, actor, req.method, req.originalUrl, hash, response.status, JSON.stringify(response.body)]
      );
      return response;
    });
    res.status(result.status);
    if (result.status === 204) return res.end();
    res.json(result.body);
  });
}
