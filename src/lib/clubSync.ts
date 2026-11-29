import type { LiveMatchState, SquashMatch } from '../types/squash';
import { isLiveMatch } from '../utils/storage';
import { validateRecordValues } from '../utils/backupValidation';
import { DEFAULT_SETTINGS } from '../utils/database';
import { syncMatchClock } from '../utils/matchClock';

export interface SyncEvent { id:string;kind:'checkpoint'|'score'|'decision'|'undo'|'reset'|'timer'|'completed'|'abandoned' }
export interface SyncAck {revision:number;epoch:number;phase:string;assigned_device_id:string}
export interface LiveCheckpoint {club_id:string;id:string;assigned_device_id:string;revision:number;epoch:number;phase:string;state:LiveMatchState;updated_at:string}
export interface TransferOffer {id:string;match_id:string;from_device_id:string;target_device_id:string;expires_at:string;reason:string}
export interface SyncView {device_id:string;matches:LiveCheckpoint[];offers:TransferOffer[];devices:{id:string;name:string}[]}
export interface ClubSyncApi {
  apply(row:QueueRecord,batch:SyncBatch):Promise<SyncAck>;
  read(club:string,match?:string):Promise<SyncView>;
  offer(club:string,match:string,target:string,revision:number,epoch:number,operation:string,recover:boolean,reason:string):Promise<unknown>;
  accept(club:string,offer:string,revision:number,epoch:number,operation:string,cancel:boolean):Promise<unknown>;
  finish(row:QueueRecord):Promise<unknown>;
}
export function createClubSyncApi(rpc:<T>(name:string,params?:Record<string,unknown>)=>Promise<T>):ClubSyncApi {
  return {
    apply:(row,b)=>rpc('club_sync_apply',{target_club:row.club,match_id:row.match,device_id:row.device,expected_revision:b.revision,expected_epoch:b.epoch,batch_id:b.id,events:b.events,state:b.state,abandoned:b.abandoned}),
    read:(club,match)=>rpc('club_sync_read',{target_club:club,match_id:match??null}),
    offer:(club,match,target,revision,epoch,operation,recover,reason)=>rpc('club_sync_offer',{target_club:club,match_id:match,target_device:target,expected_revision:revision,expected_epoch:epoch,operation_id:operation,recover,reason}),
    accept:(club,offer,revision,epoch,operation,cancel)=>rpc('club_sync_accept',{target_club:club,offer_id:offer,expected_revision:revision,expected_epoch:epoch,operation_id:operation,cancel}),
    finish:row=>rpc('club_sync_finish',{target_club:row.club,match_id:row.match,device_id:row.device,expected_revision:row.revision,expected_epoch:row.epoch,operation_id:row.finishOperation}),
  };
}
export interface SyncBatch {id:string;revision:number;epoch:number|null;events:SyncEvent[];state:LiveMatchState;abandoned:boolean}
export interface QueueRecord {
  key:string;club:string;match:string;device:string;revision:number;epoch:number|null;
  state:LiveMatchState;signature:string;events:SyncEvent[];sealed:SyncBatch|null;
  abandoned:boolean;reportRequested:boolean;finishOperation:string;
  status:'pending'|'synced'|'conflict'|'denied'|'invalid'|'reported'|'abandoned';error:string;updatedAt:number;
}
export interface SyncSetting {club:string;device:string;enabled:boolean}
export interface SyncStore {
  list():Promise<QueueRecord[]>;
  mutate(key:string,change:(row:QueueRecord|undefined)=>QueueRecord):Promise<QueueRecord>;
  settings():Promise<SyncSetting[]>;
  configure(setting:SyncSetting):Promise<void>;
}
export const queueKey=(device:string,club:string,match:string)=>`${device}/${club}/${match}`;

