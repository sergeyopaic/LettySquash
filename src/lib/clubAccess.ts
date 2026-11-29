import { clubAuthStorageKey, validClubConfig } from './clubConfig';
import { createClubDataApi, type ClubDataApi } from './clubData';
import { createClubSyncApi, type ClubSyncApi } from './clubSync';
export { validClubConfig } from './clubConfig';

export type ClubRole = 'owner' | 'manager' | 'referee' | 'viewer';
export interface ClubGrant { club_id: string; club_name: string; role: ClubRole; expires_at: string | null }
export interface AccessRequest { id: string; club_id?: string; club_name?: string; device_name?: string; status: string; expires_at: string }
export interface ClubDevice {
  device_id: string; principal_id: string; name: string; role: ClubRole;
  membership_status: string; membership_role: ClubRole; session_active: boolean; revoked_at: string | null; expires_at: string | null;
  membership_expires_at: string | null; last_seen_at: string; approved_at: string; approved_by: string | null;
}
export interface MyAccess { device_id: string; requests: AccessRequest[]; clubs: ClubGrant[] }
export interface AdminAccess { requests: AccessRequest[]; devices: ClubDevice[] }
export interface ClubAccessApi {
  data?: ClubDataApi;
  sync?: ClubSyncApi;
  restore(): Promise<MyAccess | null>;
  connect(name: string, captchaToken?: string): Promise<MyAccess>;
  refresh(): Promise<MyAccess>;
  request(clubId: string, requestId: string, code: string): Promise<void>;
  admin(clubId: string): Promise<AdminAccess>;
  decide(requestId: string, approve: boolean, code: string, role: ClubRole, days: number): Promise<void>;
  revoke(clubId: string, deviceId: string | null, principalId: string | null): Promise<void>;
}

interface Transport {
  auth: {
    getSession(): Promise<{ data: { session: unknown }; error: unknown }>;
    signInAnonymously(options: { options: { captchaToken?: string } }): Promise<{ error: unknown }>;
  };
  rpc(name: string, params?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
}

const messages: Record<string, string> = {
  verification_mismatch: 'The verification code does not match. Check it with the person requesting access.',
  request_rate_limit: 'Too many requests. Wait at least a minute and try again later.',
  device_rate_limit: 'Too many device sessions. Contact the organizer.',
  request_pending: 'This device already has a pending request for that club.',
  request_expired: 'This request has expired. Ask for a new request.',
  request_decided: 'This request has already been decided. Refresh the list.',
  club_unavailable: 'That club code is unavailable. Check it with the organizer.',
  device_unavailable: 'That device session is no longer available.',
  access_unavailable: 'That access record is unavailable. Refresh the list.',
};

export function createClubAccessApi(client: Transport): ClubAccessApi {
  async function rpc<T>(name: string, params?: Record<string, unknown>): Promise<T> {
    const { data, error } = await client.rpc(name, params);
    if (error) throw Object.assign(new Error(error.code === '42501'
      ? 'Permission denied. This session may need approval, or its access has been revoked. Refresh and contact the organizer.'
      : error.code === '40001' ? 'This record changed elsewhere. Refresh and review the latest revision before retrying.'
      : error.code === '23514' ? 'Check the player details, completed game scores and required reason. Nothing was changed.'
      : 'The club request failed. Check your connection and try again.'), {code:error.code});
    if (!data || typeof data !== 'object') throw new Error('The club service returned an invalid response.');
    if ('error' in data) throw new Error(messages[String(data.error)] ?? 'The club request could not be completed.');
    return data as T;
  }
  const refresh = () => rpc<MyAccess>('club_my_access');
  return {
    data: createClubDataApi(rpc),
    sync: createClubSyncApi(rpc),
    async restore() {
      const { data, error } = await client.auth.getSession();
      if (error) throw new Error('Could not restore this device session. Check your connection.');
      return data.session ? refresh() : null;
    },
    async connect(name, captchaToken) {
      const { data, error } = await client.auth.getSession();
      if (error) throw new Error('Could not restore this device session. Check your connection.');
      if (!data.session) {
        const signedIn = await client.auth.signInAnonymously({ options: { captchaToken } });
        if (signedIn.error) throw new Error('Could not start a device session. Check your connection and verification challenge.');
      }
      await rpc('club_register_device', { device_name: name });
      return refresh();
    },
    refresh,
    async request(clubId, requestId, code) { await rpc('club_request_access', { target_club: clubId, request_id: requestId, verification_code: code }); },
    admin: clubId => rpc<AdminAccess>('club_admin_access', { target_club: clubId }),
    async decide(requestId, approve, code, role, days) {
      await rpc('club_decide_access', { request_id: requestId, approve, verification_code: code, granted_role: role, access_days: days });
    },
    async revoke(clubId, deviceId, principalId) {
      await rpc('club_revoke_access', { target_club: clubId, target_device: deviceId, target_principal: principalId });
    },
  };
}

let configuredApi: ClubAccessApi | undefined;
export function getClubAccessApi(): ClubAccessApi | null {
  if (!import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) return null;
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!validClubConfig(url, key)) return null;
  if (!configuredApi) {
    // Download the Auth SDK only for installations with club access configured.
    let client: Promise<import('@supabase/supabase-js').SupabaseClient> | undefined;
    const load = () => client ??= import('@supabase/supabase-js').then(({ createClient }) => createClient(url, key, {
      auth: { storageKey: clubAuthStorageKey(url), persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    })).catch(error => { client = undefined; throw error; });
    configuredApi = createClubAccessApi({
      auth: {
        getSession: async () => (await load()).auth.getSession(),
        signInAnonymously: async options => (await load()).auth.signInAnonymously(options),
      },
      rpc: async (name, params) => (await load()).rpc(name, params),
    });
  }
  return configuredApi;
}
