import { Router } from 'express';
import { query } from '../db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { notFound, badRequest } from '../utils/errors.js';
import { EMPRESA_POR_MODULO_TOKEN, requireAuth, requirePermission } from '../middleware/auth.js';
import { generateApiToken } from '../utils/jwt.js';

const router = Router();

function mapRow(r) {
  return {
    id: r.id,
    nome: r.nome,
    tokenPrefix: r.token_prefix,
    revoked: r.revoked,
    ultimoUso: r.ultimo_uso,
    criadoPor: r.criado_por,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    empresas: r.empresas,
    permissoes: r.permissoes,
  };
}

/**
 * @openapi
 * /api-tokens:
 *   get:
 *     tags: [Integrações]
 *     summary: Lista tokens de API emitidos para o app Android
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Lista de tokens }
 */
router.get(
  '/',
  requireAuth,
  requirePermission('configuracoes', 'ver'),
  asyncHandler(async (req, res) => {
    const { rows } = await query(`SELECT * FROM api_tokens ORDER BY created_at DESC`);
    res.json({ data: rows.map(mapRow) });
  })
);

/**
 * @openapi
 * /api-tokens:
 *   post:
 *     tags: [Integrações]
 *     summary: Gera um novo token de API (exibido em texto puro apenas nesta resposta)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Token criado }
 */
router.post(
  '/',
  requireAuth,
  requirePermission('configuracoes', 'criar'),
  asyncHandler(async (req, res) => {
    const { nome, empresas = ['ti'], permissoes = { inventario: ['ver'] }, validadeDias = 30 } = req.body;
    if (!nome) throw badRequest('Informe um nome/descrição para o token.');
    if (!Array.isArray(empresas) || !empresas.length || empresas.some((empresa) => !['ti', 'geotecnologia'].includes(empresa))) {
      throw badRequest('Informe empresas válidas para o token.');
    }
    const modulos = await query('SELECT * FROM perfil_permissoes WHERE perfil_id = $1', [req.user.perfilId]);
    const permitidos = new Map(modulos.rows.map((row) => [row.modulo, row]));
    if (!permissoes || typeof permissoes !== 'object' || Array.isArray(permissoes) ||
        !Object.keys(permissoes).length || Object.entries(permissoes).some(([modulo, acoes]) =>
          !empresas.includes(EMPRESA_POR_MODULO_TOKEN[modulo]) || !Array.isArray(acoes) || !acoes.length ||
          acoes.some((acao) => !['ver', 'criar', 'editar', 'excluir'].includes(acao) ||
            !permitidos.get(modulo)?.['pode_' + acao]))) {
      throw badRequest('Informe módulos e ações válidos para o token.');
    }
    if (!Number.isInteger(validadeDias) || validadeDias < 1 || validadeDias > 365) {
      throw badRequest('A validade deve estar entre 1 e 365 dias.');
    }
    const { raw, prefix, hash } = generateApiToken();
    const { rows } = await query(
      `INSERT INTO api_tokens (nome, token_prefix, token_hash, criado_por, empresas, permissoes, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,now() + $7::int * interval '1 day') RETURNING *`,
      [nome, prefix, hash, req.user.id, empresas, JSON.stringify(permissoes), validadeDias]
    );
    res.status(201).json({ ...mapRow(rows[0]), token: raw });
  })
);

/**
 * @openapi
 * /api-tokens/{id}/revoke:
 *   patch:
 *     tags: [Integrações]
 *     summary: Revoga um token de API
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Token revogado }
 */
router.patch(
  '/:id/revoke',
  requireAuth,
  requirePermission('configuracoes', 'editar'),
  asyncHandler(async (req, res) => {
    const { rows } = await query(`UPDATE api_tokens SET revoked = TRUE WHERE id = $1 RETURNING *`, [req.params.id]);
    if (!rows[0]) throw notFound('Token');
    res.json(mapRow(rows[0]));
  })
);

router.delete(
  '/:id',
  requireAuth,
  requirePermission('configuracoes', 'excluir'),
  asyncHandler(async (req, res) => {
    const result = await query(`DELETE FROM api_tokens WHERE id = $1`, [req.params.id]);
    if (result.rowCount === 0) throw notFound('Token');
    res.status(204).send();
  })
);

export default router;
