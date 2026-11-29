import { useEffect, useRef, useState } from 'react';
import type { ClubRole } from '../lib/clubAccess';
import { clubRosterCopies, fullyCompleted, prepareClubImport, resultPayload, type ClubDataApi, type ClubMatch, type ClubPlayer, type ClubWorkspace, type ImportPreview, type PlayerProfile, type PublishedResult, type ResultPayload, type ResultRevision } from '../lib/clubData';
import { useSquash } from '../context/SquashContext';
import { createBackup, downloadBackup, parseBackup } from '../utils/backupUtils';

const input='w-full rounded-xl border border-slate-300 bg-white p-2 text-sm text-slate-900';
const button='rounded-xl bg-blue-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50';
export function ClubDataPanel({api,club,role,syncEnabled=false}:{api:ClubDataApi;club:string;role:ClubRole;syncEnabled?:boolean}) {
  const {matches,activeMatchState,savedDataNeedsReview,exportDatabaseBackup,restoreDatabaseBackup}=useSquash();
  const [workspace,setWorkspace]=useState<ClubWorkspace|null>(null);
  const [published,setPublished]=useState<PublishedResult[]>([]);
  const [more,setMore]=useState(false);
  const [offset,setOffset]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [editing,setEditing]=useState<ClubPlayer|'new'|null>(null);
  const [correcting,setCorrecting]=useState<ClubMatch|null>(null);
  const [review,setReview]=useState<{match:ClubMatch;action:'publish'|'withdraw'}|null>(null);
  const [reason,setReason]=useState('');
  const [preview,setPreview]=useState<ImportPreview|null>(null);
  const [backupKept,setBackupKept]=useState(false);
  const [history,setHistory]=useState<{id:string;rows:ResultRevision[];more:boolean}|null>(null);
  const alive=useRef(false),generation=useRef(0),running=useRef(false);
  const reportOperations=useRef<Record<string,string>>({});
  const reviewOperation=useRef('');
  const admin=role==='owner'||role==='manager';
  const staff=role!=='viewer';

  async function load(page=offset) {
    const version=++generation.current;
    if(staff) {
      const value=await api.workspace(club,page);
      if(alive.current&&version===generation.current){setWorkspace(value);setHistory(null);setMore(value.has_more);setOffset(page);}
    } else {
      const value=await api.published(club,page);
      if(alive.current&&version===generation.current){setPublished(value.results);setMore(value.has_more);setOffset(page);}
    }
  }
  useEffect(()=>{
    alive.current=true;
    void load(0).catch(cause=>{if(alive.current)setError(cause instanceof Error?cause.message:'Could not load club data.');});
    return()=>{alive.current=false;};
    // Component is keyed by club/role by its parent; no local data crosses clubs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[api,club,staff]);
  async function run(action:()=>Promise<void>) {
    if(running.current)return;
    running.current=true;generation.current++;setBusy(true);setError('');setNotice('');
    try{await action();}
    catch(cause){if(alive.current){setError(cause instanceof Error?cause.message:'The operation failed. Refresh and try again.');setWorkspace(null);setPublished([]);}}
    finally{running.current=false;if(alive.current)setBusy(false);}
  }
  function copyRoster() {
    if(!workspace||activeMatchState||savedDataNeedsReview)throw new Error('Finish the active match and resolve local recovery before copying the roster.');
    const original=exportDatabaseBackup();
    downloadBackup(original);
    const data=parseBackup(original).data;
    data.players=[...data.players.filter(p=>p.clubId!==club),...clubRosterCopies(club,workspace.players)];
    restoreDatabaseBackup(createBackup(data));
    setNotice('Roster copied. Close Settings and choose the club players for a local match. Its completed result can be submitted here.');
  }
  async function chooseImport(file:File|undefined) {
    if(!file)return;
    setPreview(null);setBackupKept(false);
    if(file.size>10*1024*1024)throw new Error('Backup exceeds 10 MB.');
    const value=await prepareClubImport(await file.text());
    if(alive.current)setPreview(value);
  }
  const eligible=matches.filter(m=>m.clubId===club&&fullyCompleted(m));
  return <section aria-label="Shared club data" className="space-y-3 border-t border-slate-200 pt-3">
    <h4 className="font-bold">Shared club data</h4>
    <p className="text-sm text-slate-600">Scoring stays on this device. Submitting a result and publishing it are separate actions.</p>
    {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
    {notice&&<p role="status" className="text-sm text-emerald-800">{notice}</p>}
    <button className={button} disabled={busy} onClick={()=>{void run(async()=>{await load();setEditing(null);setCorrecting(null);setReview(null);setHistory(null);});}}>Refresh club data</button>
    {workspace&&<>
      <h5 className="font-bold">Club roster</h5>
      <button className={button} disabled={busy||Boolean(activeMatchState)||savedDataNeedsReview} onClick={()=>{void run(async()=>copyRoster());}}>Copy club roster to this device</button>
      <p className="text-xs text-slate-600">Downloads a backup first. Private player notes stay on the server; your local history is preserved.</p>
      <ul aria-label="Shared players" className="space-y-2">{workspace.players.map(player=><li key={player.id} className="rounded-xl bg-slate-50 p-2 text-sm">
        <p className="break-words font-semibold">{player.name}{!player.active?' — archived':''}</p>
        {player.notes&&<p className="whitespace-pre-wrap break-words">Private note: {player.notes}</p>}
        {admin&&<button className={button} disabled={busy} onClick={()=>setEditing(player)}>Edit {player.name}</button>}
      </li>)}</ul>
      {admin&&<button className={button} disabled={busy} onClick={()=>setEditing('new')}>Add club player</button>}
      {editing&&<ClubPlayerForm key={editing==='new'?'new':`${editing.id}:${editing.revision}`} player={editing==='new'?null:editing} busy={busy} cancel={()=>setEditing(null)} save={(id,rev,profile,operation)=>{
        void run(async()=>{await api.player(club,id,rev,profile,operation);await load();setEditing(null);setNotice('Club player saved.');});
      }}/>}
      {eligible.length>0&&<><h5 className="font-bold">Completed local club matches</h5><ul className="space-y-2">{eligible.map(match=><li className="text-sm" key={match.id}>
        <p className="break-words">{match.player1.name} — {match.player2.name}: {match.p1GamesWon}–{match.p2GamesWon}</p>
        {workspace.matches.some(row=>row.id===match.id)?<p>Already submitted.</p>:syncEnabled?<p>For matches played with live sync, use Sync now and check the queue status. Pause live sync to submit older local history manually.</p>:<button className={button} disabled={busy} onClick={()=>{void run(async()=>{
          if(!match.player1.cloudPlayerId||!match.player2.cloudPlayerId)throw new Error('Refresh the club roster before submitting this match.');
          const operation=reportOperations.current[match.id]??=crypto.randomUUID();
          await api.report(club,match.id,match.player1.cloudPlayerId,match.player2.cloudPlayerId,null,resultPayload(match),0,'Reported completed match',operation);
          await load(0);setNotice('Result submitted. Check its publication status in club history.');
        });}}>Submit completed result</button>}
      </li>)}</ul></>}
      {role==='owner'&&<details className="space-y-2 rounded-xl border border-slate-200 p-2 text-sm"><summary className="font-bold">Result visibility and publication policy</summary>
        <p>Current: {workspace.policy.public_results?'public internet results':'approved club sessions only'}; {workspace.policy.auto_publish_reports?'all approved referees publish immediately':'organizer approval required'}.</p>
        <PolicyForm key={`${workspace.policy.public_results}:${workspace.policy.auto_publish_reports}`} policy={workspace.policy} busy={busy} save={(publicResults,autoPublish)=>{void run(async()=>{
          await api.policy(club,publicResults,autoPublish);await load();setNotice('Club publication policy updated.');
        });}}/>
        {workspace.policy.public_results&&<a className="block break-all underline" href={`?clubResults=${encodeURIComponent(club)}`} target="_blank" rel="noreferrer">Open public results page</a>}
      </details>}
      {admin&&<details className="space-y-2 rounded-xl border border-slate-200 p-2 text-sm"><summary className="font-bold">Migrate a local backup</summary>
        <p>Imports roster, competition names and fully completed match summaries atomically. It does not upload drafts, scoring logs, settings or bracket scheduling. Imported results await organizer approval.</p>
        <label className="block">Local backup file<input className={input} type="file" accept=".json,application/json" disabled={busy} onChange={event=>{const file=event.target.files?.[0];event.target.value='';void run(()=>chooseImport(file));}}/></label>
        {preview&&<div className="space-y-2">
          <p>{preview.manifest.players.length} players; {preview.manifest.matches.length} completed matches; {preview.skipped} matches retained only in the original backup.</p>
          {!preview.backup.data.originId&&<p>Legacy backup: identical file data can be retried. Newer local exports include a stable source identity.</p>}
          <button className={button} disabled={busy} onClick={()=>{downloadBackup(preview.contents);setBackupKept(true);}}>Keep original backup</button>
          <button className={button} disabled={busy||!backupKept} onClick={()=>{void run(async()=>{
            const result=await api.importLocal(club,preview.origin,preview.manifest,preview.operation);await load(0);
            setNotice(`Migration complete: ${result.players_added} players and ${result.matches_added} matches added. Local data was preserved.`);setPreview(null);
          });}}>Confirm atomic import</button>
        </div>}
      </details>}
      <h5 className="font-bold">Club history</h5>
      <ul aria-label="Club match history" className="space-y-3">{workspace.matches.map(match=><li key={match.id} className="space-y-2 rounded-xl bg-slate-50 p-2 text-sm">
        <p className="break-words font-semibold">{match.state.player1Name??'Player 1'} — {match.state.player2Name??'Player 2'}: {match.state.p1GamesWon??'—'}–{match.state.p2GamesWon??'—'}</p>
        <p>{match.publication_status}; revision {match.revision}</p><p>{(match.state.games??[]).map(g=>`${g.p1Score}–${g.p2Score}`).join(', ')}</p>
        {match.state.date&&<p>{new Date(match.state.date).toLocaleDateString()}</p>}
        {match.state.notes&&<p className="whitespace-pre-wrap break-words">Private match note: {match.state.notes}</p>}
        <button className={button} disabled={busy} onClick={()=>{void run(async()=>{const rows=(await api.history(club,match.id)).revisions;setHistory({id:match.id,rows,more:rows.length===50});});}}>Revision history</button>
        {(admin||match.can_correct)&&Array.isArray(match.state.games)&&<div className="flex flex-wrap gap-2">
          <button className={button} disabled={busy} onClick={()=>setCorrecting(match)}>{admin?'Correct result':'Correct your report'}</button>
          {admin&&(['publish','withdraw'] as const).map(action=><button className={button} key={action} disabled={busy} onClick={()=>{setReview({match,action});setReason('');reviewOperation.current=crypto.randomUUID();}}>{action==='publish'?'Publish result':'Withdraw result'}</button>)}
        </div>}
      </li>)}</ul>
      {correcting&&<ResultCorrection key={`${correcting.id}:${correcting.revision}`} match={correcting} busy={busy} cancel={()=>setCorrecting(null)} save={(payload,why,operation)=>{void run(async()=>{
        await api.report(club,correcting.id,correcting.player1_id,correcting.player2_id,correcting.competition_id,payload,correcting.revision,why,operation);await load();setCorrecting(null);setNotice('Correction saved as a new revision.');
      });}}/>}
      {review&&<form aria-label="Confirm result publication" className="space-y-2 border border-slate-300 p-2" onSubmit={event=>{event.preventDefault();void run(async()=>{
        await api.publish(club,review.match.id,review.match.revision,review.action,reason,reviewOperation.current);await load();setReview(null);setNotice('Result publication updated.');
      });}}>
        <p>Confirm {review.action} for {review.match.state.player1Name} — {review.match.state.player2Name}.</p>
        <label className="block text-sm">Decision reason<input className={input} required minLength={3} maxLength={1000} value={reason} onChange={e=>{setReason(e.target.value);reviewOperation.current=crypto.randomUUID();}}/></label>
        <button className={button} disabled={busy}>Confirm {review.action}</button><button type="button" className="p-2" onClick={()=>setReview(null)}>Cancel</button>
      </form>}
      {history&&<div className="space-y-2 text-sm" aria-label="Result revisions"><h5 className="font-bold">Result revisions</h5>
        {history.rows.map(row=><p key={row.revision} className="break-words">Revision {row.revision}: {row.publication_status} — {row.reason}</p>)}
        {history.more&&<button className={button} disabled={busy} onClick={()=>{void run(async()=>{
          const older=await api.history(club,history.id,history.rows[history.rows.length-1].revision);setHistory({...history,rows:[...history.rows,...older.revisions],more:older.revisions.length===50});
        });}}>Older revisions</button>}
      </div>}
    </>}
    {!staff&&<PublishedList results={published}/>}
    <div className="flex gap-2"><button className={button} disabled={busy||offset===0} onClick={()=>{void run(()=>load(Math.max(0,offset-50)));}}>Previous results</button><button className={button} disabled={busy||!more} onClick={()=>{void run(()=>load(offset+50));}}>More results</button></div>
  </section>;
}

export function PublishedList({results}:{results:PublishedResult[]}) {
  return <ul aria-label="Published results" className="space-y-2">{results.length===0?<li>No published results are available.</li>:results.map(row=><li key={row.id} className="rounded-xl bg-slate-50 p-3 text-sm">
    <p className="break-words font-bold">{row.player1Name} — {row.player2Name}: {row.p1GamesWon}–{row.p2GamesWon}</p>
    <p>{new Date(row.date).toLocaleDateString()} · {(row.games??[]).map(g=>`${g.p1Score}–${g.p2Score}`).join(', ')} · revision {row.revision}</p>
    {Boolean(row.p1HandicapStart||row.p2HandicapStart)&&<p>Handicap starts: {row.p1HandicapStart??0}–{row.p2HandicapStart??0}</p>}
  </li>)}</ul>;
}
function ClubPlayerForm({player,busy,cancel,save}:{player:ClubPlayer|null;busy:boolean;cancel():void;save(id:string,revision:number,profile:PlayerProfile,operation:string):void}) {
  const [id]=useState(()=>player?.id??crypto.randomUUID());
  const [profile,setProfile]=useState<PlayerProfile>(()=>player?{name:player.name,nickname:player.nickname,handedness:player.handedness,avatar_color:player.avatar_color,notes:player.notes,active:player.active}:{name:'',nickname:null,handedness:'Right',avatar_color:'#22c55e',notes:'',active:true});
  const operation=useRef(crypto.randomUUID());
  const update=(patch:Partial<PlayerProfile>)=>{setProfile(value=>({...value,...patch}));operation.current=crypto.randomUUID();};
  return <form aria-label="Club player editor" className="space-y-2 rounded-xl border border-slate-300 p-2" onSubmit={e=>{e.preventDefault();save(id,player?.revision??0,profile,operation.current);}}>
    <label className="block text-sm">Full name<input className={input} required maxLength={40} value={profile.name} onChange={e=>update({name:e.target.value})}/></label>
    <label className="block text-sm">Short name<input className={input} maxLength={18} value={profile.nickname??''} onChange={e=>update({nickname:e.target.value||null})}/></label>
    <label className="block text-sm">Handedness<select className={input} value={profile.handedness} onChange={e=>update({handedness:e.target.value as 'Right'|'Left'})}><option>Right</option><option>Left</option></select></label>
    <label className="block text-sm">Player colour<input type="color" value={profile.avatar_color} onChange={e=>update({avatar_color:e.target.value})}/></label>
    <label className="block text-sm">Private player notes<textarea className={input} maxLength={10000} value={profile.notes} onChange={e=>update({notes:e.target.value})}/></label>
    <label className="block text-sm"><input type="checkbox" checked={profile.active} onChange={e=>update({active:e.target.checked})}/> Active player</label>
    <button className={button} disabled={busy}>Save club player</button><button type="button" className="p-2" onClick={cancel}>Cancel</button>
  </form>;
}
function ResultCorrection({match,busy,cancel,save}:{match:ClubMatch;busy:boolean;cancel():void;save(payload:ResultPayload,reason:string,operation:string):void}) {
  const [games,setGames]=useState(match.state.games.map(game=>({...game})));
  const [notes,setNotes]=useState(match.state.notes);
  const [reason,setReason]=useState('');
  const operation=useRef(crypto.randomUUID());
  const max=match.state.matchFormat==='BEST_OF_5'?5:match.state.matchFormat==='BEST_OF_3'?3:1;
  return <form aria-label="Correct club result" className="space-y-2 rounded-xl border border-slate-300 p-2" onSubmit={e=>{e.preventDefault();const {date,matchFormat,matchType,targetPoints,twoPointGap,p1HandicapStart,p2HandicapStart,durationSeconds}=match.state;save({date,matchFormat,matchType,targetPoints,twoPointGap,p1HandicapStart,p2HandicapStart,durationSeconds,games,notes},reason,operation.current);}}>
    <p className="text-sm">{match.state.player1Name} — {match.state.player2Name}</p>
    {games.map((game,index)=><div className="grid grid-cols-2 gap-2" key={index}>{(['p1Score','p2Score'] as const).map((field,side)=><label className="text-sm" key={field}>Game {index+1}, player {side+1}<input className={input} type="number" required min={0} max={999999} value={game[field]} onChange={e=>{setGames(rows=>rows.map((row,i)=>i===index?{...row,[field]:Number(e.target.value)}:row));operation.current=crypto.randomUUID();}}/></label>)}</div>)}
    <button type="button" className={button} disabled={games.length>=max} onClick={()=>{setGames(rows=>[...rows,{p1Score:0,p2Score:0}]);operation.current=crypto.randomUUID();}}>Add game</button>
    <button type="button" className={button} disabled={games.length<=1} onClick={()=>{setGames(rows=>rows.slice(0,-1));operation.current=crypto.randomUUID();}}>Remove last game</button>
    <label className="block text-sm">Private match notes<textarea className={input} maxLength={10000} value={notes} onChange={e=>{setNotes(e.target.value);operation.current=crypto.randomUUID();}}/></label>
    <label className="block text-sm">Correction reason<input className={input} required minLength={3} maxLength={1000} value={reason} onChange={e=>{setReason(e.target.value);operation.current=crypto.randomUUID();}}/></label>
    <button className={button} disabled={busy}>Save result correction</button><button type="button" className="p-2" onClick={cancel}>Cancel</button>
  </form>;
}
function PolicyForm({policy,busy,save}:{policy:ClubWorkspace['policy'];busy:boolean;save(publicResults:boolean,autoPublish:boolean):void}) {
  const [publicResults,setPublic]=useState(policy.public_results),[autoPublish,setAuto]=useState(policy.auto_publish_reports),[confirmed,setConfirmed]=useState(false);
  return <form className="space-y-2" onSubmit={e=>{e.preventDefault();save(publicResults,autoPublish);}}>
    <label className="block"><input type="checkbox" checked={publicResults} onChange={e=>{setPublic(e.target.checked);setConfirmed(false);}}/> Allow anyone on the internet to see published names and scores</label>
    <label className="block"><input type="checkbox" checked={autoPublish} onChange={e=>{setAuto(e.target.checked);setConfirmed(false);}}/> Publish reports from all approved referees immediately</label>
    <label className="block"><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I confirm this club's visibility and publication policy</label>
    <button className={button} disabled={busy||!confirmed}>Save publication policy</button>
  </form>;
}