function pick(value:object,keys:string[]):Record<string,unknown> {
  const source=value as Record<string,unknown>;
  return Object.fromEntries(keys.filter(key=>source[key]!==undefined).map(key=>[key,source[key]]));
}
/** Whitelist transport fields. Auth storage, player notes and arbitrary backup extras never enter the queue. */
export function syncSnapshot(value:LiveMatchState):LiveMatchState {
  const player=(p:LiveMatchState['match']['player1'])=>pick(p,['id','clubId','cloudPlayerId','name','nickname','avatarBgColor','handedness','createdAt','totalMatches','wins','losses']);
  const decision=(d:object)=>pick(d,['id','timestamp','gameIndex','requestingPlayerId','decision','p1Score','p2Score']);
  const point=(p:object)=>pick(p,['gameIndex','scoringPlayerId','p1Score','p2Score','isHandout','timestamp']);
  const match={...pick(value.match,['id','clubId','date','player1ColorOverride','player2ColorOverride','p1GamesWon','p2GamesWon','matchFormat','matchType','targetPoints','initialServerId','initialServeSide','twoPointGap','p1HandicapStart','p2HandicapStart','status','winnerId','totalDurationSeconds','notes','isRated','competitionId','fixtureSlot']),
    player1:player(value.match.player1),player2:player(value.match.player2),games:value.match.games.map(g=>pick(g,['gameNumber','p1Score','p2Score','winnerId','durationSeconds'])),
    decisions:value.match.decisions.map(decision),...(value.match.pointLog?{pointLog:value.match.pointLog.map(point)}:{})};
  const state={...pick(value,['currentGameIndex','p1CurrentScore','p2CurrentScore','currentServerId','currentServeSide','timerSeconds','clockUpdatedAt','isPaused','isTimerRunning','isGameWonModalOpen','isGameBreakActive','isGameBreakPaused','gameBreakTimerSeconds','isHandout']),match,
    history:value.history.map(h=>({...pick(h,['type','p1Score','p2Score','serverId','serveSide','p1GamesWon','p2GamesWon','currentGameIndex','decisionsCountBefore','isTimerRunningBefore','isHandoutBefore']),
      ...('lastRallyLog' in h?{lastRallyLog:h.lastRallyLog?pick(h.lastRallyLog,['p1Score','p2Score','scoringPlayerName','isHandout','timestamp']):null}:{})})),
    decisions:value.decisions.map(decision),pointLog:value.pointLog.map(point),
    lastGameWon:value.lastGameWon?pick(value.lastGameWon,['gameNumber','winnerId','winnerName','p1Score','p2Score']):null,
    lastRallyLog:value.lastRallyLog?pick(value.lastRallyLog,['p1Score','p2Score','scoringPlayerName','isHandout','timestamp']):null};
  assertSnapshot(state);return state;
}
export function assertSnapshot(value:unknown):asserts value is LiveMatchState {
  if(!isLiveMatch(value)||!value||!value.match.clubId||!value.match.player1.cloudPlayerId||!value.match.player2.cloudPlayerId)throw new Error('Invalid club checkpoint. Keep the local backup for review.');
  validateRecordValues({players:[],matches:[],competitions:[],folders:[],settings:DEFAULT_SETTINGS,activeMatchState:value});
}
export function checkpointSignature(state:LiveMatchState):string {
  const {timerSeconds:_timer,clockUpdatedAt:_clock,gameBreakTimerSeconds:_break,...rest}=state;
  const {totalDurationSeconds:_duration,...match}=state.match;
  return JSON.stringify({...rest,match});
}
function eventKind(previous:LiveMatchState|undefined,next:LiveMatchState):SyncEvent['kind'] {
  if(next.match.status==='COMPLETED'&&previous?.match.status!=='COMPLETED')return 'completed';
  if(!previous)return 'checkpoint';
  if(next.pointLog.length>previous.pointLog.length)return 'score';
  if(next.decisions.length>previous.decisions.length)return 'decision';
  if(next.history.length<previous.history.length)return next.history.length===0?'reset':'undo';
  return 'timer';
}
export function checkpointForSaved(match:SquashMatch,last?:LiveMatchState):LiveMatchState {
  const final=match.games.at(-1);
  return syncSnapshot({...last,match,currentGameIndex:match.games.length,p1CurrentScore:final?.p1Score??0,p2CurrentScore:final?.p2Score??0,
    currentServerId:last?.currentServerId??match.player1.id,currentServeSide:last?.currentServeSide??'R',timerSeconds:last?.timerSeconds??0,
    isPaused:false,isTimerRunning:false,isGameBreakActive:false,isGameBreakPaused:true,isGameWonModalOpen:false,
    history:last?.history??[],decisions:match.decisions,pointLog:match.pointLog??last?.pointLog??[]});
}

