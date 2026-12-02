const API_BASE = '/api/v1';

let accessToken = null;
localStorage.removeItem('iti_access_token');
localStorage.removeItem('iti_refresh_token');
const webSessionHeader = { 'X-Inventario-Session': 'web' };
let refreshPromise = null;
let onUnauthorized = null;

export function setTokens(tokens) {
  accessToken = tokens.accessToken ?? accessToken;
}

export function clearTokens() {
  accessToken = null;
}

export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

export async function doRefresh() {
  if (!refreshPromise) {
    const renew = () => fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: webSessionHeader,
    });
    refreshPromise = (navigator.locks ? navigator.locks.request('inventario-refresh', renew) : renew())
      .then(async (res) => {
        if (!res.ok) throw new Error('refresh falhou');
        const data = await res.json();
        setTokens(data);
        return data;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

export async function endSession() {
  try {
    await refreshPromise;
  } catch {
    // Mesmo se a renovação falhar, peça ao servidor para limpar o cookie.
  }
  const response = await fetch(`${API_BASE}/auth/logout`, { method: 'POST', headers: webSessionHeader });
  if (!response.ok) throw new Error('Não foi possível encerrar a sessão.');
  clearTokens();
}

async function request(path, { method = 'GET', body, headers = {}, isForm = false, retry = true } = {}) {
  const finalHeaders = { ...headers };
  if (path === '/auth/login') Object.assign(finalHeaders, webSessionHeader);
  if (!isForm) finalHeaders['Content-Type'] = 'application/json';
  if (accessToken) finalHeaders['Authorization'] = `Bearer ${accessToken}`;

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });

  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    try {
      await doRefresh();
      return request(path, { method, body, headers, isForm, retry: false });
    } catch {
      clearTokens();
      if (onUnauthorized) onUnauthorized();
      throw new ApiClientError(401, 'UNAUTHORIZED', 'Sessão expirada. Faça login novamente.');
    }
  }

  if (res.status === 204) return null;

  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const err = data?.error || {};
    if (res.status === 401 && onUnauthorized) onUnauthorized();
    throw new ApiClientError(res.status, err.code || 'ERROR', err.message || 'Erro inesperado.', err.details);
  }

  return data;
}

export class ApiClientError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function fetchBlob(path, retry = true) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
  });
  if (res.status === 401 && retry) {
    await doRefresh();
    return fetchBlob(path, false);
  }
  if (!res.ok) {
    let message = 'Não foi possível carregar o arquivo.';
    try {
      const data = await res.json();
      message = data?.error?.message || message;
    } catch {
      // resposta não era JSON (ex.: erro genérico do servidor)
    }
    throw new ApiClientError(res.status, 'DOWNLOAD_ERROR', message);
  }
  return res;
}

async function download(path, fallbackFilename) {
  const res = await fetchBlob(path);
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/);
  const filename = match?.[1] || fallbackFilename;

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function getBlob(path) {
  const res = await fetchBlob(path);
  return res.blob();
}

export const api = {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: 'POST', body }),
  put: (path, body) => request(path, { method: 'PUT', body }),
  patch: (path, body) => request(path, { method: 'PATCH', body }),
  delete: (path) => request(path, { method: 'DELETE' }),
  upload: (path, formData) => request(path, { method: 'POST', body: formData, isForm: true }),
  download,
  getBlob,
};

export function qs(params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, value);
  });
  const str = search.toString();
  return str ? `?${str}` : '';
}
