import { idempotentHandler } from '../middleware/idempotency.js';
import { Router } from 'express';
import fs from 'node:fs';
import { query, transaction } from '../db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { notFound, badRequest } from '../utils/errors.js';
import { parsePagination, buildSort, paginatedResponse } from '../utils/pagination.js';
import { requireAuth, requirePermission, requireEmpresa } from '../middleware/auth.js';
import { formatDateBR } from '../utils/formatDate.js';
import { renderDocxTemplate, renderDocxTemplateToHtml } from '../utils/docx.js';
import { renderTermoPdf } from '../utils/pdf.js';
import { convertDocxBufferToPdf } from '../utils/libreoffice.js';

const router = Router();

const SORT_COLUMNS = { numero: 't.numero', colaborador: 't.colaborador', data: 't.data', updatedAt: 't.updated_at' };

function mapTermo(row) {
  return {
    id: row.id,
    numero: row.numero,
    colaborador: row.colaborador,
    cargo: row.cargo,
    data: row.data,
    observacoes: row.observacoes,
    assinado: row.assinado,
    dataAssinatura: row.data_assinatura,
    devolvido: row.devolvido,
    dataDevolucao: row.data_devolucao,
    modelo: row.modelo_id
      ? { id: row.modelo_id, nome: row.modelo_nome, texto: row.modelo_texto, temArquivo: !!row.modelo_arquivo_path }
      : null,
    responsavel: row.responsavel_id
      ? { id: row.responsavel_id, nome: row.resp_nome, cpf: row.resp_cpf, matricula: row.resp_matricula, setor: row.resp_setor_nome }
      : null,
    equipamentos: row.equipamentos.map((e) => ({
      id: e.id, serial: e.serial, modelo: e.modelo,
      hostname: e.hostname, imei: e.imei, tipo: e.tipo_nome,
    })),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const BASE_SELECT = `
  SELECT t.*, tm.nome AS modelo_nome, tm.texto AS modelo_texto, tm.arquivo_path AS modelo_arquivo_path,
         resp.nome AS resp_nome, resp.cpf AS resp_cpf, resp.matricula AS resp_matricula, rs.nome AS resp_setor_nome,
         COALESCE(eq.equipamentos, '[]'::jsonb) AS equipamentos
  FROM termos t
  LEFT JOIN termo_modelos tm ON tm.id = t.modelo_id
  LEFT JOIN responsaveis resp ON resp.id = t.responsavel_id
  LEFT JOIN setores rs ON rs.id = resp.setor_id
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(item ORDER BY item.id) AS equipamentos
    FROM (
      SELECT e.id, e.serial, e.modelo, e.hostname, e.imei, tipo.nome AS tipo_nome
      FROM termo_equipamentos te
      JOIN equipamentos e ON e.id = te.equipamento_id
      LEFT JOIN tipos_equipamento tipo ON tipo.id = e.tipo_id
      WHERE te.termo_id = t.id
    ) item
  ) eq ON TRUE
`;

async function nextNumero() {
  await query('SELECT pg_advisory_xact_lock(82103, 3)');
  const { rows } = await query(`SELECT numero FROM termos ORDER BY id DESC LIMIT 1`);
  const last = rows[0]?.numero;
  const n = last ? parseInt(last.replace('TERMO-', ''), 10) + 1 : 1;
  return `TERMO-${String(n).padStart(4, '0')}`;
}

/**
 * @openapi
 * /termos:
 *   get:
 *     tags: [Termos]
 *     summary: Lista termos de responsabilidade
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Lista paginada de termos }
 */
router.get(
  '/',
  requireAuth,
  requireEmpresa('ti'),
  requirePermission('termos', 'ver'),
  asyncHandler(async (req, res) => {
    const { q, assinado } = req.query;
    const { page, limit, offset } = parsePagination(req.query);
    const orderBy = buildSort(req.query, SORT_COLUMNS, 't.data DESC'.split(' ')[0]);

    const conditions = ['t.deleted_at IS NULL'];
    const params = [];
    if (assinado !== undefined) {
      params.push(assinado === 'true');
      conditions.push(`t.assinado = $${params.length}`);
    }
    if (q) {
      params.push(`%${q}%`);
      const idx = params.length;
      conditions.push(`(t.numero ILIKE $${idx} OR t.colaborador ILIKE $${idx})`);
    }
    const where = `WHERE ${conditions.join(' AND ')}`;
    const { rows: countRows } = await query(`SELECT COUNT(*) FROM termos t ${where}`, params);
    const total = parseInt(countRows[0].count, 10);

    params.push(limit, offset);
    const { rows } = await query(
      `${BASE_SELECT} ${where} ORDER BY ${orderBy}, t.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const data = rows.map(mapTermo);
    res.json(paginatedResponse({ data, total, page, limit }));
  })
);

router.get(
  '/:id',
  requireAuth,
  requireEmpresa('ti'),
  requirePermission('termos', 'ver'),
  asyncHandler(async (req, res) => {
    const { rows } = await query(`${BASE_SELECT} WHERE t.id = $1 AND t.deleted_at IS NULL`, [req.params.id]);
    if (!rows[0]) throw notFound('Termo');
    res.json(await mapTermo(rows[0]));
  })
);

/**
 * @openapi
 * /termos:
 *   post:
 *     tags: [Termos]
 *     summary: Cria um termo de responsabilidade vinculando equipamentos
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: Termo criado }
 */
router.post(
  '/',
  requireAuth,
  requireEmpresa('ti'),
  requirePermission('termos', 'criar'),
  idempotentHandler(async (req, res) => {
    const { colaborador, cargo, data, observacoes, equipamentoIds, modeloId, responsavelId } = req.body;
    if (!colaborador || !Array.isArray(equipamentoIds) || equipamentoIds.length === 0) {
      throw badRequest('Campos obrigatórios: colaborador e ao menos um equipamentoId.');
    }

    const termo = await transaction(async () => {
      const numero = await nextNumero();
      const { rows } = await query(
        `INSERT INTO termos (numero, colaborador, cargo, data, observacoes, modelo_id, responsavel_id)
         VALUES ($1,$2,$3,COALESCE($4,CURRENT_DATE),$5,$6,$7) RETURNING id`,
        [numero, colaborador, cargo || null, data || null, observacoes || null, modeloId || null, responsavelId || null]
      );
      const termoId = rows[0].id;
      for (const equipamentoId of equipamentoIds) {
        await query(`INSERT INTO termo_equipamentos (termo_id, equipamento_id) VALUES ($1,$2)`, [
          termoId, equipamentoId,
        ]);
      }

      const { rows: created } = await query(`${BASE_SELECT} WHERE t.id = $1`, [termoId]);
      return mapTermo(created[0]);
    });
    res.status(201).json(termo);
  })
);

router.put(
  '/:id',
  requireAuth,
  requireEmpresa('ti'),
  requirePermission('termos', 'editar'),
  idempotentHandler(async (req, res) => {
    const existing = await query(`SELECT id FROM termos WHERE id = $1 AND deleted_at IS NULL`, [req.params.id]);
    if (!existing.rows[0]) throw notFound('Termo');

    const { equipamentoIds } = req.body;
    await transaction(async () => {
      const fields = {
        colaborador: 'colaborador', cargo: 'cargo', data: 'data', observacoes: 'observacoes',
        modeloId: 'modelo_id', assinado: 'assinado', dataAssinatura: 'data_assinatura',
        responsavelId: 'responsavel_id', devolvido: 'devolvido', dataDevolucao: 'data_devolucao',
      };
      const sets = [];
      const params = [];
      for (const [key, column] of Object.entries(fields)) {
        if (req.body[key] !== undefined) {
          params.push(req.body[key] === '' ? null : req.body[key]);
          sets.push(`${column} = $${params.length}`);
        }
      }
      if (sets.length > 0) {
        params.push(req.params.id);
        await query(`UPDATE termos SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
      }
      if (Array.isArray(equipamentoIds)) {
        await query(`DELETE FROM termo_equipamentos WHERE termo_id = $1`, [req.params.id]);
        for (const equipamentoId of equipamentoIds) {
          await query(`INSERT INTO termo_equipamentos (termo_id, equipamento_id) VALUES ($1,$2)`, [
            req.params.id, equipamentoId,
          ]);
        }
      }
    });

    const { rows } = await query(`${BASE_SELECT} WHERE t.id = $1`, [req.params.id]);
    res.json(await mapTermo(rows[0]));
  })
);

