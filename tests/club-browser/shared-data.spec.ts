import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { ClubMatch, ClubWorkspace, ResultPayload } from '../../src/lib/clubData';
import { createBackup } from '../../src/utils/backupUtils';
import { DEFAULT_SETTINGS } from '../../src/utils/database';

const club='10000000-0000-4000-8000-000000000001',p1='20000000-0000-4000-8000-000000000001',p2='20000000-0000-4000-8000-000000000002';
const device='30000000-0000-4000-8000-000000000001',matchId='40000000-0000-4000-8000-000000000001';
const payload:ResultPayload={date:'2026-11-29T00:00:00Z',matchFormat:'SINGLE_GAME',matchType:'FRIENDLY',targetPoints:11,twoPointGap:true,p1HandicapStart:0,p2HandicapStart:0,games:[{p1Score:11,p2Score:5}],durationSeconds:600,notes:'Private match note'};
const workspace=():ClubWorkspace=>({policy:{public_results:false,auto_publish_reports:false},has_more:false,competitions:[],matches:[],players:[p1,p2].map((id,i)=>({id,club_id:club,name:i?'Shared Bob':'Shared Alice',nickname:i?'Bob':'Alice',handedness:'Right',avatar_color:'#22c55e',notes:'Private roster note',active:true,revision:1,created_at:'2026-11-01T00:00:00Z'}))});
function clubMatch(id=matchId):ClubMatch {return {id,club_id:club,player1_id:p1,player2_id:p2,competition_id:null,revision:1,publication_status:'reported',state:{...payload,player1Name:'Shared Alice',player2Name:'Shared Bob',p1GamesWon:1,p2GamesWon:0,winnerSide:1}};}
async function server(page:Page,role:'owner'|'referee',handler:(name:string,args:Record<string,unknown>)=>unknown) {
  const counters={signups:0};
  await page.route('https://club-test.invalid/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    let value:unknown;
    if(path==='/auth/v1/signup') {
      counters.signups++;
      const token=[{alg:'HS256',typ:'JWT'},{sub:p1,session_id:p2,role:'authenticated',is_anonymous:true,exp:Math.floor(Date.now()/1000)+3600}].map(v=>Buffer.from(JSON.stringify(v)).toString('base64url')).join('.')+'.fixture';
      value={access_token:token,refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,user:{id:p1,aud:'authenticated',role:'authenticated',is_anonymous:true,app_metadata:{},user_metadata:{},created_at:new Date().toISOString()}};
    } else if(path==='/rest/v1/rpc/club_register_device')value={device_id:device};
    else if(path==='/rest/v1/rpc/club_my_access')value={device_id:device,requests:[],clubs:[{club_id:club,club_name:'Court Club',role,expires_at:null}]};
    else if(path==='/rest/v1/rpc/club_admin_access')value={requests:[],devices:[]};
    else value=handler(path.split('/').at(-1)!,route.request().postDataJSON());
    if(value===undefined)throw new Error(`Unexpected request ${path}`);
    await route.fulfill({json:value,headers:{'access-control-allow-origin':'*'}});
  });
  return counters;
}
async function open(page:Page) {
  await page.goto('/');await page.getByTitle('Settings',{exact:true}).click();await page.getByRole('button',{name:'Data',exact:true}).click();
  await page.getByLabel('Device name').fill('Club judge');await page.getByRole('button',{name:'Connect this device',exact:true}).click();
  await page.getByLabel('Approved club').selectOption(club);
}

