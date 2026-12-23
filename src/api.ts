/** Every call to the API carries the app header (CSRF guard) and reports a lost session. */
export const APP_HEADERS = { 'x-roots-request': '1' };
export const UNAUTHORIZED_EVENT = 'roots:unauthorized';

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(path, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers: { ...APP_HEADERS, ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== '/api/auth/login') window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  if (!response.ok) throw new ApiError((body as { error?: string }).error ?? 'Не получилось. Повторите попытку.', response.status);
  return body as T;
}
