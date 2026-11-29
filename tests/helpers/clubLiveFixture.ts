import type { LiveMatchState, Player } from '../../src/types/squash';
export function clubLiveFixture(club:string,id:string,p1:string,p2:string):LiveMatchState {
  const player=(cloudPlayerId:string,name:string):Player=>({id:`club:${club}:${cloudPlayerId}`,clubId:club,cloudPlayerId,name,avatarBgColor:'#22c55e',handedness:'Right',createdAt:'2026-11-01T00:00:00Z',totalMatches:0,wins:0,losses:0});
  const first=player(p1,'Player 0'),second=player(p2,'Player 1');
  return {match:{id,clubId:club,date:'2026-11-30T00:00:00Z',player1:first,player2:second,p1GamesWon:0,p2GamesWon:0,games:[],decisions:[],
    matchFormat:'SINGLE_GAME',matchType:'FRIENDLY',targetPoints:11,twoPointGap:true,p1HandicapStart:0,p2HandicapStart:0,status:'IN_PROGRESS',totalDurationSeconds:0,
    initialServerId:first.id,initialServeSide:'R'},currentGameIndex:1,p1CurrentScore:0,p2CurrentScore:0,currentServerId:first.id,currentServeSide:'R',
    timerSeconds:0,clockUpdatedAt:Date.now(),isPaused:false,isTimerRunning:true,isGameWonModalOpen:false,isGameBreakActive:false,isGameBreakPaused:false,
    gameBreakTimerSeconds:120,lastGameWon:null,lastRallyLog:null,isHandout:false,history:[],decisions:[],pointLog:[]};
}