test('uses the shared roster for a real local match, then submits the completed result',async({page},testInfo)=>{
  const data=workspace();let submitted:Record<string,unknown>|null=null;
  await server(page,'referee',(name,args)=>{
    if(name==='club_workspace')return data;
    if(name==='club_report_result') {
      submitted=args;
      expect(args.player1).toBe(p1);expect(args.player2).toBe(p2);expect(args.expected_revision).toBe(0);
      const match=clubMatch(String(args.match_id));const result=args.payload as ResultPayload;
      match.state={...match.state,...result};data.matches=[match];return{match_id:match.id,revision:1,status:'reported'};
    }
  });
  await open(page);
  await page.getByRole('button',{name:'Copy club roster to this device',exact:true}).click();
  await expect(page.getByText(/Roster copied/)).toBeVisible();
  await page.getByRole('dialog',{name:'Settings',exact:true}).getByRole('button',{name:'Close dialog',exact:true}).click();
  await page.getByPlaceholder('Player 1',{exact:true}).fill('Shared Alice');
  await page.getByRole('button').filter({has:page.getByText('Shared Alice',{exact:true})}).first().click();
  await page.getByPlaceholder('Player 2',{exact:true}).fill('Shared Bob');
  await page.getByRole('button').filter({has:page.getByText('Shared Bob',{exact:true})}).first().click();
  await page.getByRole('button',{name:/Best of 3.*PARS-11/}).click();await page.getByRole('button',{name:/Single Game.*One game decides it/}).click();
  await page.getByRole('button',{name:'Start Refereeing',exact:true}).click();
  for(let i=0;i<11;i++)await page.getByTestId('score-player-1').click();
  await page.getByRole('button',{name:'Save Match & Exit to Home',exact:true}).click();
  await page.getByTitle('Settings',{exact:true}).click();await page.getByRole('button',{name:'Data',exact:true}).click();await page.getByLabel('Approved club').selectOption(club);
  await page.getByRole('button',{name:'Submit completed result',exact:true}).click();
  await expect(page.getByText(/Result submitted/)).toBeVisible();expect(submitted).not.toBeNull();
  expect(JSON.stringify(submitted)).not.toContain('Private roster note');
  await expect(page.getByRole('list',{name:'Club match history'})).toContainText('reported; revision 1');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath('shared-referee.png'),fullPage:true});
});

test('organizer publishes and corrects with revisions; public page stays private-field free and reflects withdrawal',async({page,browser},testInfo)=>{
  const data=workspace();data.matches=[clubMatch()];
  const revisions:{revision:number;reason:string;publication_status:string;state:ClubMatch['state'];created_at:string}[]=[];
  const handle=(name:string,args:Record<string,unknown>):unknown=>{
    if(name==='club_workspace')return data;
    if(name==='club_data_policy'){data.policy={public_results:Boolean(args.public_results),auto_publish_reports:Boolean(args.auto_publish_reports)};return{updated:true};}
    if(name==='club_publish_result') {
      expect(args.expected_revision).toBe(data.matches[0].revision);expect(String(args.reason).length).toBeGreaterThan(2);
      const m=data.matches[0];m.revision++;m.publication_status=args.action==='publish'?'published':'withdrawn';
      revisions.unshift({revision:m.revision,reason:String(args.reason),publication_status:m.publication_status,state:m.state,created_at:new Date().toISOString()});
      return{revision:m.revision,status:m.publication_status};
    }
    if(name==='club_report_result') {
      expect(args.expected_revision).toBe(2);expect(args.reason).toBe('Checked paper score sheet');
      const m=data.matches[0];m.revision=3;m.state={...m.state,...args.payload as ResultPayload,p1GamesWon:0,p2GamesWon:1,winnerSide:2};
      revisions.unshift({revision:3,reason:String(args.reason),publication_status:m.publication_status,state:m.state,created_at:new Date().toISOString()});return{revision:3,status:'published'};
    }
    if(name==='club_result_history')return{revisions};
    if(name==='club_published_results')return{results:data.policy.public_results&&data.matches[0].publication_status==='published'?[{id:matchId,revision:data.matches[0].revision,date:payload.date,player1Name:'Shared Alice',player2Name:'Shared Bob',p1GamesWon:data.matches[0].state.p1GamesWon,p2GamesWon:data.matches[0].state.p2GamesWon,games:data.matches[0].state.games,winnerSide:data.matches[0].state.winnerSide}]:[],has_more:false};
  };
  await server(page,'owner',handle);await open(page);
  await page.getByRole('button',{name:'Publish result',exact:true}).click();await page.getByLabel('Decision reason').fill('Confirmed by organizer');await page.getByRole('button',{name:'Confirm publish',exact:true}).click();
  await expect(page.getByRole('list',{name:'Club match history'})).toContainText('published; revision 2');
  await page.getByRole('button',{name:'Correct result',exact:true}).click();await page.getByLabel('Game 1, player 1').fill('5');await page.getByLabel('Game 1, player 2').fill('11');
  await page.getByLabel('Correction reason').fill('Checked paper score sheet');await page.getByRole('button',{name:'Save result correction',exact:true}).click();
  await expect(page.getByRole('list',{name:'Club match history'})).toContainText('published; revision 3');
  await page.getByRole('button',{name:'Revision history',exact:true}).click();await expect(page.getByLabel('Result revisions')).toContainText('Checked paper score sheet');
  await page.getByText('Result visibility and publication policy',{exact:true}).click();
  await page.getByLabel('Allow anyone on the internet to see published names and scores').check();await page.getByLabel("I confirm this club's visibility and publication policy").check();
  await page.getByRole('button',{name:'Save publication policy',exact:true}).click();await expect(page.getByText('Club publication policy updated.',{exact:true})).toBeVisible();
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:320,height:812}});const publicPage=await context.newPage();
  const counters=await server(publicPage,'referee',handle);
  await publicPage.goto(`http://127.0.0.1:5183/?clubResults=${club}`);
  await expect(publicPage.getByRole('list',{name:'Published results'})).toContainText('Shared Alice — Shared Bob: 0–1');
  await expect(publicPage.getByText('Private match note')).toHaveCount(0);await expect(publicPage.getByText('Private roster note')).toHaveCount(0);expect(counters.signups).toBe(0);
  await page.getByRole('button',{name:'Withdraw result',exact:true}).click();await page.getByLabel('Decision reason').fill('Duplicate entry confirmed');await page.getByRole('button',{name:'Confirm withdraw',exact:true}).click();
  await expect(page.getByRole('list',{name:'Club match history'})).toContainText('withdrawn; revision 4');
  await expect(page.getByLabel('Result revisions')).toHaveCount(0);
  await publicPage.reload();await expect(publicPage.getByText('No published results are available.')).toBeVisible();
  await context.close();await page.screenshot({path:testInfo.outputPath('shared-organizer.png'),fullPage:true});
});

