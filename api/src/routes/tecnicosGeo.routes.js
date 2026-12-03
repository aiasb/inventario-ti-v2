import { badRequest } from '../utils/errors.js';
import { simpleCrudRouter } from './simpleCrud.js';

export default simpleCrudRouter({
  table: 'tecnicos_geo',
  columns: ['nome'],
  snakeToCamel: {},
  modulo: 'cadastrosGeo',
  empresa: 'geotecnologia',
  normalizeBody(body) {
    if (body.nome === undefined) return body;
    const nome = typeof body.nome === 'string' ? body.nome.trim() : '';
    if (!nome || nome.length > 160) throw badRequest('Informe um nome de técnico com até 160 caracteres.');
    return { ...body, nome };
  },
});
