import type { CompetitionFormat, Player, SquashMatch } from '../types/squash';
import { parseBackup, type DatabaseBackup } from '../utils/backupUtils';
import { checkGameWinner } from '../utils/scoringEngine';

export interface ClubPlayer { id: string; club_id: string; name: string; nickname: string | null; handedness: 'Right'|'Left'; avatar_color: string; notes: string; active: boolean; revision: number; created_at: string }
export type PlayerProfile = Pick<ClubPlayer,'name'|'nickname'|'handedness'|'avatar_color'|'notes'|'active'>;
export interface ResultPayload {
  date: string; matchFormat: SquashMatch['matchFormat']; matchType: SquashMatch['matchType']; targetPoints: number; twoPointGap: boolean;
  p1HandicapStart: number; p2HandicapStart: number; games: {p1Score:number;p2Score:number}[]; durationSeconds: number; notes: string;
}
export interface ResultState extends ResultPayload { player1Name: string; player2Name: string; p1GamesWon: number; p2GamesWon: number; winnerSide: 1|2 }
export interface ClubMatch { id: string; club_id: string; player1_id: string; player2_id: string; competition_id: string|null; revision: number; publication_status: string; state: ResultState; can_correct?:boolean }
export interface PublishedResult { id: string; revision: number; date: string; player1Name: string; player2Name: string; p1GamesWon: number; p2GamesWon: number; games: {p1Score:number;p2Score:number}[]; winnerSide: 1|2; p1HandicapStart?:number;p2HandicapStart?:number }
export interface ClubWorkspace { players: ClubPlayer[]; competitions: {id:string;name:string;format:CompetitionFormat}[]; matches: ClubMatch[]; policy: {public_results:boolean;auto_publish_reports:boolean}; has_more: boolean }
export interface ResultRevision { revision:number;reason:string;publication_status:string;state:ResultState;created_at:string }
export interface ImportManifest {
  players: {localId:string;name:string;nickname:string|null;handedness:'Right'|'Left';avatar_color:string;notes:string;createdAt:string}[];
  competitions: {localId:string;name:string;format:CompetitionFormat}[];
  matches: {localId:string;player1LocalId:string;player2LocalId:string;competitionLocalId:string|null;result:ResultPayload}[];
}
export interface ImportPreview { backup: DatabaseBackup; origin: string; manifest: ImportManifest; skipped: number; operation: string; contents: string }
export interface ClubDataApi {
  workspace(club:string,offset?:number):Promise<ClubWorkspace>;
  player(club:string,id:string,revision:number,profile:PlayerProfile,operation:string):Promise<unknown>;
  report(club:string,id:string,p1:string,p2:string,competition:string|null,payload:ResultPayload,revision:number,reason:string,operation:string):Promise<unknown>;
  publish(club:string,id:string,revision:number,action:'publish'|'withdraw',reason:string,operation:string):Promise<unknown>;
  policy(club:string,publicResults:boolean,autoPublish:boolean):Promise<unknown>;
  published(club:string,offset?:number):Promise<{results:PublishedResult[];has_more:boolean}>;
  history(club:string,id:string,before?:number):Promise<{revisions:ResultRevision[]}>;
  importLocal(club:string,origin:string,manifest:ImportManifest,operation:string):Promise<{players_added:number;matches_added:number;competitions_added:number}>;
}
export function createClubDataApi(rpc:<T>(name:string,params?:Record<string,unknown>)=>Promise<T>):ClubDataApi {
  return {
    workspace:(club,offset=0)=>rpc('club_workspace',{target_club:club,page_offset:offset}),
    player:(club,id,revision,profile,operation)=>rpc('club_save_player',{target_club:club,player_id:id,expected_revision:revision,profile,operation_id:operation}),
    report:(club,id,p1,p2,competition,payload,revision,reason,operation)=>rpc('club_report_result',{target_club:club,match_id:id,player1:p1,player2:p2,competition,payload,expected_revision:revision,reason,operation_id:operation}),
    publish:(club,id,revision,action,reason,operation)=>rpc('club_publish_result',{target_club:club,match_id:id,expected_revision:revision,action,reason,operation_id:operation}),
    policy:(club,publicResults,autoPublish)=>rpc('club_data_policy',{target_club:club,public_results:publicResults,auto_publish_reports:autoPublish}),
    published:(club,offset=0)=>rpc('club_published_results',{target_club:club,page_offset:offset}),
    history:(club,id,before=Number.MAX_SAFE_INTEGER)=>rpc('club_result_history',{target_club:club,match_id:id,before_revision:before}),
    importLocal:(club,origin,manifest,operation)=>rpc('club_import_local',{target_club:club,origin,payload:manifest,operation_id:operation}),
  };
}
export const resultPayload = (match:SquashMatch):ResultPayload => ({date:match.date,matchFormat:match.matchFormat,matchType:match.matchType,
  targetPoints:match.targetPoints,twoPointGap:match.twoPointGap??true,p1HandicapStart:match.p1HandicapStart??0,p2HandicapStart:match.p2HandicapStart??0,
  games:match.games.map(({p1Score,p2Score})=>({p1Score,p2Score})),durationSeconds:match.totalDurationSeconds,notes:match.notes??''});

