import { getClubAccessApi, type ClubAccessApi } from './clubAccess';
import { ClubSyncEngine } from './clubSync';
import { IndexedSyncStore } from './clubSyncStore';

let cached:{api:ClubAccessApi;engine:ClubSyncEngine}|undefined;
export function getClubSyncEngine(api=getClubAccessApi()):ClubSyncEngine|null {
  if(!api?.sync||!import.meta.env.VITE_SUPABASE_URL)return null;
  if(cached?.api!==api)cached={api,engine:new ClubSyncEngine(new IndexedSyncStore(new URL(import.meta.env.VITE_SUPABASE_URL).href.replace(/\/+$/,'')),api.sync)};
  return cached.engine;
}
