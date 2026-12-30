export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export function defaultCache(): Cache | null {
  const maybe = (globalThis as unknown as { caches?: { default?: Cache } }).caches;
  return maybe?.default ?? null;
}

export function directoryCacheKey(origin: string): Request {
  return new Request(new URL("/directory.json", origin).toString());
}

export function invalidateDirectoryCache(origin: string, ctx?: ExecutionContextLike): void {
  const cache = defaultCache();
  if (!cache) return;
  const key = directoryCacheKey(origin);
  const deletion = Promise.resolve(cache.delete(key)).catch(() => undefined);
  if (ctx) ctx.waitUntil(deletion);
  else void deletion;
}
