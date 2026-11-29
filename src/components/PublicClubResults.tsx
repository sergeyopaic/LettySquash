import { useEffect, useState } from 'react';
import { getClubAccessApi } from '../lib/clubAccess';
import type { PublishedResult } from '../lib/clubData';
import { PublishedList } from './ClubDataPanel';

export default function PublicClubResults({club}:{club:string}) {
  const [results,setResults]=useState<PublishedResult[]>([]),[error,setError]=useState(''),[offset,setOffset]=useState(0),[more,setMore]=useState(false);
  useEffect(()=>{
    let cancelled=false;setResults([]);setMore(false);setError('');
    const api=getClubAccessApi()?.data;
    if(!api){setError('Club results are not configured on this installation.');return;}
    void api.published(club,offset).then(value=>{if(!cancelled){setResults(value.results);setMore(value.has_more);}})
      .catch(()=>{if(!cancelled)setError('Results could not be loaded. Check your connection and try again.');});
    return()=>{cancelled=true;};
  },[club,offset]);
  return <main className="mx-auto max-w-xl space-y-4 p-4"><h1 className="text-xl font-bold">Club results</h1>
    <p>Only published match names and scores are shown here.</p>{error&&<p role="alert">{error}</p>}<PublishedList results={results}/>
    <div className="flex gap-3"><button disabled={offset===0} onClick={()=>setOffset(value=>Math.max(0,value-50))}>Previous results</button><button disabled={!more} onClick={()=>setOffset(value=>value+50)}>More results</button></div><a className="underline" href="/">Open referee app</a>
  </main>;
}
