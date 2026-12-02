import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

// Use somente com uma instalação de teste que tenha as contas de demonstração.
test('autoriza a operação e grava uma única OS para dois envios simultâneos', async () => {
  const base = process.env.TEST_API_URL;
  assert.ok(base, 'Defina TEST_API_URL para a API de teste');
  async function request(path, method, body, token, key) {
    return fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
        ...(key && { 'Idempotency-Key': key }),
      },
      body: JSON.stringify(body),
    });
  }
  async function login(email) {
    const res = await request('/auth/login', 'POST', { email, senha: 'Usina@123' });
    assert.equal(res.status, 200);
    return (await res.json()).accessToken;
  }
  const admin = await login('rafael.almeida@usinacacu.com.br');
  const consulta = await login('camila.rezende@usinacacu.com.br');
  const lista = await request('/equipamentos', 'GET', undefined, admin);
  assert.equal(lista.status, 200);
  const equipamentoId = (await lista.json()).data[0].id;
  const key = randomUUID();
  const body = { equipamentoId, titulo: 'Teste ' + key, tipo: 'Preventiva' };
  const enviar = token => request('/manutencoes', 'POST', body, token, key);
  const responses = await Promise.all([enviar(admin), enviar(admin)]);
  const ids = [];
  try {
    for (const res of responses) {
      assert.equal(res.status, 201);
      ids.push((await res.json()).id);
    }
    assert.equal(ids[0], ids[1]);
    assert.equal((await enviar(consulta)).status, 403);
    assert.equal((await enviar()).status, 401);
    const conflito = await request('/manutencoes', 'POST', { ...body, titulo: 'Outro' }, admin, key);
    assert.equal(conflito.status, 409);
    const independent = await Promise.all([
      request('/manutencoes', 'POST', body, admin),
      request('/manutencoes', 'POST', body, admin, randomUUID()),
    ]);
    const orders = [];
    for (const res of independent) {
      if (res.status === 201) {
        const order = await res.json();
        ids.push(order.id);
        orders.push(order.os);
      }
    }
    assert.deepEqual(independent.map((res) => res.status), [201, 201]);
    assert.equal(new Set(orders).size, 2);
    const summary = await request('/manutencoes/resumo-mensal', 'GET', undefined, admin);
    assert.equal(summary.status, 200);
    const months = (await summary.json()).data;
    assert.equal(months.length, 6);
    assert.ok(months.at(-1).preventiva >= 3);
  } finally {
    for (const id of new Set(ids)) {
      assert.equal((await request('/manutencoes/' + id, 'DELETE', undefined, admin)).status, 204);
    }
  }
});

test('rotaciona sessões web no cookie e limita o token de integração ao escopo', async () => {
  const base = process.env.TEST_API_URL;
  assert.ok(base, 'Defina TEST_API_URL para a API de teste');
  const headers = { 'Content-Type': 'application/json', 'X-Inventario-Session': 'web' };
  const login = await fetch(base + '/auth/login', {
    method: 'POST', headers,
    body: JSON.stringify({ email: 'rafael.almeida@usinacacu.com.br', senha: 'Usina@123' }),
  });
  assert.equal(login.status, 200);
  const initial = await login.json();
  assert.equal(initial.refreshToken, undefined);
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  const rotations = await Promise.all(Array.from({ length: 2 }, () => fetch(base + '/auth/refresh', {
    method: 'POST', headers: { ...headers, Cookie: cookie.split(';')[0] },
  })));
  assert.deepEqual(rotations.map((res) => res.status).sort(), [200, 401]);
  const renewed = rotations.find((res) => res.ok);
  const bearer = { Authorization: 'Bearer ' + (await renewed.json()).accessToken, 'Content-Type': 'application/json' };
  const created = await fetch(base + '/api-tokens', {
    method: 'POST', headers: bearer, body: JSON.stringify({ nome: 'Validação ' + randomUUID() }),
  });
  assert.equal(created.status, 201);
  const integration = await created.json();
  try {
    const integrationHeaders = { Authorization: 'Bearer ' + integration.token };
    assert.equal((await fetch(base + '/equipamentos', { headers: integrationHeaders })).status, 200);
    assert.equal((await fetch(base + '/radios', { headers: integrationHeaders })).status, 403);
    assert.equal((await fetch(base + '/api-tokens', { headers: integrationHeaders })).status, 403);
    assert.equal((await fetch(new URL('/uploads/inexistente.jpg', base))).status, 401);
  } finally {
    assert.equal((await fetch(base + '/api-tokens/' + integration.id, { method: 'DELETE', headers: bearer })).status, 204);
    assert.equal((await fetch(base + '/auth/logout', {
      method: 'POST', headers: { ...headers, Cookie: renewed.headers.get('set-cookie').split(';')[0] },
    })).status, 204);
  }
});

test('exporta todos os rádios filtrados mesmo com mais de 200 resultados', async () => {
  const base = process.env.TEST_API_URL;
  assert.ok(base, 'Defina TEST_API_URL para a API de teste');
  const login = await fetch(base + '/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'rafael.almeida@usinacacu.com.br', senha: 'Usina@123' }),
  });
  assert.equal(login.status, 200);
  const { accessToken } = await login.json();
  const headers = { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' };
  const prefix = 'TESTE-' + randomUUID();
  const ids = [];
  try {
    for (let batch = 0; batch < 201; batch += 20) {
      const results = await Promise.allSettled(Array.from({ length: Math.min(20, 201 - batch) }, async (_, index) => {
        const response = await fetch(base + '/radios', {
          method: 'POST', headers, body: JSON.stringify({ numeroSerie: prefix + '-' + (batch + index) }),
        });
        assert.equal(response.status, 201);
        ids.push((await response.json()).id);
      }));
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
    }
    const filter = 'numeroSerie=' + prefix;
    const page = await fetch(base + '/radios?limit=200&page=2&' + filter, { headers });
    assert.equal(page.status, 200);
    const { data, meta } = await page.json();
    assert.equal(meta.total, 201);
    assert.equal(data.length, 1);
    const csv = await fetch(base + '/radios/export/csv?' + filter, { headers });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type'), /^text\/csv/);
    const records = (await csv.text()).split('\r\n').slice(1);
    assert.equal(records.length, 201);
    assert.ok(records.every((record) => record.startsWith('"' + prefix + '-')));
  } finally {
    for (let offset = 0; offset < ids.length; offset += 20) {
      const responses = await Promise.all(ids.slice(offset, offset + 20).map((id) =>
        fetch(base + '/radios/' + id, { method: 'DELETE', headers })));
      assert.ok(responses.every((response) => response.status === 204));
    }
  }
});