export class ClubSyncEngine {
  private listeners=new Set<()=>void>();
  private flushing=false;
  private replacing=false;
  private captureTail:Promise<void>=Promise.resolve();
  private flushTask:Promise<void>|undefined;
  readonly store:SyncStore;
  readonly api:ClubSyncApi;
  constructor(store:SyncStore,api:ClubSyncApi){this.store=store;this.api=api;}
  subscribe(listener:()=>void){this.listeners.add(listener);return()=>{this.listeners.delete(listener);};}
  private notify(){for(const listener of this.listeners)listener();}
  async configure(club:string,device:string,enabled:boolean){await this.store.configure({club,device,enabled});this.notify();}
  async pause(club:string){
    const setting=(await this.store.settings()).find(value=>value.club===club);
    if(setting)await this.configure(club,setting.device,false);
  }
  /** Repair an interrupted local Save & Exit, never enroll previously untracked history. */
  reconcileCompleted(matches:SquashMatch[]):Promise<void>{
    this.captureTail=this.captureTail.catch(()=>{}).then(async()=>{
      if(this.replacing)return;
      const settings=await this.store.settings();
      const saved=new Map(matches.filter(match=>match.status==='COMPLETED').map(match=>[match.id,match]));
      for(const row of await this.store.list()){
        if(row.reportRequested||row.abandoned||['reported','abandoned'].includes(row.status)
          ||!settings.some(setting=>setting.club===row.club&&setting.device===row.device&&setting.enabled))continue;
        const match=saved.get(row.match);
        if(!match||match.clubId!==row.club||match.player1.id!==row.state.match.player1.id||match.player2.id!==row.state.match.player2.id)continue;
        // A result cannot reconstruct missing Undo steps or transient rally banners.
        const sameLogs=row.state.match.status==='COMPLETED'&&JSON.stringify(row.state.pointLog)===JSON.stringify(match.pointLog)
          &&JSON.stringify(row.state.match.decisions)===JSON.stringify(match.decisions);
        const previous=sameLogs?row.state:{...row.state,history:[],lastRallyLog:null,lastGameWon:null,isHandout:false};
        const recovered=checkpointForSaved(match,previous);
        await this.captureNow(recovered,'completed');
      }
    });return this.captureTail;
  }
  capture(raw:LiveMatchState,closed?:'completed'|'abandoned'):Promise<void> {
    this.captureTail=this.captureTail.catch(()=>{}).then(()=>this.captureNow(raw,closed));return this.captureTail;
  }
  private async captureNow(raw:LiveMatchState,closed?:'completed'|'abandoned'):Promise<void> {
    if(this.replacing)return;
    const club=raw.match.clubId;if(!club)return;
    const setting=(await this.store.settings()).find(s=>s.club===club&&s.enabled);if(!setting)return;
    const state=closed==='completed'?checkpointForSaved(raw.match,raw):syncSnapshot(raw);
    const signature=checkpointSignature(state);
    const existing=(await this.store.list()).find(row=>row.club===club&&row.match===state.match.id);
    if(existing&&existing.device!==setting.device)throw new Error('This draft belongs to another device session. Keep its backup and arrange a server handoff.');
    const key=queueKey(setting.device,club,state.match.id);
    let changed=false;
    await this.store.mutate(key,previous=>{
      const row=previous??{key,club,match:state.match.id,device:setting.device,revision:0,epoch:null,state,signature:'',events:[],sealed:null,
        abandoned:false,reportRequested:false,finishOperation:crypto.randomUUID(),status:'pending',error:'',updatedAt:Date.now()} satisfies QueueRecord;
      if(row.signature===signature&&(!closed||(closed==='completed'?row.reportRequested:row.abandoned)))return row;
      if(row.events.length>=10000)throw new Error('The offline queue is full. Export a backup and sync before continuing.');
      changed=true;
      return {...row,state,signature,events:[...row.events,{id:crypto.randomUUID(),kind:closed==='abandoned'?'abandoned':eventKind(previous?.state,state)}],
        abandoned:closed==='abandoned'||row.abandoned,reportRequested:closed==='completed'||row.reportRequested,
        status:['conflict','denied','invalid','reported','abandoned'].includes(row.status)?row.status:'pending',updatedAt:Date.now()};
    });
    if(changed)this.notify();
  }
  flush():Promise<void>{
    this.flushTask??=this.flushNow().finally(()=>{this.flushTask=undefined;});return this.flushTask;
  }
  private async flushNow():Promise<void> {
    if(this.flushing||this.replacing)return;this.flushing=true;
    try {
      await this.captureTail;
      for(const original of await this.store.list()) {
        if(!(await this.isEnabled(original))||!['pending','synced'].includes(original.status))continue;
        let row=original;
        try {
          // At most one immutable batch per flush. Points arriving during a request stay pending.
          if(row.events.length||row.sealed) {
            row=await this.store.mutate(row.key,current=>{
              if(!current)throw new Error('Offline record disappeared');
              if(current.sealed)return current;
              const events=current.events.slice(0,1000);
              return {...current,sealed:{id:crypto.randomUUID(),revision:current.revision,epoch:current.epoch,events,state:current.state,abandoned:current.abandoned},events:current.events.slice(events.length)};
            });
            if(!row.sealed)continue;
            const batch=row.sealed;
            if(!(await this.isEnabled(row)))continue;
            const ack=await this.api.apply(row,batch);
            row=await this.store.mutate(row.key,current=>{
              if(!current||current.sealed?.id!==batch.id)throw new Error('Offline acknowledgment conflict');
              return {...current,revision:ack.revision,epoch:ack.epoch,sealed:null,status:current.events.length?'pending':ack.phase==='abandoned'?'abandoned':'synced',error:''};
            });
          }
          if(!(await this.isEnabled(row)))continue;
          if(row.reportRequested&&!row.sealed&&!row.events.length&&['pending','synced'].includes(row.status)&&row.epoch!==null) {
            await this.api.finish(row);
            await this.store.mutate(row.key,current=>{if(!current)throw new Error('Missing completed draft');return {...current,status:'reported',error:''};});
          } else if(!row.sealed&&!row.events.length&&row.epoch!==null&&!row.abandoned) {
            const view=await this.api.read(row.club,row.match),live=view.matches[0];
            if(view.device_id!==row.device)throw Object.assign(new Error('This queue belongs to a different device session.'),{code:'42501'});
            if(!live||live.assigned_device_id!==row.device||live.epoch!==row.epoch||live.revision!==row.revision)
              throw Object.assign(new Error('The server assignment or checkpoint changed. Review the conflict before continuing.'),{code:'40001'});
            await this.store.mutate(row.key,current=>{if(!current)throw new Error('Missing draft');return {...current,status:current.events.length||current.sealed?'pending':'synced',error:''};});
          }
        } catch(error) {
          const code=(error as {code?:string})?.code;
          await this.store.mutate(row.key,current=>{
            if(!current)throw error;
            return {...current,status:code==='40001'?'conflict':code==='42501'?'denied':['23514','23505','22023'].includes(code??'')?'invalid':'pending',
              error:error instanceof Error?error.message:'Could not sync. The local copy is retained.'};
          });
        }
      }
    } finally{this.flushing=false;this.notify();}
  }
  private async isEnabled(row:QueueRecord){return (await this.store.settings()).some(setting=>setting.club===row.club&&setting.device===row.device&&setting.enabled);}
  async retry(key:string){
    const row=(await this.store.list()).find(r=>r.key===key);if(!row)throw new Error('Draft unavailable');
    await this.store.mutate(key,current=>{if(!current)throw new Error('Draft unavailable');return {...current,status:'pending',error:''};});
    await this.flush();
  }
  async resolveLocal(row:QueueRecord,live:LiveCheckpoint,device:string){
    if(this.flushing)throw new Error('Wait for the current sync attempt.');await this.captureTail;
    if(live.assigned_device_id!==device||row.device!==device||live.club_id!==row.club||live.id!==row.match||!['active','completed'].includes(live.phase))throw new Error('The current device must own the server lease.');
    await this.store.mutate(row.key,current=>{
      if(!current||current.signature!==row.signature)throw new Error('Local score changed during review. Review again before replacing a checkpoint.');
      return {...current,revision:live.revision,epoch:live.epoch,sealed:null,events:[{id:crypto.randomUUID(),kind:'checkpoint'}],status:'pending',error:''};
    });this.notify();await this.flush();
  }
  async adopt(live:LiveCheckpoint,device:string,restore:(state:LiveMatchState)=>void){
    if(this.flushing)throw new Error('Wait for the current sync attempt before adopting a checkpoint.');
    await this.captureTail;
    if(live.assigned_device_id!==device||!['active','completed'].includes(live.phase))throw new Error('This session is not assigned to the match.');
    const state=syncSnapshot({...syncMatchClock(live.state,Date.now()),isTimerRunning:false,isGameBreakPaused:true,clockUpdatedAt:Date.now()});
    if(state.match.id!==live.id||state.match.clubId!==live.club_id||!Number.isSafeInteger(live.revision)||live.revision<1
      ||!Number.isSafeInteger(live.epoch)||live.epoch<1)throw new Error('Invalid server checkpoint identity. Keep the local copy.');
    const changed=checkpointSignature(state)!==checkpointSignature(live.state);
    this.replacing=true;
    try {
      restore(state);
      const key=queueKey(device,live.club_id,live.id);
      await this.store.mutate(key,()=>({key,club:live.club_id,match:live.id,device,revision:live.revision,epoch:live.epoch,state,
        signature:checkpointSignature(state),events:changed?[{id:crypto.randomUUID(),kind:'timer'}]:[],sealed:null,abandoned:false,reportRequested:false,
        finishOperation:crypto.randomUUID(),status:changed?'pending':'synced',error:'',updatedAt:Date.now()}));
      await this.configure(live.club_id,device,true);
    }finally{this.replacing=false;this.notify();}
  }
}
