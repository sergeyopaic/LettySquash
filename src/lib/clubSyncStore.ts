import { assertSnapshot, type QueueRecord, type SyncSetting, type SyncStore } from './clubSync';

function validRecord(value:QueueRecord) {
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if(!value||typeof value.key!=='string'||typeof value.device!=='string'||!Array.isArray(value.events)
    ||!uuid.test(value.device)||!uuid.test(value.club)||!uuid.test(value.match)||!uuid.test(value.finishOperation)
    ||value.key!==`${value.device}/${value.club}/${value.match}`||!Number.isSafeInteger(value.revision)||value.revision<0
    ||value.epoch!==null&&(!Number.isSafeInteger(value.epoch)||value.epoch<1)||typeof value.signature!=='string'
    ||typeof value.abandoned!=='boolean'||typeof value.reportRequested!=='boolean'
    ||!['pending','synced','conflict','denied','invalid','reported','abandoned'].includes(value.status))throw new Error('Offline storage is damaged. Export its original contents before recovery.');
  const events=[...value.events,...(value.sealed?.events??[])];
  if(events.some(e=>!e||!uuid.test(e.id)||!['checkpoint','score','decision','undo','reset','timer','completed','abandoned'].includes(e.kind))
    ||new Set(events.map(e=>e.id)).size!==events.length||value.events.length>10000)throw new Error('Offline event records are damaged. Export the original queue.');
  assertSnapshot(value.state);
  if(value.state.match.id!==value.match||value.state.match.clubId!==value.club)throw new Error('Offline checkpoint identity is damaged.');
  if(value.sealed){
    if(!uuid.test(value.sealed.id)||value.sealed.events.length<1||value.sealed.events.length>1000
      ||!Number.isSafeInteger(value.sealed.revision)||value.sealed.revision<0
      ||value.sealed.epoch!==null&&(!Number.isSafeInteger(value.sealed.epoch)||value.sealed.epoch<1))throw new Error('Offline batch is damaged. Export the original queue.');
    assertSnapshot(value.sealed.state);
    if(value.sealed.state.match.id!==value.match||value.sealed.state.match.clubId!==value.club
      ||typeof value.sealed.abandoned!=='boolean')throw new Error('Offline batch identity is damaged. Export the original queue.');
  }
}
export class IndexedSyncStore implements SyncStore {
  private connection:Promise<IDBDatabase>|undefined;
  readonly scope:string;
  constructor(scope:string){this.scope=scope;}
  private open():Promise<IDBDatabase>{
    this.connection??=new Promise((resolve,reject)=>{
      const request=indexedDB.open(`letty-club-sync-v1:${this.scope}`,1);
      request.onupgradeneeded=()=>{request.result.createObjectStore('records',{keyPath:'key'});request.result.createObjectStore('settings',{keyPath:'club'});};
      request.onerror=()=>{this.connection=undefined;reject(new Error('Offline storage is unavailable. Keep your local backup.'));};
      request.onblocked=()=>reject(new Error('Close other Letty windows to open offline storage.'));
      request.onsuccess=()=>{request.result.onversionchange=()=>{request.result.close();this.connection=undefined;};resolve(request.result);};
    });return this.connection;
  }
  private async all<T>(name:string):Promise<T[]>{
    const db=await this.open();return new Promise((resolve,reject)=>{
      const tx=db.transaction(name,'readonly'),request=tx.objectStore(name).getAll();
      tx.oncomplete=()=>resolve(request.result as T[]);tx.onabort=()=>reject(new Error('Could not read offline storage. No data was removed.'));
    });
  }
  async list(){const rows=await this.all<QueueRecord>('records');for(const row of rows)validRecord(row);return rows;}
  async settings(){return this.all<SyncSetting>('settings');}
  async configure(setting:SyncSetting){const db=await this.open();await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('settings','readwrite');tx.objectStore('settings').put(setting);tx.oncomplete=()=>resolve();tx.onabort=()=>reject(new Error('Could not save sync settings.'));
  });}
  async mutate(key:string,change:(row:QueueRecord|undefined)=>QueueRecord):Promise<QueueRecord>{
    const db=await this.open();return new Promise((resolve,reject)=>{
      const tx=db.transaction('records','readwrite'),store=tx.objectStore('records'),request=store.get(key);let result:QueueRecord;let failure:unknown;
      request.onsuccess=()=>{try{if(request.result)validRecord(request.result);result=change(request.result);validRecord(result);store.put(result);}catch(error){failure=error;tx.abort();}};
      tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(failure??new Error('Could not persist the sync queue. The local match is retained; export a backup.'));
    });
  }
  async exportOriginal(){return JSON.stringify({format:'letty-club-sync-backup',version:1,project:this.scope,records:await this.all<QueueRecord>('records'),settings:await this.all<SyncSetting>('settings')},null,2);}
}
