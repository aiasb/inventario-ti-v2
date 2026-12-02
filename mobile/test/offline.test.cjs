const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');

function createEngine(repository) {
  const values = new Map();
  class ApiClientError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const mocks = {
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    react: {},
    '@react-native-async-storage/async-storage': {
      __esModule: true,
      default: {
        getItem: async (key) => values.get(key),
        setItem: async (key, value) => { values.set(key, value); },
      },
    },
    '../api/client': { ApiClientError },
    '../data/repository': { repository },
    './uuid': {},
  };
  const modules = new Map();
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} };
    modules.set(filename, module);
    const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const localRequire = (name) => Object.hasOwn(mocks, name) ? mocks[name] :
      load(path.resolve(path.dirname(filename), name + '.ts'));
    new Function('require', 'module', 'exports', outputText)(localRequire, module, module.exports);
    return module.exports;
  }
  const engine = load(path.resolve(__dirname, '../src/offline/syncEngine.ts'));
  const cache = load(path.resolve(__dirname, '../src/offline/cache.ts'));
  return { engine, cache, ApiClientError };
}

test('mantém snapshot e operações pendentes separados por conta e servidor', async () => {
  const calls = [];
  const { engine, cache, ApiClientError } = createEngine({
    async deleteEquipamento(id) {
      calls.push(id);
      throw new ApiClientError(0, 'sem rede');
    },
  });
  const first = cache.offlineScope('https://inventario.local', 1);
  const otherUser = cache.offlineScope('https://inventario.local', 2);
  const otherServer = cache.offlineScope('https://outro.local', 1);
  try {
    await engine.init(first);
    await cache.saveSnapshot(first, { equipamentos: [{ id: 42 }] });
    await engine.enqueue({ kind: 'excluirEquipamento', equipamentoId: 42 }, 'exclusao');
    await engine.flush();
    for (const scope of [otherUser, otherServer]) {
      await engine.init(scope);
      await engine.flush();
      assert.equal(await cache.loadSnapshot(scope), null);
    }
    assert.deepEqual(calls, [42]);
    await engine.init(first);
    await engine.flush();
    assert.deepEqual(calls, [42, 42]);
    assert.equal((await cache.loadSnapshot(first)).equipamentos[0].id, 42);
  } finally {
    await engine.stop();
  }
});

test('continua a fila quando há bloqueio e reprocessa dependências em ordem', async () => {
  let rejectCreate = true;
  const calls = [];
  const { engine, ApiClientError } = createEngine({
    async createManutencao() {
      calls.push('criar');
      if (rejectCreate) throw new ApiClientError(403, 'sem permissão');
      return { id: 17 };
    },
    async updateManutencaoStatus(id) { calls.push('status ' + id); },
    async deleteEquipamento(id) { calls.push('excluir ' + id); },
  });
  try {
    await engine.init('conta');
    await engine.enqueue({ kind: 'abrirOs', tempId: -1, input: { equipamentoId: 42 } }, 'nova-os');
    await engine.flush();
    await engine.enqueue({ kind: 'alterarStatusOs', manutencaoId: -1, status: 'Concluida' }, 'status-os');
    await engine.enqueue({ kind: 'excluirEquipamento', equipamentoId: 43 }, 'outra-operacao');
    await engine.flush();
    assert.deepEqual(calls, ['criar', 'excluir 43']);
    rejectCreate = false;
    await engine.retryNow();
    assert.deepEqual(calls, ['criar', 'excluir 43', 'criar', 'status 17']);
  } finally {
    await engine.stop();
  }
});
