import { useEffect, useRef, useState } from 'react';
import { useSquash } from '../context/SquashContext';
import type { ClubAccessApi, ClubRole } from '../lib/clubAccess';
import { getClubSyncEngine } from '../lib/clubSyncClient';
import type { ClubSyncEngine, LiveCheckpoint, QueueRecord, SyncView } from '../lib/clubSync';
import { createBackup, downloadBackup, parseBackup } from '../utils/backupUtils';

const button='rounded-xl bg-blue-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50';
const input='w-full rounded-xl border border-slate-300 bg-white p-2 text-sm text-slate-900';
/** Local delivery controls remain available even when access refresh fails offline. */
export function LocalClubSyncControls({engine}:{engine:ClubSyncEngine}){
  const [version,setVersion]=useState(0),[enabled,setEnabled]=useState<string[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
  useEffect(()=>engine.subscribe(()=>setVersion(value=>value+1)),[engine]);
  useEffect(()=>{
    let stopped=false;
    void engine.store.settings().then(settings=>{if(!stopped)setEnabled(settings.filter(setting=>setting.enabled).map(setting=>setting.club));})
      .catch(reason=>{if(!stopped)setError(reason instanceof Error?reason.message:'Could not read local sync settings.');});
    return()=>{stopped=true;};
  },[engine,version]);
  if(!enabled.length&&!message&&!error)return null;
  return <section aria-label="Local club sync controls" className="space-y-2 rounded-2xl border border-slate-200 p-3 text-sm">
    <h4 className="font-bold">Automatic club sync</h4>
    <p>Pause delivery on this device even without a connection. Queued matches are retained. A request already sent may finish.</p>
    {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}
    {enabled.length>0&&<button className={button} disabled={busy} onClick={()=>{
      setBusy(true);setError('');
      void (async()=>{for(const club of enabled)await engine.pause(club);setMessage('Automatic sync paused on this device. Reconnect and verify club access to resume.');})()
        .catch(reason=>setError(reason instanceof Error?reason.message:'Could not pause local sync.')).finally(()=>setBusy(false));
    }}>Pause all automatic club sync</button>}
  </section>;
}
export function ClubSyncPanel({api,club,role,onEnabled,engine=getClubSyncEngine(api)}:{api:ClubAccessApi;club:string;role:ClubRole;onEnabled(enabled:boolean):void;engine?:ClubSyncEngine|null}){
  return engine?<SyncPanel engine={engine} api={api} club={club} role={role} onEnabled={onEnabled}/>:null;
}
function SyncPanel({engine,api,club,role,onEnabled}:{engine:ClubSyncEngine;api:ClubAccessApi;club:string;role:ClubRole;onEnabled(enabled:boolean):void}){
  const {activeMatchState,savedDataNeedsReview,pauseForHandoff,exportDatabaseBackup,restoreDatabaseBackup}=useSquash();
  const [rows,setRows]=useState<QueueRecord[]>([]),[enabled,setEnabled]=useState(false),[view,setView]=useState<SyncView|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [confirm,setConfirm]=useState<{live:LiveCheckpoint;row?:QueueRecord;local:boolean}|null>(null);
  const [version,setVersion]=useState(0);
  const alive=useRef(false),running=useRef(false);
  const enabledCallback=useRef(onEnabled);enabledCallback.current=onEnabled;
  useEffect(()=>engine.subscribe(()=>setVersion(value=>value+1)),[engine]);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    let cancelled=false;
    void Promise.all([engine.store.list(),engine.store.settings()]).then(([records,settings])=>{
      if(cancelled)return;setRows(records.filter(r=>r.club===club));const enabled=settings.some(s=>s.club===club&&s.enabled);setEnabled(enabled);enabledCallback.current(enabled);
    }).catch(reason=>{if(!cancelled)setError(reason instanceof Error?reason.message:'Offline storage is unavailable.');});
    return()=>{cancelled=true;};
  },[engine,club,version]);
  async function run(action:()=>Promise<void>){
    if(running.current)return;running.current=true;setBusy(true);setError('');setMessage('');
    try{await action();}catch(reason){if(alive.current)setError(reason instanceof Error?reason.message:'The operation failed. The local draft is retained.');}
    finally{running.current=false;if(alive.current)setBusy(false);}
  }
  async function refresh(){const value=await engine.api.read(club);if(alive.current)setView(value);return value;}
  async function backup(){
    downloadBackup(exportDatabaseBackup());
    const raw=engine.store as typeof engine.store&{exportOriginal?():Promise<string>};
    downloadBackup(raw.exportOriginal?await raw.exportOriginal():JSON.stringify({format:'letty-club-sync-backup',records:await engine.store.list()}),'letty-sync-queue-backup.json');
  }
  function restore(state:LiveCheckpoint['state']){
    if(activeMatchState&&activeMatchState.match.id!==state.match.id)throw new Error('Finish or abandon the other local match first.');
    const data=parseBackup(exportDatabaseBackup()).data;
    const ids=new Set([state.match.player1.id,state.match.player2.id]);
    data.players=[...data.players.filter(p=>!ids.has(p.id)),state.match.player1,state.match.player2];
    data.matches=data.matches.filter(match=>match.id!==state.match.id);data.activeMatchState=state;
    restoreDatabaseBackup(createBackup(data));
  }
  return <section aria-label="Offline club sync" className="space-y-3 border-t border-slate-200 pt-3">
    <h4 className="font-bold">Offline sync and referee handoff</h4>
    <p className="text-sm text-slate-600">Optional: queue club match changes on this device, sync checkpoints when online, and submit the completed result after Save & Exit. Publication still follows the club policy.</p>
    {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}{message&&<p role="status" className="text-sm text-emerald-800">{message}</p>}
    <label className="block text-sm"><input type="checkbox" checked={enabled} disabled={busy||savedDataNeedsReview} onChange={event=>{const checked=event.target.checked;void run(async()=>{
      if(checked){
        const access=await api.refresh();if(!access.clubs.some(c=>c.club_id===club&&c.role!=='viewer'))throw new Error('Approved referee access required.');
        await engine.configure(club,access.device_id,true);
      }else await engine.pause(club);
      setMessage(checked?'Sync enabled. New club match changes will be queued.':'Automatic sync paused. Existing drafts and leases are retained.');
    });}}/> Enable live sync on this device</label>
    <div className="flex flex-wrap gap-2"><button className={button} disabled={busy||savedDataNeedsReview} onClick={()=>{void run(async()=>{await engine.flush();await refresh();setMessage('Sync attempt finished. Check each draft status below.');});}}>Sync now</button>
      <button className={button} disabled={busy} onClick={()=>{void run(async()=>{await refresh();});}}>Refresh referee assignments</button>
      <button className={button} disabled={busy} onClick={()=>{void run(backup);}}>Back up local sync queue</button>
    </div>
    {activeMatchState?.match.clubId===club&&<button className={button} disabled={busy} onClick={pauseForHandoff}>Pause local timer for handoff</button>}
    <ul aria-label="Local sync queue" className="space-y-2">{rows.map(row=><li key={row.key} className="space-y-2 rounded-xl bg-slate-50 p-2 text-sm">
      <p className="break-words font-semibold">{row.state.match.player1.name} — {row.state.match.player2.name}: {row.status}</p>
      <p>Queued changes: {row.events.length+(row.sealed?.events.length??0)}. Acknowledged revision: {row.revision}.</p>
      {row.error&&<p className="break-words text-red-800">{row.error} The local score is retained.</p>}
      {['pending','conflict','denied','invalid'].includes(row.status)&&<button className={button} disabled={busy||savedDataNeedsReview} onClick={()=>{void run(async()=>{await engine.retry(row.key);await refresh();});}}>Retry exact queued batch</button>}
      <button className={button} disabled={busy} onClick={()=>{void run(async()=>{
        const current=await engine.api.read(club,row.match);setView(current);const live=current.matches[0];
        if(!live||live.assigned_device_id!==current.device_id||row.device!==current.device_id)throw new Error('This device does not own the server match. Arrange a confirmed handoff; keep the local backup.');
        setConfirm({live,row,local:true});
      });}}>Review local/server conflict</button>
    </li>)}</ul>
    {view&&<div className="space-y-3">
      <h5 className="font-bold">Server checkpoints</h5>
      {view.matches.map(live=><div key={live.id} className="space-y-2 rounded-xl border border-slate-200 p-2 text-sm">
        <p className="break-words font-semibold">{live.state.match.player1.name} — {live.state.match.player2.name}</p>
        <p>Score {live.state.p1CurrentScore}–{live.state.p2CurrentScore}; {live.phase}; revision {live.revision}. Assigned to {view.devices.find(d=>d.id===live.assigned_device_id)?.name??'unavailable device'}.</p>
        <p>Last checkpoint: {new Date(live.updated_at).toLocaleString()}</p>
        {live.assigned_device_id===view.device_id&&['active','completed'].includes(live.phase)&&<>
          <button className={button} disabled={busy||Boolean(activeMatchState&&activeMatchState.match.id!==live.id)} onClick={()=>setConfirm({live,local:false})}>Use server checkpoint</button>
          <TransferForm key={`${live.id}:${live.revision}`} live={live} devices={view.devices.filter(d=>d.id!==live.assigned_device_id)} busy={busy} recover={false} submit={(target,reason,operation)=>{void run(async()=>{
            await engine.flush();const current=(await refresh()).matches.find(match=>match.id===live.id);
            if(!current||current.revision!==live.revision||current.epoch!==live.epoch||current.assigned_device_id!==live.assigned_device_id){
              setMessage('Checkpoint updated. Review the current score and assignment, then choose the receiving device again.');return;
            }
            try{await engine.api.offer(club,live.id,target,live.revision,live.epoch,operation,false,reason);}
            finally{await refresh();}
            setMessage('Handoff offered. Keep this device paused until the target confirms.');
          });}}/>
        </>}
        {live.assigned_device_id!==view.device_id&&['owner','manager'].includes(role)&&['active','completed'].includes(live.phase)&&<details><summary>Recover unavailable referee</summary>
          <p>Uses only the last server checkpoint and pauses its timer. Offline changes on the old device remain in that device's backup. The old lease is fenced immediately.</p>
          <TransferForm key={`${live.id}:${live.revision}`} live={live} devices={view.devices.filter(d=>d.id!==live.assigned_device_id)} busy={busy} recover submit={(target,reason,operation)=>{void run(async()=>{
            await engine.api.offer(club,live.id,target,live.revision,live.epoch,operation,true,reason);await refresh();setMessage('Recovery offered. The target device must accept.');
          });}}/>
        </details>}
        {view.offers.filter(o=>o.match_id===live.id).map(offer=><div key={offer.id} className="space-y-2">
          <p>Handoff pending until {new Date(offer.expires_at).toLocaleTimeString()}. {offer.reason}</p>
          {offer.target_device_id===view.device_id&&<button className={button} disabled={busy||Boolean(activeMatchState&&activeMatchState.match.id!==live.id)} onClick={()=>{void run(async()=>{
            await backup();await engine.api.accept(club,offer.id,live.revision,live.epoch,crypto.randomUUID(),false);
            const fresh=(await refresh()).matches.find(m=>m.id===live.id);if(!fresh)throw new Error('Read the new assignment before resuming.');
            await engine.adopt(fresh,view.device_id,restore);setMessage('Handoff accepted. Match restored paused; close Settings and resume when ready.');
          });}}>Accept paused match</button>}
          {(offer.from_device_id===view.device_id||offer.target_device_id===view.device_id||['owner','manager'].includes(role))&&<button className={button} disabled={busy} onClick={()=>{void run(async()=>{
            await engine.api.accept(club,offer.id,live.revision,live.epoch,crypto.randomUUID(),true);await refresh();setMessage('Handoff cancelled. Retry the exact queue before resuming.');
          });}}>Cancel handoff</button>}
        </div>)}
      </div>)}
    </div>}
    {confirm&&<div role="group" aria-label="Resolve checkpoint conflict" className="space-y-2 rounded-xl border-2 border-amber-400 p-3 text-sm">
      <p>Server score: {confirm.live.state.p1CurrentScore}–{confirm.live.state.p2CurrentScore}, revision {confirm.live.revision}.</p>
      {confirm.row&&<p>Local score: {confirm.row.state.p1CurrentScore}–{confirm.row.state.p2CurrentScore}. No automatic merge is performed.</p>}
      <p>{confirm.local?'This explicitly replaces the server checkpoint with the retained local branch.':'This replaces the local active copy with the paused server checkpoint.'} Both backups are downloaded first.</p>
      <button className={button} disabled={busy||savedDataNeedsReview} onClick={()=>{void run(async()=>{
        await backup();downloadBackup(JSON.stringify({format:'letty-server-checkpoint',checkpoint:confirm.live},null,2),'letty-server-checkpoint.json');
        if(confirm.local&&confirm.row)await engine.resolveLocal(confirm.row,confirm.live,view?.device_id??'');
        else await engine.adopt(confirm.live,view?.device_id??'',restore);
        setConfirm(null);await refresh();setMessage('Checkpoint choice applied. The original branches were backed up.');
      });}}>Back up and confirm checkpoint choice</button><button className="p-2 font-bold" disabled={busy} onClick={()=>setConfirm(null)}>Cancel</button>
    </div>}
  </section>;
}
function TransferForm({devices,busy,recover,submit}:{live:LiveCheckpoint;devices:{id:string;name:string}[];busy:boolean;recover:boolean;submit(target:string,reason:string,operation:string):void}){
  const [target,setTarget]=useState(''),[reason,setReason]=useState('');const operation=useRef(crypto.randomUUID());
  return <form aria-label={recover?'Recover referee assignment':'Offer referee handoff'} className="space-y-2" onSubmit={event=>{event.preventDefault();submit(target,reason||'Referee handoff',operation.current);}}>
    <label className="block">Receiving device<select className={input} required value={target} onChange={e=>{setTarget(e.target.value);operation.current=crypto.randomUUID();}}><option value="">Choose approved device</option>{devices.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
    <label className="block">Handoff reason<input className={input} required={recover} minLength={recover?3:0} maxLength={1000} value={reason} onChange={e=>{setReason(e.target.value);operation.current=crypto.randomUUID();}}/></label>
    <button className={button} disabled={busy||!target}>{recover?'Offer recovery from last checkpoint':'Offer paused match'}</button>
  </form>;
}
