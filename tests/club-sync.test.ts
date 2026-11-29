import { describe, expect, it, vi } from 'vitest';
import { ClubSyncEngine, checkpointSignature, syncSnapshot, type ClubSyncApi, type LiveCheckpoint, type QueueRecord, type SyncSetting, type SyncStore } from '../src/lib/clubSync';
import { applyPoint } from '../src/utils/scoringEngine';
import { clubLiveFixture } from './helpers/clubLiveFixture';

const club='10000000-0000-4000-8000-000000000001',match='20000000-0000-4000-8000-000000000001';
const device='30000000-0000-4000-8000-000000000001',p1='40000000-0000-4000-8000-000000000001',p2='40000000-0000-4000-8000-000000000002';
const fixture=()=>clubLiveFixture(club,match,p1,p2);
class MemoryStore implements SyncStore {
  rows=new Map<string,QueueRecord>();config=new Map<string,SyncSetting>();failWrite=false;
  async list(){return structuredClone([...this.rows.values()]);}
  async settings(){return structuredClone([...this.config.values()]);}
  async configure(setting:SyncSetting){this.config.set(setting.club,structuredClone(setting));}
  async mutate(key:string,change:(value:QueueRecord|undefined)=>QueueRecord){
    if(this.failWrite)throw new Error('Quota exceeded');
    const value=change(structuredClone(this.rows.get(key)));this.rows.set(key,structuredClone(value));return structuredClone(value);
  }
}
async function setup(){
  const store=new MemoryStore(),server=new Map<string,LiveCheckpoint>(),receipts=new Map<string,unknown>(),finished=new Set<string>();
  const api:ClubSyncApi={
    apply:vi.fn(async(row,batch)=>{
      if(receipts.has(batch.id))return structuredClone(receipts.get(batch.id)) as Awaited<ReturnType<ClubSyncApi['apply']>>;
      const old=server.get(row.match);
      if(old&&old.revision!==batch.revision)throw Object.assign(new Error('Stale version'),{code:'40001'});
      const live:LiveCheckpoint={club_id:row.club,id:row.match,assigned_device_id:row.device,revision:(old?.revision??0)+1,epoch:old?.epoch??1,
        phase:batch.abandoned?'abandoned':batch.state.match.status==='COMPLETED'?'completed':'active',state:structuredClone(batch.state),updated_at:new Date().toISOString()};
      server.set(row.match,live);const ack={revision:live.revision,epoch:live.epoch,phase:live.phase,assigned_device_id:row.device};receipts.set(batch.id,ack);return ack;
    }),
    read:vi.fn(async(_club,id)=>({device_id:device,matches:[...server.values()].filter(row=>!id||row.id===id),offers:[],devices:[]})),
    offer:vi.fn(),accept:vi.fn(),finish:vi.fn(async row=>{finished.add(row.finishOperation);return{status:'reported'};}),
  };
  const engine=new ClubSyncEngine(store,api);await engine.configure(club,device,true);
  return{store,api,engine,server,receipts,finished};
}
describe('durable club checkpoint queue',()=>{
  it('does not capture or upload a club match without explicit device opt-in',async()=>{
    const {store,api,engine}=await setup();await engine.configure(club,device,false);await engine.capture(fixture());await engine.flush();
    expect(await store.list()).toEqual([]);expect(api.apply).not.toHaveBeenCalled();
  });
  it('coalesces offline state, retains unique change IDs and ignores clock-only ticks',async()=>{
    const {store,engine,api,server}=await setup();const first=fixture();await engine.capture(first);
    await engine.capture({...first,timerSeconds:120,clockUpdatedAt:Date.now()+120000,match:{...first.match,totalDurationSeconds:120}});
    const next=applyPoint(first,first.match.player1.id);await engine.capture(next);
    const last=applyPoint(next,next.match.player1.id);await engine.capture(last);
    const row=(await store.list())[0];expect(row.events).toHaveLength(3);expect(new Set(row.events.map(e=>e.id)).size).toBe(3);
    await engine.flush();expect(api.apply).toHaveBeenCalledTimes(1);expect(server.get(match)?.state.p1CurrentScore).toBe(2);
    expect((await store.list())[0]).toMatchObject({revision:1,epoch:1,status:'synced',events:[],sealed:null});
  });
  it('seals a batch before transmission and retries it unchanged after reload and a lost response',async()=>{
    const {store,api,engine,server}=await setup();const send=api.apply;
    let lose=true;
    api.apply=vi.fn(async(row,batch)=>{const result=await send(row,batch);if(lose){lose=false;throw new Error('Response lost');}return result;});
    const state=applyPoint(fixture(),fixture().match.player1.id);await engine.capture(state);await engine.flush();
    const sealed=(await store.list())[0].sealed;expect(sealed).not.toBeNull();expect(server.get(match)?.revision).toBe(1);
    const reopened=new ClubSyncEngine(store,api);await reopened.flush();
    expect(vi.mocked(api.apply).mock.calls[1][1]).toEqual(sealed);expect(server.get(match)?.state.p1CurrentScore).toBe(1);
    expect((await store.list())[0].sealed).toBeNull();expect(server.get(match)?.revision).toBe(1);
  });
  it('does not lose points arriving while a previous checkpoint is in flight',async()=>{
    const {store,api,engine,server}=await setup();const send=api.apply;
    let release!:()=>void,started!:()=>void;
    const inFlight=new Promise<void>(resolve=>{started=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
    api.apply=vi.fn(async(row,batch)=>{started();await gate;return send(row,batch);});
    const one=applyPoint(fixture(),fixture().match.player1.id);await engine.capture(one);const flush=engine.flush();await inFlight;
    const two=applyPoint(one,one.match.player1.id);await engine.capture(two);release();await flush;
    expect((await store.list())[0].events).toHaveLength(1);await engine.flush();expect(server.get(match)?.state.p1CurrentScore).toBe(2);
    expect(server.get(match)?.revision).toBe(2);
  });
  it('never sends a checkpoint whose durable write failed',async()=>{
    const {store,api,engine}=await setup();store.failWrite=true;
    await expect(engine.capture(fixture())).rejects.toThrow(/Quota/);await expect(engine.flush()).rejects.toThrow(/Quota/);
    expect(api.apply).not.toHaveBeenCalled();expect(store.rows.size).toBe(0);
  });
  it.each([['40001','conflict'],['42501','denied'],['23514','invalid']])('retains the local branch on server rejection %s',async(code,status)=>{
    const {store,api,engine}=await setup();api.apply=vi.fn().mockRejectedValue(Object.assign(new Error('Server rejected'),{code}));
    const state=applyPoint(fixture(),fixture().match.player1.id);await engine.capture(state);await engine.flush();
    const row=(await store.list())[0];expect(row.status).toBe(status);expect(row.state.p1CurrentScore).toBe(1);expect(row.sealed).not.toBeNull();
    await engine.flush();expect(api.apply).toHaveBeenCalledTimes(1);
  });
  it('captures later local edits even after conflict without rebasing their server version',async()=>{
    const {store,api,engine}=await setup();api.apply=vi.fn().mockRejectedValue(Object.assign(new Error('Stale'),{code:'40001'}));
    await engine.capture(fixture());await engine.flush();const next=applyPoint(fixture(),fixture().match.player1.id);await engine.capture(next);
    const row=(await store.list())[0];expect(row.status).toBe('conflict');expect(row.revision).toBe(0);expect(row.state.p1CurrentScore).toBe(1);
  });
  it('retries completion with the same operation ID after losing the result acknowledgment',async()=>{
    const {store,api,engine,finished}=await setup();const finish=api.finish;let lose=true;
    api.finish=vi.fn(async row=>{const result=await finish(row);if(lose){lose=false;throw new Error('Result response lost');}return result;});
    let state=fixture();for(let i=0;i<11;i++)state=applyPoint(state,state.match.player1.id);
    await engine.capture(state,'completed');await engine.flush();expect((await store.list())[0].reportRequested).toBe(true);
    await new ClubSyncEngine(store,api).flush();expect(finished.size).toBe(1);expect((await store.list())[0].status).toBe('reported');
    expect(vi.mocked(api.finish).mock.calls[0][0].finishOperation).toBe(vi.mocked(api.finish).mock.calls[1][0].finishOperation);
  });
  it('requires an explicit checkpoint choice and refuses local rebase after another device takes ownership',async()=>{
    const {engine,store,server}=await setup();await engine.capture(fixture());await engine.flush();
    const row=(await store.list())[0],live=server.get(match)!;
    await expect(engine.resolveLocal(row,{...live,assigned_device_id:'another'},device)).rejects.toThrow(/must own/);
    const restore=vi.fn();await expect(engine.adopt({...live,assigned_device_id:'another'},device,restore)).rejects.toThrow(/not assigned/);expect(restore).not.toHaveBeenCalled();
    await engine.adopt(live,device,restore);expect(restore.mock.calls[0][0].isTimerRunning).toBe(false);
  });
  it('isolates pending drafts from a different signed device session',async()=>{
    const {engine}=await setup();await engine.capture(fixture());await engine.configure(club,'new-session',true);
    await expect(engine.capture(fixture())).rejects.toThrow(/another device session/);
  });
  it('settles a running checkpoint once, restores paused and rejects a mismatched server envelope',async()=>{
    const {engine,server,store}=await setup();const start=Date.now()-60000;
    const state={...fixture(),clockUpdatedAt:start,timerSeconds:0};await engine.capture(state);await engine.flush();
    const live=server.get(match)!,restore=vi.fn();
    await expect(engine.adopt({...live,id:'wrong-match'},device,restore)).rejects.toThrow(/identity/);expect(restore).not.toHaveBeenCalled();
    await engine.adopt(live,device,restore);
    const restored=restore.mock.calls[0][0];expect(restored.isTimerRunning).toBe(false);expect(restored.timerSeconds).toBeGreaterThanOrEqual(60);
    expect(restored.timerSeconds).toBeLessThan(65);expect((await store.list())[0].events).toMatchObject([{kind:'timer'}]);
  });
  it('requires a fresh review if the local score changes and explicitly replaces a checkpoint only for its owner',async()=>{
    const {engine,server,store}=await setup();await engine.capture(fixture());await engine.flush();
    const reviewed=(await store.list())[0],live=structuredClone(server.get(match)!);
    const next=applyPoint(fixture(),fixture().match.player1.id);await engine.capture(next);
    await expect(engine.resolveLocal(reviewed,live,device)).rejects.toThrow(/changed during review/);
    const current=(await store.list())[0];await engine.resolveLocal(current,live,device);
    expect(server.get(match)?.state.p1CurrentScore).toBe(1);expect((await store.list())[0].status).toBe('synced');
  });
  it('excludes private extras and Auth data from transport snapshots',()=>{
    const state=fixture();state.match.player1.notes='Private roster note';
    Object.assign(state,{refresh_token:'secret',debug:{token:'secret'}});Object.assign(state.match,{access_token:'secret'});
    const safe=syncSnapshot(state);expect(JSON.stringify(safe)).not.toMatch(/Private roster note|secret|refresh_token|access_token/);
    expect(checkpointSignature({...safe,timerSeconds:999,clockUpdatedAt:123})).toBe(checkpointSignature(safe));
  });
});