export function fullyCompleted(match:SquashMatch):boolean {
  const needed=match.matchFormat==='BEST_OF_5'?3:match.matchFormat==='BEST_OF_3'?2:1;
  let w1=0,w2=0;
  for(const game of match.games) {
    if(w1===needed||w2===needed||!checkGameWinner(game.p1Score,game.p2Score,match.targetPoints,match.twoPointGap??true))return false;
    const high=Math.max(game.p1Score,game.p2Score),low=Math.min(game.p1Score,game.p2Score);
    if(game.p1Score<(match.p1HandicapStart??0)||game.p2Score<(match.p2HandicapStart??0)
      ||((match.twoPointGap??true)?(high>match.targetPoints&&high-low!==2):high!==match.targetPoints))return false;
    if(game.p1Score>game.p2Score)w1++;else w2++;
  }
  return match.status==='COMPLETED'&&Math.max(w1,w2)===needed;
}
export function clubRosterCopies(club:string,players:ClubPlayer[]):Player[] {
  return players.filter(p=>p.active).map(p=>({id:`club:${club}:${p.id}`,clubId:club,cloudPlayerId:p.id,name:p.name,nickname:p.nickname??undefined,
    handedness:p.handedness,avatarBgColor:p.avatar_color,totalMatches:0,wins:0,losses:0,createdAt:p.created_at}));
}
export async function prepareClubImport(contents:string):Promise<ImportPreview> {
  const backup=parseBackup(contents);
  let origin=backup.data.originId;
  if(!origin) {
    // Old backups have no persistent database identity. Identical legacy data deduplicates across devices.
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(backup.data)));
    const hex=Array.from(new Uint8Array(digest).slice(0,16),n=>n.toString(16).padStart(2,'0')).join('');
    origin=`${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20)}`;
  }
  const profiles=new Map(backup.data.players.filter(p=>!p.clubId).map(p=>[p.id,p]));
  const linkedIds=new Set([...backup.data.players,...backup.data.matches.flatMap(m=>[m.player1,m.player2])].filter(p=>p.clubId).map(p=>p.id));
  const competitions=backup.data.competitions.filter(c=>!c.participantIds.some(id=>linkedIds.has(id)));
  const excludedCompetitions=new Set(backup.data.competitions.filter(c=>!competitions.includes(c)).map(c=>c.id));
  const eligible=backup.data.matches.filter(m=>!m.clubId&&!m.player1.clubId&&!m.player2.clubId
    &&!excludedCompetitions.has(m.competitionId??'')&&fullyCompleted(m));
  for(const match of eligible)for(const player of [match.player1,match.player2]) {
    if(!profiles.has(player.id))profiles.set(player.id,player);
  }
  const manifest:ImportManifest={
    players:[...profiles.values()].map(p=>({localId:p.id,name:p.name,nickname:p.nickname||null,handedness:p.handedness??'Right',avatar_color:p.avatarBgColor,notes:p.notes??'',createdAt:p.createdAt})),
    competitions:competitions.map(c=>({localId:c.id,name:c.name,format:c.format})),
    matches:eligible.map(m=>({localId:m.id,player1LocalId:m.player1.id,player2LocalId:m.player2.id,competitionLocalId:m.competitionId??null,result:resultPayload(m)})),
  };
  if(manifest.players.some(p=>p.name.length>40||(p.nickname?.length??0)>18))throw new Error('Some historical names exceed club limits (40/18). Keep the backup and review those names before migrating.');
  if(eligible.some(m=>m.targetPoints>99||m.totalDurationSeconds>604800))throw new Error('Some historical match rules exceed club limits. Keep the original backup for review.');
  if([manifest.players.length,manifest.competitions.length,manifest.matches.length].some(count=>count>1000)||new Blob([JSON.stringify(manifest)]).size>2097152)
    throw new Error('Migration exceeds 1,000 records per category or 2 MB of summaries. Keep the backup and split the migration for review.');
  return {backup,origin,manifest,skipped:backup.data.matches.length-eligible.length,operation:crypto.randomUUID(),contents};
}