function buildTermoTemplateData(termo) {
  const seriais = termo.equipamentos.map((e) => e.serial).join(' + ');
  const modelosEquip = termo.equipamentos.map((e) => e.modelo).join(' + ');
  const imeis = termo.equipamentos.map((e) => e.imei).filter(Boolean).join(' + ');
  const listaEquipamentos = termo.equipamentos
    .map((e) => `${e.modelo} (${e.serial})`)
    .join('\n');

  return {
    numero: termo.numero,
    nome: termo.colaborador,
    cargo: termo.cargo || '',
    data: formatDateBR(termo.data),
    status: termo.assinado ? 'Assinado' : 'Pendente',
    data_assinatura: formatDateBR(termo.dataAssinatura),
    cpf: termo.responsavel?.cpf || '',
    matricula: termo.responsavel?.matricula || '',
    setor: termo.responsavel?.setor || '',
    observacoes: termo.observacoes || '',
    serial: seriais,
    imei: imeis,
    modelo: modelosEquip,
    equipamentos: listaEquipamentos,
  };
}

async function loadTermoParaDocumento(id) {
  const { rows } = await query(`${BASE_SELECT} WHERE t.id = $1 AND t.deleted_at IS NULL`, [id]);
  const row = rows[0];
  if (!row) throw notFound('Termo');
  if (!row.modelo_arquivo_path) {
    throw badRequest('Este termo não está vinculado a um modelo com arquivo .docx enviado.');
  }
  if (!fs.existsSync(row.modelo_arquivo_path)) {
    throw notFound('Arquivo do modelo');
  }

  const termo = await mapTermo(row);
  const data = buildTermoTemplateData(termo);
  return { termo, templatePath: row.modelo_arquivo_path, data };
}

