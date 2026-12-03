import { AppState } from 'react-native';
import { useSyncExternalStore } from 'react';
import { ApiClientError } from '../api/client';
import { repository } from '../data/repository';
import { generateUuid } from './uuid';
import { loadQueue, saveQueue, loadTempIdMaps, saveTempIdMaps } from './queue';
import { QueuedOperation, StoredQueueItem, SyncState, TempIdMaps } from './types';

let queue: StoredQueueItem[] = [];
let tempIds: TempIdMaps = { equipamento: {}, termo: {}, radio: {}, os: {}, osRadio: {} };
let scope: string | null = null;
let activeFlush: Promise<void> | null = null;
let queueWrites: Promise<void> = Promise.resolve();
const pendingWrites = new Set<string>();
let appStateSubscription: ReturnType<typeof AppState.addEventListener> | null = null;
let flushing = false;
let timer: ReturnType<typeof setInterval> | null = null;

type Listener = (state: SyncState) => void;
type ProgressListener = () => void;

const listeners = new Set<Listener>();
const progressListeners = new Set<ProgressListener>();

// useSyncExternalStore exige que getSnapshot devolva a MESMA referência
// enquanto nada mudou (senão o React entende que a store muda a cada
// chamada e entra num loop de re-render — foi exatamente esse o bug: cada
// render recalculava um objeto/array novos, travando qualquer tela que usa
// useSyncState logo após o login, quando o Header passou a montar o
// SyncBanner). O snapshot só é recalculado dentro de notify().
let cachedState: SyncState = { syncing: false, pendingCount: 0, items: [], blockedItems: [] };

function computeState(): SyncState {
  return {
    syncing: flushing,
    pendingCount: queue.length,
    items: [...queue],
    blockedItems: queue.filter((i) => i.blocked),
  };
}

function getState(): SyncState {
  return cachedState;
}

function notify() {
  cachedState = computeState();
  listeners.forEach((fn) => fn(cachedState));
}

function notifyProgress() {
  progressListeners.forEach((fn) => fn());
}

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Chamado sempre que ao menos uma operação da fila sincroniza com sucesso —
 * o assinante (AppDataContext) deve buscar os dados atualizados do servidor. */
export function onProgress(fn: ProgressListener): () => void {
  progressListeners.add(fn);
  return () => progressListeners.delete(fn);
}

function ensureTimer() {
  if (timer || queue.length === 0) return;
  timer = setInterval(() => void flush(), 20000);
}

function clearTimerIfIdle() {
  if (timer && queue.every((i) => i.blocked)) {
    clearInterval(timer);
    timer = null;
  }
}

function persistQueue(sessionScope: string): Promise<void> {
  const snapshot = queue.map((item) => ({ ...item }));
  const write = queueWrites.then(() => saveQueue(sessionScope, snapshot));
  queueWrites = write.catch(() => {});
  return write;
}

export async function init(sessionScope: string): Promise<void> {
  await stop();
  [queue, tempIds] = await Promise.all([loadQueue(sessionScope), loadTempIdMaps(sessionScope)]);
  scope = sessionScope;
  ensureTimer();
  notify();
  appStateSubscription = AppState.addEventListener('change', (next) => {
    if (next === 'active') void flush();
  });

  void flush();
}

export async function stop(): Promise<void> {
  scope = null;
  if (timer) clearInterval(timer);
  timer = null;
  appStateSubscription?.remove();
  appStateSubscription = null;
  try {
    await activeFlush;
  } finally {
    await queueWrites;
    queue = [];
    tempIds = { equipamento: {}, termo: {}, radio: {}, os: {}, osRadio: {} };
    notify();
  }
}

function resolveId(kind: keyof TempIdMaps, id: number): number {
  if (id >= 0) return id;
  return tempIds[kind][id] ?? id;
}

interface DispatchOk {
  ok: true;
  tempId?: number;
  realId?: number;
}
interface DispatchNetworkError {
  ok: false;
  network: true;
}
interface DispatchBlocked {
  ok: false;
  network: false;
  message: string;
}

