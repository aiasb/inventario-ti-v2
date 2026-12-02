import { loadJson, saveJson } from './storage';
import { StoredQueueItem, TempIdMaps } from './types';

const QUEUE_KEY = 'queue';
const TEMP_IDS_KEY = 'tempIds';

export async function loadQueue(scope: string): Promise<StoredQueueItem[]> {
  return loadJson<StoredQueueItem[]>(scope + '/' + QUEUE_KEY, []);
}

export async function saveQueue(scope: string, items: StoredQueueItem[]): Promise<void> {
  await saveJson(scope + '/' + QUEUE_KEY, items);
}

export async function loadTempIdMaps(scope: string): Promise<TempIdMaps> {
  // Mescla com o default: um app já instalado pode ter persistido o mapa
  // antes da chave "radio" existir, e faltar a chave quebraria o acesso
  // `tempIds.radio[...]` em runtime.
  const loaded = await loadJson<Partial<TempIdMaps>>(scope + '/' + TEMP_IDS_KEY, {});
  return { equipamento: {}, termo: {}, radio: {}, os: {}, osRadio: {}, ...loaded };
}

export async function saveTempIdMaps(scope: string, maps: TempIdMaps): Promise<void> {
  await saveJson(scope + '/' + TEMP_IDS_KEY, maps);
}
