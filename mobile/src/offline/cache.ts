import { loadJson, saveJson } from './storage';
import {
  AreaGeo,
  Equipamento,
  Fornecedor,
  Frota,
  Insumo,
  ManutencaoRadio,
  Manutencao,
  Radio,
  Responsavel,
  ResponsavelGeo,
  Setor,
  Termo,
  TermoModelo,
  TipoEquipamento,
} from '../types/models';

export interface AppDataSnapshot {
  equipamentos: Equipamento[];
  manutencoes: Manutencao[];
  responsaveis: Responsavel[];
  setores: Setor[];
  fornecedores?: Fornecedor[];
  tiposEquipamento: TipoEquipamento[];
  termos: Termo[];
  termoModelos: TermoModelo[];
  radios: Radio[];
  frotas: Frota[];
  areasGeo: AreaGeo[];
  responsaveisGeo: ResponsavelGeo[];
  manutencoesRadios: ManutencaoRadio[];
  insumos: Insumo[];
  savedAt: string;
}

const KEY = 'snapshot';

/** Último conjunto de dados obtido com sucesso do servidor — usado para
 * abrir o app já com conteúdo quando não há rede disponível. Os campos de
 * Geotecnologia usam fallback `[]` porque um snapshot salvo antes dessas
 * chaves existirem não as teria. */
export function offlineScope(serverUrl: string, userId: number) {
  return 'v2/' + encodeURIComponent(serverUrl) + '/' + userId;
}

export async function loadSnapshot(scope: string): Promise<AppDataSnapshot | null> {
  const snap = await loadJson<Partial<AppDataSnapshot> | null>(scope + '/' + KEY, null);
  if (!snap) return null;
  return {
    equipamentos: [], manutencoes: [], responsaveis: [], setores: [], fornecedores: [], tiposEquipamento: [],
    termos: [], termoModelos: [], radios: [], frotas: [], areasGeo: [], responsaveisGeo: [],
    manutencoesRadios: [], insumos: [], savedAt: '',
    ...snap,
  };
}

export async function saveSnapshot(scope: string, snapshot: Omit<AppDataSnapshot, 'savedAt'>): Promise<void> {
  await saveJson(scope + '/' + KEY, { ...snapshot, savedAt: new Date().toISOString() });
}