async function dispatchOnce(sessionScope: string, item: StoredQueueItem): Promise<DispatchOk | DispatchNetworkError | DispatchBlocked> {
  const idem = item.id;
  try {
    switch (item.op.kind) {
      case 'criarEquipamento': {
        const created = await repository.createEquipamento(item.op.input, idem);
        tempIds.equipamento[item.op.tempId] = created.id;
        await saveTempIdMaps(sessionScope, tempIds);
        return { ok: true, tempId: item.op.tempId, realId: created.id };
      }
      case 'editarEquipamento': {
        const id = resolveId('equipamento', item.op.equipamentoId);
        await repository.updateEquipamento(id, item.op.input, idem);
        return { ok: true };
      }
      case 'excluirEquipamento': {
        const id = resolveId('equipamento', item.op.equipamentoId);
        await repository.deleteEquipamento(id, idem);
        return { ok: true };
      }
      case 'abrirOs': {
        const equipamentoId = resolveId('equipamento', item.op.input.equipamentoId);
        const created = await repository.createManutencao({ ...item.op.input, equipamentoId }, idem);
        tempIds.os[item.op.tempId] = created.id;
        await saveTempIdMaps(sessionScope, tempIds);
        return { ok: true };
      }
      case 'criarTermo': {
        const eqIds = item.op.input.equipamentoIds?.length
          ? item.op.input.equipamentoIds.map((id) => resolveId('equipamento', id))
          : item.op.input.equipamentoId
          ? [resolveId('equipamento', item.op.input.equipamentoId)]
          : [];
        const created = await repository.createTermo({ ...item.op.input, equipamentoIds: eqIds }, idem);
        tempIds.termo[item.op.tempId] = created.id;
        await saveTempIdMaps(sessionScope, tempIds);
        return { ok: true, tempId: item.op.tempId, realId: created.id };
      }
      case 'alternarAssinaturaTermo': {
        const id = resolveId('termo', item.op.termoId);
        await repository.setTermoAssinatura(id, item.op.assinado, idem);
        return { ok: true };
      }
      case 'alternarDevolucaoTermo': {
        const id = resolveId('termo', item.op.termoId);
        await repository.setTermoDevolucao(id, item.op.devolvido, idem);
        return { ok: true };
      }
      case 'excluirTermo': {
        const id = resolveId('termo', item.op.termoId);
        await repository.deleteTermo(id, idem);
        return { ok: true };
      }
      case 'criarRadio': {
        const created = await repository.createRadio(item.op.input, idem);
        tempIds.radio[item.op.tempId] = created.id;
        await saveTempIdMaps(sessionScope, tempIds);
        return { ok: true, tempId: item.op.tempId, realId: created.id };
      }
      case 'editarRadio': {
        const id = resolveId('radio', item.op.radioId);
        await repository.updateRadio(id, item.op.input, idem);
        return { ok: true };
      }
      case 'excluirRadio': {
        const id = resolveId('radio', item.op.radioId);
        await repository.deleteRadio(id, idem);
        return { ok: true };
      }
      case 'abrirOsRadio': {
        const radioId = item.op.input.radioId !== undefined ? resolveId('radio', item.op.input.radioId) : undefined;
        const created = await repository.createManutencaoRadio({ ...item.op.input, radioId }, idem);
        tempIds.osRadio[item.op.tempId] = created.id;
        await saveTempIdMaps(sessionScope, tempIds);
        return { ok: true };
      }
      case 'alterarStatusOs': {
        await repository.updateManutencaoStatus(resolveId('os', item.op.manutencaoId), item.op.status, idem);
        return { ok: true };
      }
      case 'alterarStatusOsRadio': {
        await repository.updateManutencaoRadioStatus(resolveId('osRadio', item.op.manutencaoRadioId), item.op.status, item.op.insumoIds, idem, item.op.tecnicoId);
        return { ok: true };
      }
    }
  } catch (err) {
    if (err instanceof ApiClientError && (err.status === 0 || err.status === 401 || err.status >= 500)) {
      return { ok: false, network: true };
    }
    const message = err instanceof ApiClientError ? err.message : 'Erro inesperado ao sincronizar.';
    return { ok: false, network: false, message };
  }
}

/** Preserva a ordem das operações que afetam o mesmo registro. */
export function flush(): Promise<void> {
  if (activeFlush) return activeFlush;
  if (!scope) return Promise.resolve();
  activeFlush = processQueue(scope).finally(() => { activeFlush = null; });
  return activeFlush;
}

async function processQueue(sessionScope: string): Promise<void> {
  flushing = true;
  notify();
  let syncedCount = 0;

  try {
    for (const item of [...queue]) {
      if (scope !== sessionScope) break;
      const index = queue.indexOf(item);
      if (index < 0 || item.blocked || pendingWrites.has(item.id)) continue;
      const previous = queue.slice(0, index);
      if (previous.some(({ op }) => operationsOverlap(op, item.op))) continue;

      const result = await dispatchOnce(sessionScope, item);
      if (result.ok) {
        queue = queue.filter((entry) => entry !== item);
        syncedCount += 1;
        await persistQueue(sessionScope);
      } else if (result.network) {
        item.attempts += 1;
        item.lastError = 'Sem conexão com o servidor.';
        await persistQueue(sessionScope);
        break;
      } else {
        item.blocked = true;
        item.lastError = result.message;
        await persistQueue(sessionScope);
      }
    }
  } finally {
    flushing = false;
    clearTimerIfIdle();
    notify();
    if (scope === sessionScope && syncedCount > 0) notifyProgress();
  }
}

export async function retryNow(): Promise<void> {
  const sessionScope = scope;
  await activeFlush;
  if (!sessionScope || scope !== sessionScope) return;
  for (const item of queue) item.blocked = false;
  await persistQueue(sessionScope);
  if (scope === sessionScope) await flush();
}

