import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClubDataPanel } from '../src/components/ClubDataPanel';
import { clubRosterCopies, createClubDataApi, prepareClubImport, type ClubDataApi, type ClubWorkspace } from '../src/lib/clubData';
import { SquashProvider, useSquash } from '../src/context/SquashContext';
import { createBackup, parseBackup } from '../src/utils/backupUtils';
import { DEFAULT_SETTINGS, type DatabaseSnapshot } from '../src/utils/database';

vi.mock('canvas-confetti',()=>({default:vi.fn()}));
const club='10000000-0000-4000-8000-000000000001';
const p1='20000000-0000-4000-8000-000000000001',p2='20000000-0000-4000-8000-000000000002';
const fixture=():ClubWorkspace=>({policy:{public_results:false,auto_publish_reports:false},has_more:false,competitions:[],matches:[],
  players:[p1,p2].map((id,i)=>({id,club_id:club,name:`Shared ${i}`,nickname:null,handedness:'Right',avatar_color:'#22c55e',notes:'Private note',active:true,revision:1,created_at:'2026-11-01T00:00:00Z'}))});
const snapshot=():DatabaseSnapshot=>({originId:'30000000-0000-4000-8000-000000000001',players:clubRosterCopies(club,fixture().players).map((p,i)=>({...p,id:`legacy${i}`,clubId:undefined,cloudPlayerId:undefined})),
  matches:[],competitions:[],folders:[],settings:DEFAULT_SETTINGS,activeMatchState:null});
const wrapper=({children}:{children:React.ReactNode})=><SquashProvider>{children}</SquashProvider>;
function apiMock():ClubDataApi{return {workspace:vi.fn().mockResolvedValue(fixture()),published:vi.fn().mockResolvedValue({results:[],has_more:false}),player:vi.fn().mockResolvedValue({}),report:vi.fn().mockResolvedValue({}),publish:vi.fn().mockResolvedValue({}),policy:vi.fn().mockResolvedValue({}),history:vi.fn().mockResolvedValue({revisions:[]}),importLocal:vi.fn().mockResolvedValue({players_added:2,matches_added:0,competitions_added:0})};}
beforeEach(()=>{localStorage.clear();sessionStorage.clear();});
afterEach(()=>{cleanup();vi.restoreAllMocks();});

