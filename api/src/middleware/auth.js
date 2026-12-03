import { verifyToken, hashToken } from '../utils/jwt.js';
import { unauthorized, forbidden } from '../utils/errors.js';
import { query } from '../db.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const requireAuth = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    throw unauthorized('Token de acesso ausente.');
  }

  // Token de API de longa duração (uso futuro pelo app Android)
  if (token.startsWith('iti_')) {
    const hash = hashToken(token);
    const { rows } = await query(
      `SELECT t.id, t.nome, t.permissoes, u.id AS usuario_id, u.perfil_id,
         ARRAY(SELECT e.slug FROM usuario_empresas ue JOIN empresas e ON e.id = ue.empresa_id
               WHERE ue.usuario_id = u.id AND e.ativo AND e.slug = ANY(t.empresas)) AS empresas
       FROM api_tokens t JOIN usuarios u ON u.id = t.criado_por
       WHERE t.token_hash = $1 AND NOT t.revoked AND t.expires_at > now()
         AND u.ativo AND NOT u.bloqueado AND u.deleted_at IS NULL`,
      [hash]
    );
    const apiToken = rows[0];
    if (!apiToken) {
      throw unauthorized('Token de API inválido ou revogado.');
    }
    query(`UPDATE api_tokens SET ultimo_uso = now() WHERE id = $1`, [apiToken.id]).catch(() => {});
    req.user = {
      id: apiToken.usuario_id, nome: apiToken.nome, perfilId: apiToken.perfil_id,
      viaApiToken: true, apiTokenId: apiToken.id,
      tokenEmpresas: apiToken.empresas, tokenPermissoes: apiToken.permissoes,
    };
    return next();
  }

  try {
    const payload = verifyToken(token);
    if (payload.type !== 'access') throw new Error('tipo de token inválido');
    const { rows: [account] } = await query(
      'SELECT u.perfil_id, p.nome AS perfil FROM usuarios u JOIN perfis p ON p.id = u.perfil_id WHERE u.id = $1 AND u.ativo AND NOT u.bloqueado AND u.deleted_at IS NULL',
      [payload.sub]
    );
    if (!account) throw unauthorized('Conta indisponivel.');
    req.user = {
      id: payload.sub,
      email: payload.email,
      perfil: account.perfil,
      perfilId: account.perfil_id,
      nome: payload.nome,
    };
    return next();
  } catch {
    throw unauthorized('Token de acesso inválido ou expirado.');
  }
});

const ACAO_COLUMN = { ver: 'pode_ver', criar: 'pode_criar', editar: 'pode_editar', excluir: 'pode_excluir' };

export const EMPRESA_POR_MODULO_TOKEN = Object.freeze({
  inventario: 'ti', manutencoes: 'ti', termos: 'ti', responsaveis: 'ti', cadastros: 'ti',
  radios: 'geotecnologia', manutencoesRadios: 'geotecnologia', ocorrencias: 'geotecnologia',
  cadastrosGeo: 'geotecnologia', colaboradores: 'geotecnologia', responsaveisGeo: 'geotecnologia',
});

function tokenAllows(user, modulo, acao) {
  return !user?.viaApiToken || (
    user.tokenEmpresas.includes(EMPRESA_POR_MODULO_TOKEN[modulo]) &&
    user.tokenPermissoes[modulo]?.includes(acao)
  );
}

/**
 * Verifica, em tempo real, se o perfil do usuário autenticado tem a
 * permissão pedida para o módulo informado (tabela perfil_permissoes).
 * Uma lista de ações permite o acesso quando ao menos uma delas é autorizada.
 * A checagem consulta o banco a cada requisição (em vez de embutir
 * as permissões no JWT) para que mudanças feitas na tela de Perfis de
 * acesso valham imediatamente, sem exigir novo login.
 */
export const requirePermission = (modulo, acao) =>
  asyncHandler(async (req, res, next) => {
    const actions = Array.isArray(acao) ? acao : [acao];
    const columns = actions
      .filter((action) => Object.hasOwn(ACAO_COLUMN, action) && tokenAllows(req.user, modulo, action))
      .map((action) => ACAO_COLUMN[action]);
    if (!req.user?.perfilId || columns.length === 0) {
      throw forbidden('Seu perfil não tem permissão para executar esta ação.');
    }
    const { rows } = await query(
      `SELECT (${columns.join(' OR ')}) AS permitido FROM perfil_permissoes WHERE perfil_id = $1 AND modulo = $2`,
      [req.user.perfilId, modulo]
    );
    if (!rows[0]?.permitido) {
      throw forbidden('Seu perfil não tem permissão para executar esta ação.');
    }
    next();
  });

/**
 * Como requirePermission, mas libera se o perfil tiver a permissão em
 * QUALQUER um dos módulos informados — usado por cadastros compartilhados
 * entre TI e Geotecnologia (ex.: Status), geridos tanto por quem só tem
 * "cadastros" (TI) quanto por quem só tem "cadastrosGeo" (Geotecnologia).
 */
export const requireAnyPermission = (modulos, acao) =>
  asyncHandler(async (req, res, next) => {
    const allowed = modulos.filter((modulo) => tokenAllows(req.user, modulo, acao));
    const column = ACAO_COLUMN[acao];
    if (!req.user?.perfilId || !column || !allowed.length) {
      throw forbidden('Seu perfil não tem permissão para executar esta ação.');
    }
    const { rows } = await query(
      `SELECT 1 FROM perfil_permissoes WHERE perfil_id = $1 AND modulo = ANY($2::text[]) AND ${column} = TRUE`,
      [req.user.perfilId, allowed]
    );
    if (!rows[0]) {
      throw forbidden('Seu perfil não tem permissão para executar esta ação.');
    }
    next();
  });

/**
 * Verifica se o usuário autenticado tem acesso à empresa informada (tabela
 * usuario_empresas) — controla se ele pode ver/editar dados de TI ou de
 * Geotecnologia, independente do que seu perfil permite dentro do módulo.
 */
export const requireEmpresa = (slug) =>
  asyncHandler(async (req, res, next) => {
    if (!req.user?.id || (req.user.viaApiToken && !req.user.tokenEmpresas.includes(slug))) {
      throw forbidden('Você não tem acesso a esta empresa.');
    }
    const { rows } = await query(
      `SELECT 1 FROM usuario_empresas ue
       JOIN empresas e ON e.id = ue.empresa_id
       WHERE ue.usuario_id = $1 AND e.slug = $2`,
      [req.user.id, slug]
    );
    if (!rows[0]) {
      throw forbidden('Você não tem acesso a esta empresa.');
    }
    next();
  });
