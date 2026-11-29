import { useEffect, useRef, useState } from 'react';
import { useSquash } from '../context/SquashContext';
import { checkpointForSaved, checkpointSignature } from '../lib/clubSync';
import { getClubSyncEngine } from '../lib/clubSyncClient';

/** Mounted under the single-tab storage lock, not under Settings. No signups or uploads without opt-in. */
export function ClubSyncRuntime(){
  const {activeMatchState,matches,savedDataNeedsReview}=useSquash();
  const engine=getClubSyncEngine();
  const [version,setVersion]=useState(0),[error,setError]=useState(''),[settingKey,setSettingKey]=useState(''),[problem,setProblem]=useState('');
  const previous=useRef(activeMatchState),latest=useRef(activeMatchState);
  latest.current=activeMatchState;
  const savedMatches=useRef(matches);savedMatches.current=matches;
  const signature=activeMatchState?checkpointSignature(activeMatchState):'';
  useEffect(()=>engine?.subscribe(()=>setVersion(value=>value+1)),[engine]);
  useEffect(()=>{
    if(!engine)return;let stopped=false;
    void Promise.all([engine.store.settings(),engine.store.list()]).then(([settings,rows])=>{
      if(stopped)return;setSettingKey(JSON.stringify(settings));
      const active=rows.find(row=>row.match===latest.current?.match.id);
      setProblem(active&&['conflict','denied','invalid'].includes(active.status)?'Club sync stopped: '+active.error:'');
    }).catch(reason=>{if(!stopped)setError(reason instanceof Error?reason.message:'Could not read the offline queue.');});
    return()=>{stopped=true;};
  },[engine,version,activeMatchState?.match.id]);
  useEffect(()=>{
    if(!engine||savedDataNeedsReview)return;
    let stopped=false;
    const flush=()=>{if(!navigator.onLine)return;void engine.reconcileCompleted(savedMatches.current).then(()=>engine.flush()).catch(reason=>{if(!stopped)setError(reason instanceof Error?reason.message:'Could not persist sync status. Export a backup.');});};
    const timer=setInterval(flush,10000);
    window.addEventListener('online',flush);window.addEventListener('focus',flush);
    flush();
    return()=>{stopped=true;clearInterval(timer);window.removeEventListener('online',flush);window.removeEventListener('focus',flush);};
  },[engine,savedDataNeedsReview]);
  useEffect(()=>{
    if(!engine||savedDataNeedsReview)return;let stopped=false;
    void engine.reconcileCompleted(matches).then(()=>{if(navigator.onLine)return engine.flush();})
      .catch(reason=>{if(!stopped)setError(reason instanceof Error?reason.message:'Could not recover the saved result for sync.');});
    return()=>{stopped=true;};
  },[engine,matches,settingKey,savedDataNeedsReview]);
  useEffect(()=>{
    if(!engine||savedDataNeedsReview||!latest.current)return;
    let stopped=false;
    void engine.capture(latest.current).then(()=>{if(!stopped)setError('');}).catch(reason=>{if(!stopped)setError(reason instanceof Error?reason.message:'The local match is retained, but its sync queue could not be saved.');});
    const timer=setTimeout(()=>{if(navigator.onLine)void engine.flush().catch(reason=>{if(!stopped)setError(String(reason));});},500);
    return()=>{stopped=true;clearTimeout(timer);};
  },[engine,signature,settingKey,savedDataNeedsReview]);
  useEffect(()=>{
    const last=previous.current;previous.current=activeMatchState;
    if(!engine||savedDataNeedsReview||!last||activeMatchState)return;
    const saved=matches.find(match=>match.id===last.match.id);
    void engine.capture(saved?checkpointForSaved(saved,last):last,saved?'completed':'abandoned')
      .then(()=>{if(navigator.onLine)return engine.flush();}).catch(reason=>setError(reason instanceof Error?reason.message:'The local copy was kept; synchronization failed.'));
  },[activeMatchState,matches,engine,savedDataNeedsReview]);
  return error||problem?<div role="alert" className="shrink-0 bg-red-100 px-3 py-2 text-xs text-red-900">{error||problem} Manage the queue in Settings → Data. The local copy is retained.</div>:null;
}