describe('club migration and local identity',()=>{
  it('preserves origin through saves, backup, reload and restore',()=>{
    const first=renderHook(()=>useSquash(),{wrapper});
    const original=parseBackup(first.result.current.exportDatabaseBackup());
    expect(original.data.originId).toMatch(/^[0-9a-f-]{36}$/);
    first.unmount();
    const second=renderHook(()=>useSquash(),{wrapper});
    expect(parseBackup(second.result.current.exportDatabaseBackup()).data.originId).toBe(original.data.originId);
    act(()=>second.result.current.restoreDatabaseBackup(createBackup(snapshot())));
    expect(parseBackup(second.result.current.exportDatabaseBackup()).data.originId).toBe(snapshot().originId);
  });
  it('builds a whitelist manifest and excludes existing club copies and secrets',async()=>{
    const data=snapshot();
    data.players.push(...clubRosterCopies(club,fixture().players));
    const value=await prepareClubImport(createBackup(data));
    expect(value.manifest.players).toHaveLength(2);
    expect(value.origin).toBe(data.originId);
    expect(JSON.stringify(value.manifest)).not.toMatch(/cloudPlayerId|clubId|totalMatches|settings|access_token|refresh_token/);
  });
  it('gives identical legacy data a repeatable source even when export dates differ',async()=>{
    const data=snapshot();delete data.originId;
    const first=await prepareClubImport(createBackup(data,Date.parse('2026-11-01')));
    const second=await prepareClubImport(createBackup(data,Date.parse('2026-11-02')));
    expect(first.origin).toBe(second.origin);
    expect(first.origin).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('copies active profiles with tenant identity but never private player notes',()=>{
    const data=fixture();data.players[1].active=false;
    const copied=clubRosterCopies(club,data.players);
    expect(copied).toHaveLength(1);expect(copied[0]).toMatchObject({clubId:club,cloudPlayerId:p1,id:`club:${club}:${p1}`});
    expect(copied[0].notes).toBeUndefined();
    expect(parseBackup(createBackup({...snapshot(),players:copied})).data.players).toEqual(copied);
  });
  it('never migrates a local match mixing copied players from different clubs',async()=>{
    const players=clubRosterCopies(club,fixture().players);players[1].clubId='10000000-0000-4000-8000-000000000002';
    const data=snapshot();data.players=players;data.matches=[{id:'mixed-local-match',date:'2026-11-01T00:00:00Z',player1:players[0],player2:players[1],
      p1GamesWon:1,p2GamesWon:0,games:[{gameNumber:1,p1Score:11,p2Score:0,winnerId:players[0].id,durationSeconds:100}],decisions:[],
      matchFormat:'SINGLE_GAME',matchType:'FRIENDLY',targetPoints:11,status:'COMPLETED',winnerId:players[0].id,totalDurationSeconds:100}];
    const result=await prepareClubImport(createBackup(data));expect(result.manifest.players).toEqual([]);expect(result.manifest.matches).toEqual([]);expect(result.skipped).toBe(1);
  });
  it('marks a match from two copied players with its club and retains metadata through restart',()=>{
    const data=snapshot();data.players=clubRosterCopies(club,fixture().players);
    const view=renderHook(()=>useSquash(),{wrapper});
    act(()=>view.result.current.restoreDatabaseBackup(createBackup(data)));
    act(()=>view.result.current.startMatch(data.players[0].id,data.players[1].id,'SINGLE_GAME','FRIENDLY',data.players[0].id,'R',false,undefined,1,undefined,false));
    expect(view.result.current.activeMatchState?.match.clubId).toBe(club);
    act(()=>view.result.current.resetWholeMatch());
    expect(view.result.current.activeMatchState?.match.clubId).toBe(club);
    act(()=>view.result.current.recordPoint(data.players[0].id));
    act(()=>view.result.current.finishActiveMatch());
    expect(view.result.current.matches[0].clubId).toBe(club);
  });
  it('rejects inconsistent club identity inside a backup',()=>{
    const data=snapshot();data.players[0].clubId=club;
    expect(()=>createBackup(data)).toThrow();
  });
  it('passes expected revisions and operation identities to RPCs',async()=>{
    const rpc=vi.fn().mockResolvedValue({});const api=createClubDataApi(rpc);
    const player=fixture().players[0];
    await api.player(club,p1,1,player,'operation');
    expect(rpc).toHaveBeenCalledWith('club_save_player',expect.objectContaining({target_club:club,expected_revision:1,operation_id:'operation'}));
    await api.published(club,50);expect(rpc).toHaveBeenLastCalledWith('club_published_results',{target_club:club,page_offset:50});
  });
});

describe('shared club workspace',()=>{
  it('renders shared roster and saves a new profile through the server API',async()=>{
    const api=apiMock();render(<ClubDataPanel api={api} club={club} role="owner"/>,{wrapper});
    await screen.findByText('Shared 0');
    fireEvent.click(screen.getByRole('button',{name:'Add club player'}));
    const form=screen.getByRole('form',{name:'Club player editor'});
    fireEvent.change(within(form).getByLabelText('Full name'),{target:{value:'Alex van Loggerenberg'}});
    fireEvent.change(within(form).getByLabelText('Short name'),{target:{value:'Alex'}});
    fireEvent.submit(form);
    await waitFor(()=>expect(api.player).toHaveBeenCalledWith(club,expect.any(String),0,expect.objectContaining({name:'Alex van Loggerenberg',nickname:'Alex'}),expect.any(String)));
    await screen.findByText('Club player saved.');
  });
  it('requires a fresh explicit confirmation for public visibility and auto-publishing',async()=>{
    const api=apiMock();render(<ClubDataPanel api={api} club={club} role="owner"/>,{wrapper});
    await screen.findByText('Club roster');
    fireEvent.click(screen.getByText('Result visibility and publication policy'));
    fireEvent.click(screen.getByLabelText('Allow anyone on the internet to see published names and scores'));
    const save=screen.getByRole('button',{name:'Save publication policy'}) as HTMLButtonElement;
    expect(save.disabled).toBe(true);expect(api.policy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("I confirm this club's visibility and publication policy"));
    fireEvent.click(save);await waitFor(()=>expect(api.policy).toHaveBeenCalledWith(club,true,false));
  });
  it('gives viewers only the published projection without loading private roster',async()=>{
    const api=apiMock();render(<ClubDataPanel api={api} club={club} role="viewer"/>,{wrapper});
    await screen.findByText('No published results are available.');
    expect(api.workspace).not.toHaveBeenCalled();expect(api.published).toHaveBeenCalledWith(club,0);
    expect(screen.queryByText('Club roster')).toBeNull();expect(screen.queryByText('Migrate a local backup')).toBeNull();
  });
  it('clears stale club content on a permission/conflict failure and offers refresh',async()=>{
    const api=apiMock();render(<ClubDataPanel api={api} club={club} role="manager"/>,{wrapper});
    await screen.findByText('Shared 0');
    vi.mocked(api.workspace).mockRejectedValueOnce(new Error('Access revoked'));
    fireEvent.click(screen.getByRole('button',{name:'Refresh club data'}));
    await screen.findByText('Access revoked');expect(screen.queryByText('Private note: Private note')).toBeNull();
    expect(screen.getByRole('button',{name:'Refresh club data'})).toBeTruthy();
  });
});