/**
 * @openapi
 * /termos/{id}/documento:
 *   get:
 *     tags: [Termos]
 *     summary: Gera o termo preenchido a partir do modelo .docx vinculado, substituindo variáveis (%nome%, %cpf%, %serial% etc.)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Arquivo .docx gerado }
 *       404: { description: Termo, modelo ou arquivo .docx não encontrado }
 */
router.get(
  '/:id/documento',
  requireAuth,
  requireEmpresa('ti'),
  requirePermission('termos', 'ver'),
  asyncHandler(async (req, res) => {
    const { termo, templatePath, data } = await loadTermoParaDocumento(req.params.id);
    const buffer = renderDocxTemplate(templatePath, data);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${termo.numero}.docx"`);
    res.send(buffer);
  })
);

/**
 * @openapi
 * /termos/{id}/documento/preview:
 *   get:
 *     tags: [Termos]
 *     summary: Prévia em HTML do termo preenchido a partir do modelo .docx (mesma formatação básica do Word, para visualizar/imprimir sem baixar o arquivo)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: HTML gerado }
 *       404: { description: Termo, modelo ou arquivo .docx não encontrado }
 */
router.get(
  '/:id/documento/preview',
  requireAuth,
  requireEmpresa('ti'),
  requirePermission('termos', 'ver'),
  asyncHandler(async (req, res) => {
    const { templatePath, data } = await loadTermoParaDocumento(req.params.id);
    const html = await renderDocxTemplateToHtml(templatePath, data);
    res.json({ html });
  })
);