export async function enqueue(op: QueuedOperation, id = generateUuid()): Promise<void> {
  const sessionScope = scope;
  if (!sessionScope) throw new Error('Sessão offline indisponível.');
  const item: StoredQueueItem = { id, createdAt: new Date().toISOString(), attempts: 0, op };
  pendingWrites.add(id);
  queue.push(item);
  try {
    await persistQueue(sessionScope);
  } catch {
    queue = queue.filter((entry) => entry !== item);
    throw new Error('Não foi possível salvar a operação neste dispositivo.');
  } finally {
    pendingWrites.delete(id);
  }
  if (scope !== sessionScope) throw new Error('A sessão foi alterada.');
  ensureTimer();
  notify();
  void flush();
}

/** Remove um item travado (erro definitivo) da fila a pedido do usuário.
 * Operações ainda na fila que dependessem do id temporário desse item
 * (uma criação) são removidas em cascata, já que essa dependência nunca vai
 * existir no servidor. Depois de descartar, o chamador deve rodar
 * `refresh()` do AppDataContext para realinhar o estado local com o
 * servidor (o objeto otimista correspondente não veio de lá, então some
 * sozinho da lista atualizada). */
export async function discardItem(id: string): Promise<void> {
  const sessionScope = scope;
  await activeFlush;
  if (!sessionScope || scope !== sessionScope) return;
  const idx = queue.findIndex((i) => i.id === id);
  if (idx === -1) return;
  const [removed] = queue.splice(idx, 1);

  const tempId = 'tempId' in removed.op ? removed.op.tempId : undefined;
  if (tempId !== undefined) {
    const discardedIds = new Set([tempId]);
    queue = queue.filter(({ op }) => {
      if (![...discardedIds].some((id) => dependsOnTempId(op, id))) return true;
      if ('tempId' in op) discardedIds.add(op.tempId);
      return false;
    });
  }

  await persistQueue(sessionScope);
  clearTimerIfIdle();
  notify();
  void flush();
}

function operationResources(op: QueuedOperation): string[] {
  if ('equipamentoId' in op) return ['equipamento/' + op.equipamentoId];
  if ('termoId' in op) return ['termo/' + op.termoId];
  if ('radioId' in op) return ['radio/' + op.radioId];
  switch (op.kind) {
    case 'criarEquipamento': return ['equipamento/' + op.tempId];
    case 'criarRadio': return ['radio/' + op.tempId];
    case 'criarTermo': return ['termo/' + op.tempId, ...(op.input.equipamentoIds ?? [op.input.equipamentoId]).map((id) => 'equipamento/' + id)];
    case 'abrirOs': return ['equipamento/' + op.input.equipamentoId, 'os/' + op.tempId];
    case 'abrirOsRadio': return ['radio/' + op.input.radioId, 'osRadio/' + op.tempId];
    case 'alterarStatusOs': return ['os/' + op.manutencaoId];
    case 'alterarStatusOsRadio': return ['osRadio/' + op.manutencaoRadioId];
  }
}

function operationsOverlap(first: QueuedOperation, second: QueuedOperation): boolean {
  const resources = operationResources(first);
  return operationResources(second).some((resource) => resources.includes(resource));
}

/** Cancela uma criação ainda não sincronizada (usado quando o usuário exclui,
 * antes de a rede voltar, algo que ele mesmo criou offline) — como nada foi
 * enviado ao servidor ainda, não há nada para desfazer lá, só remover da fila. */
export async function cancelPendingCreate(kind: 'equipamento' | 'termo' | 'radio', tempId: number): Promise<void> {
  const opKind = kind === 'equipamento' ? 'criarEquipamento' : kind === 'termo' ? 'criarTermo' : 'criarRadio';
  const item = queue.find((i) => i.op.kind === opKind && 'tempId' in i.op && i.op.tempId === tempId);
  if (item) await discardItem(item.id);
}

function dependsOnTempId(op: QueuedOperation, tempId: number): boolean {
  switch (op.kind) {
    case 'editarEquipamento':
    case 'excluirEquipamento':
      return op.equipamentoId === tempId;
    case 'criarTermo':
      return op.input.equipamentoIds?.includes(tempId) || op.input.equipamentoId === tempId;
    case 'abrirOs':
      return op.input.equipamentoId === tempId;
    case 'alternarAssinaturaTermo':
    case 'alternarDevolucaoTermo':
    case 'excluirTermo':
      return op.termoId === tempId;
    case 'editarRadio':
    case 'excluirRadio':
      return op.radioId === tempId;
    case 'abrirOsRadio':
      return op.input.radioId === tempId;
    case 'alterarStatusOs':
      return op.manutencaoId === tempId;
    case 'alterarStatusOsRadio':
      return op.manutencaoRadioId === tempId;
    default:
      return false;
  }
}

function subscribeForHook(onStoreChange: () => void): () => void {
  return subscribe(onStoreChange);
}

export function useSyncState(): SyncState {
  return useSyncExternalStore(subscribeForHook, getState, getState);
}