test('migration requires keeping the original backup and preserves the local database',async({page})=>{
  const data=workspace();let imported=false;
  const origin='60000000-0000-4000-8000-000000000001';
  await server(page,'owner',(name,args)=>{
    if(name==='club_workspace')return data;
    if(name==='club_import_local'){
      expect(args.origin).toBe(origin);expect(args.target_club).toBe(club);
      expect((args.payload as {players:unknown[]}).players).toHaveLength(2);
      expect(JSON.stringify(args.payload)).not.toMatch(/fixture-refresh|access_token|refresh_token/);
      imported=true;return{players_added:2,matches_added:0,competitions_added:0};
    }
  });
  await open(page);
  const before=await page.evaluate(()=>localStorage.getItem('letty_squash_database_v1'));
  const contents=createBackup({originId:origin,players:data.players.map((p,i)=>({id:`legacy${i}`,name:p.name,avatarBgColor:p.avatar_color,
    totalMatches:0,wins:0,losses:0,createdAt:p.created_at})),matches:[],competitions:[],folders:[],settings:DEFAULT_SETTINGS,activeMatchState:null});
  await page.getByText('Migrate a local backup',{exact:true}).click();
  await page.getByLabel('Local backup file').setInputFiles({name:'local-backup.json',mimeType:'application/json',buffer:Buffer.from(contents)});
  const confirm=page.getByRole('button',{name:'Confirm atomic import',exact:true});
  await expect(confirm).toBeDisabled();expect(imported).toBe(false);
  await page.getByRole('button',{name:'Keep original backup',exact:true}).click();await expect(confirm).toBeEnabled();
  await confirm.click();await expect(page.getByText(/Migration complete: 2 players and 0 matches/)).toBeVisible();
  expect(imported).toBe(true);expect(await page.evaluate(()=>localStorage.getItem('letty_squash_database_v1'))).toBe(before);
});
