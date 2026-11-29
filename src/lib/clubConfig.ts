export function validClubConfig(url: string | undefined, key: string | undefined): boolean {
  if (!url || !key?.startsWith('sb_publishable_')) return false;
  try {
    const parsed = new URL(url);
    return !parsed.username && !parsed.password && !parsed.search && !parsed.hash
      && (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname)));
  } catch { return false; }
}

export const clubAuthStorageKey = (url: string) => `letty-club-auth:${new URL(url).href.replace(/\/+$/, '')}`;

export function assertClubEnvironment(env: Record<string, string | undefined>): void {
  const url = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url && !key && !env.VITE_TURNSTILE_SITE_KEY) return;
  if (!validClubConfig(url, key)) {
    // Never interpolate a supplied key: VITE_* values become public bundle literals.
    throw new Error('Invalid club configuration: provide a Supabase URL and sb_publishable_ key together. Never use a secret/service-role key in VITE_* variables.');
  }
}