/**
 * @openapi
 * /termos/{id}/documento/pdf:
 *   get:
 *     tags: [Termos]
 *     summary: Gera o termo em PDF — a partir do modelo .docx vinculado (preservando a formatação original), quando houver; caso contrário, um PDF simples com os dados cadastrados
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Arquivo PDF gerado }
 *       404: { description: Termo não encontrado }
 */
router.get(
  '/:id/documento/pdf',
  requireAuth,
  requireEmpresa('ti'),
  requirePermission('termos', 'ver'),
  asyncHandler(async (req, res) => {
    const { rows } = await query(`${BASE_SELECT} WHERE t.id = $1 AND t.deleted_at IS NULL`, [req.params.id]);
    if (!rows[0]) throw notFound('Termo');
    const row = rows[0];
    const termo = await mapTermo(row);

    let buffer;
    if (row.modelo_arquivo_path && fs.existsSync(row.modelo_arquivo_path)) {
      const data = buildTermoTemplateData(termo);
      const docxBuffer = renderDocxTemplate(row.modelo_arquivo_path, data);
      buffer = await convertDocxBufferToPdf(docxBuffer);
    } else {
      buffer = await renderTermoPdf(termo);
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${termo.numero}.pdf"`);
    res.send(buffer);
  })
);

/**
 * @openapi
 * /termos/{id}/assinatura:
 *   patch:
 *     tags: [Termos]
 *     summary: Marca ou desmarca um termo como assinado
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Termo atualizado }
 */
router.patch(
  '/:id/assinatura',
  requireAuth,
  requireEmpresa('ti'),
  requirePermission('termos', 'editar'),
  idempotentHandler(async (req, res) => {
    const { assinado } = req.body;
    if (typeof assinado !== 'boolean') throw badRequest('Informe "assinado" como booleano.');
    const result = await query(
      `UPDATE termos SET assinado = $1, data_assinatura = CASE WHEN $1 THEN COALESCE(data_assinatura, CURRENT_DATE) ELSE NULL END
       WHERE id = $2 AND deleted_at IS NULL`,
      [assinado, req.params.id]
    );
    if (result.rowCount === 0) throw notFound('Termo');
    const { rows } = await query(`${BASE_SELECT} WHERE t.id = $1`, [req.params.id]);
    res.json(await mapTermo(rows[0]));
  })
);

/**
 * @openapi
 * /termos/{id}/devolucao:
 *   patch:
 *     tags: [Termos]
 *     summary: Marca ou desmarca a devolução dos equipamentos do termo, encerrando a responsabilidade
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Termo atualizado }
 */
router.patch(
  '/:id/devolucao',
  requireAuth,
  requireEmpresa('ti'),
  requirePermission('termos', 'editar'),
  idempotentHandler(async (req, res) => {
    const { devolvido } = req.body;
    if (typeof devolvido !== 'boolean') throw badRequest('Informe "devolvido" como booleano.');
    const result = await query(
      `UPDATE termos SET devolvido = $1, data_devolucao = CASE WHEN $1 THEN COALESCE(data_devolucao, CURRENT_DATE) ELSE NULL END
       WHERE id = $2 AND deleted_at IS NULL`,
      [devolvido, req.params.id]
    );
    if (result.rowCount === 0) throw notFound('Termo');
    const { rows } = await query(`${BASE_SELECT} WHERE t.id = $1`, [req.params.id]);
    res.json(await mapTermo(rows[0]));
  })
);

router.delete(
  '/:id',
  requireAuth,
  requireEmpresa('ti'),
  requirePermission('termos', 'excluir'),
  idempotentHandler(async (req, res) => {
    const result = await query(`UPDATE termos SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL`, [req.params.id]);
    if (result.rowCount === 0) throw notFound('Termo');
    res.status(204).send();
  })
);

export default router;
