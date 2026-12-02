import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';

const SERVER_URL_KEY = '@inventario/serverUrl';
const ACCESS_TOKEN_KEY = 'iti_access_token';
const REFRESH_TOKEN_KEY = 'iti_refresh_token';
const SAVED_EMAIL_KEY = 'iti_saved_email';
const SAVED_SENHA_KEY = 'iti_saved_senha';

const DEFAULT_API_URL = (Constants.expoConfig?.extra?.apiUrl as string) || 'http://localhost:8080/api/v1';

// Sem isso, o fetch nativo espera o timeout de conexão TCP do SO (pode passar
// de 1 minuto num celular fora da rede do servidor) antes de cair no catch e
// liberar o modo offline — com o AbortController isso acontece em poucos
// segundos.
const REQUEST_TIMEOUT_MS = 8000;

function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

let apiBaseUrl = DEFAULT_API_URL;
let accessToken: string | null = null;
let refreshToken: string | null = null;
let refreshPromise: Promise<{ accessToken: string; refreshToken?: string }> | null = null;
let onUnauthorized: (() => void) | null = null;

export class ApiClientError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getApiBaseUrl(): string {
  return apiBaseUrl;
}

export async function setApiBaseUrl(url: string): Promise<void> {
  apiBaseUrl = url.trim().replace(/\/+$/, '');
  await AsyncStorage.setItem(SERVER_URL_KEY, apiBaseUrl);
}

export function getDefaultApiUrl(): string {
  return DEFAULT_API_URL;
}

/** Restaura URL do servidor e tokens salvos. Deve ser chamado uma vez, antes de renderizar o app. */
export async function bootstrapAuth(): Promise<boolean> {
  const savedUrl = await AsyncStorage.getItem(SERVER_URL_KEY);
  if (savedUrl) apiBaseUrl = savedUrl;

  const [savedAccess, savedRefresh] = await Promise.all([
    SecureStore.getItemAsync(ACCESS_TOKEN_KEY),
    SecureStore.getItemAsync(REFRESH_TOKEN_KEY),
  ]);
  accessToken = savedAccess;
  refreshToken = savedRefresh;
  return !!accessToken;
}

export async function setTokens(tokens: { accessToken?: string; refreshToken?: string }): Promise<void> {
  if (tokens.accessToken) {
    accessToken = tokens.accessToken;
    await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, tokens.accessToken);
  }
  if (tokens.refreshToken) {
    refreshToken = tokens.refreshToken;
    await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, tokens.refreshToken);
  }
}

export async function clearTokens(): Promise<void> {
  sessionVersion += 1;
  accessToken = null;
  refreshToken = null;
  try {
    await refreshPromise;
  } catch {
    // A renovação em andamento pertence à sessão encerrada.
  }
  await Promise.all([SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY), SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY)]);
}

let sessionVersion = 0;

export function getSessionVersion(): number {
  return sessionVersion;
}

export function hasAccessToken(): boolean {
  return !!accessToken;
}

/** Credenciais lembradas ficam no SecureStore (Keystore/Keychain, criptografado
 * em repouso) — nunca em AsyncStorage puro, que não é seguro para senhas. */
export async function saveCredentials(email: string, senha: string): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(SAVED_EMAIL_KEY, email),
    SecureStore.setItemAsync(SAVED_SENHA_KEY, senha),
  ]);
}

export async function getSavedCredentials(): Promise<{ email: string; senha: string } | null> {
  const [email, senha] = await Promise.all([
    SecureStore.getItemAsync(SAVED_EMAIL_KEY),
    SecureStore.getItemAsync(SAVED_SENHA_KEY),
  ]);
  return email && senha ? { email, senha } : null;
}

export async function clearSavedCredentials(): Promise<void> {
  await Promise.all([SecureStore.deleteItemAsync(SAVED_EMAIL_KEY), SecureStore.deleteItemAsync(SAVED_SENHA_KEY)]);
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

async function doRefresh(): Promise<{ accessToken: string; refreshToken?: string }> {
  if (!refreshToken) throw new Error('sem refresh token');
  if (!refreshPromise) {
    const version = sessionVersion;
    refreshPromise = fetchWithTimeout(`${apiBaseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    })
      .then(async (res) => {
        if (!res.ok) throw new ApiClientError(res.status, 'REFRESH_ERROR', 'Não foi possível renovar a sessão.');
        const data = await res.json();
        if (version !== sessionVersion) throw new Error('Sessão encerrada.');
        await setTokens(data);
        return data;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  isForm?: boolean;
  retry?: boolean;
  headers?: Record<string, string>;
}

async function request<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const version = sessionVersion;
  const { method = 'GET', body, isForm = false, retry = true } = options;
  const headers: Record<string, string> = { ...options.headers };
  if (!isForm) headers['Content-Type'] = 'application/json';
  if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;

  let res: Response;
  try {
    res = await fetchWithTimeout(`${apiBaseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : isForm ? (body as BodyInit) : JSON.stringify(body),
    });
  } catch {
    throw new ApiClientError(0, 'NETWORK_ERROR', `Não foi possível conectar ao servidor (${apiBaseUrl}). Verifique o endereço configurado e a rede.`);
  }

  if (version !== sessionVersion) throw new ApiClientError(401, 'SESSION_CHANGED', 'A sessão foi alterada.');
  if (res.status === 401 && retry && refreshToken && path !== '/auth/login') {
    try {
      await doRefresh();
      if (version !== sessionVersion) throw new Error('Sessão encerrada.');
      return request<T>(path, { ...options, retry: false });
    } catch (err) {
      if (version !== sessionVersion) throw new ApiClientError(401, 'SESSION_CHANGED', 'A sessão foi alterada.');
      if (!(err instanceof ApiClientError) || err.status >= 500) {
        throw new ApiClientError(0, 'NETWORK_ERROR', 'Não foi possível renovar a sessão agora.');
      }
      await clearTokens();
      if (onUnauthorized) onUnauthorized();
      throw new ApiClientError(401, 'UNAUTHORIZED', 'Sessão expirada. Faça login novamente.');
    }
  }

  if (res.status === 204) return null as T;

  let data: any = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (version !== sessionVersion) throw new ApiClientError(401, 'SESSION_CHANGED', 'A sessão foi alterada.');

  if (!res.ok) {
    const err = data?.error || {};
    if (res.status === 401 && onUnauthorized) onUnauthorized();
    throw new ApiClientError(res.status, err.code || 'ERROR', err.message || 'Erro inesperado.', err.details);
  }

  return data as T;
}

export const api = {
  get: <T = any>(path: string) => request<T>(path),
  post: <T = any>(path: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>(path, { method: 'POST', body, headers }),
  put: <T = any>(path: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>(path, { method: 'PUT', body, headers }),
  patch: <T = any>(path: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>(path, { method: 'PATCH', body, headers }),
  delete: <T = any>(path: string, headers?: Record<string, string>) =>
    request<T>(path, { method: 'DELETE', headers }),
};

export function qs(params: Record<string, unknown> = {}): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  });
  const str = search.toString();
  return str ? `?${str}` : '';
}
