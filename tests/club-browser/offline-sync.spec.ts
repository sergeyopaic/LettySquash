import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { LiveCheckpoint, SyncAck, TransferOffer, QueueRecord } from '../../src/lib/clubSync';
import type { LiveMatchState } from '../../src/types/squash';

test.use({serviceWorkers:'allow'});
const club='10000000-0000-4000-8000-000000000001',p1='20000000-0000-4000-8000-000000000001',p2='20000000-0000-4000-8000-000000000002';
const deviceA='30000000-0000-4000-8000-000000000001',deviceB='30000000-0000-4000-8000-000000000002';
const dbName='letty-club-sync-v1:https://club-test.invalid';
async function queued(page:Page):Promise<QueueRecord[]>{return page.evaluate(async name=>new Promise((resolve,reject)=>{
  const request=indexedDB.open(name,1);request.onerror=()=>reject(request.error);request.onsuccess=()=>{
    const db=request.result;const tx=db.transaction('records','readonly'),all=tx.objectStore('records').getAll();
    tx.oncomplete=()=>{db.close();resolve(all.result);};tx.onabort=()=>reject(tx.error);
  };
}),dbName);}
class Server {
  matches=new Map<string,LiveCheckpoint>();receipts=new Map<string,SyncAck>();events=new Set<string>();finished=new Set<string>();offers:TransferOffer[]=[];
  loseFirstReply=false;lost=false;applyCalls=0;accessEnabled=true;
  async install(page:Page,device:string){
    // WebKit bypasses Playwright routing on service-worker-controlled pages.
    // Mock the HTTP boundary, retaining the real SDK, Auth storage and offline shell.
    await page.exposeFunction('__clubRpc',async (url:string,bodyText:string|null)=>{
      const name=new URL(url).pathname.split('/').at(-1)!;
      const args=JSON.parse(bodyText??'{}');let body:unknown;
      const fail=(code:string,message:string):never=>{throw Object.assign(new Error(message),{code});};
      try{
        if(name==='signup'){
          const token=[{alg:'HS256',typ:'JWT'},{sub:device,session_id:device,role:'authenticated',is_anonymous:true,exp:Math.floor(Date.now()/1000)+3600}].map(v=>Buffer.from(JSON.stringify(v)).toString('base64url')).join('.')+'.fixture';
          body={access_token:token,refresh_token:'fixture-refresh',expires_in:3600,token_type:'bearer',user:{id:device,aud:'authenticated',role:'authenticated',is_anonymous:true,app_metadata:{},user_metadata:{},created_at:new Date().toISOString()}};
        }else if(name==='club_register_device')body={device_id:device};
        else if(name==='club_my_access')body={device_id:device,requests:[],clubs:this.accessEnabled?[{club_id:club,club_name:'Court Club',role:'referee',expires_at:null}]:[]};
        else if(name==='club_workspace')body={policy:{public_results:false,auto_publish_reports:false},has_more:false,competitions:[],matches:[],
          players:[p1,p2].map((id,i)=>({id,club_id:club,name:i?'Sync Bob':'Sync Alice',nickname:i?'Bob':'Alice',handedness:'Right',avatar_color:'#22c55e',notes:'Private roster note',active:true,revision:1,created_at:'2026-11-01T00:00:00Z'}))};
        else if(name==='club_sync_read')body={device_id:device,matches:[...this.matches.values()].filter(m=>!args.match_id||m.id===args.match_id),offers:this.offers,
          devices:[{id:deviceA,name:'Court A'},{id:deviceB,name:'Court B'}]};
        else if(name==='club_sync_apply'){
          this.applyCalls++;const old=this.matches.get(args.match_id);
          if(old&&(old.assigned_device_id!==device||old.epoch!==(args.expected_epoch??1)))fail('40001','Ownership changed');
          const receipt=this.receipts.get(args.batch_id);
          if(receipt)body=receipt;
          else{
            if((old?.revision??0)!==args.expected_revision)fail('40001','Revision changed');
            if(this.offers.some(o=>o.match_id===args.match_id))fail('40001','Pending handoff');
            for(const event of args.events)if(this.events.has(event.id))fail('23505','Duplicate event');
            const state=args.state as LiveMatchState;
            const live:LiveCheckpoint={club_id:club,id:args.match_id,assigned_device_id:device,revision:(old?.revision??0)+1,epoch:old?.epoch??1,
              phase:args.abandoned?'abandoned':state.match.status==='COMPLETED'?'completed':'active',state,updated_at:new Date().toISOString()};
            this.matches.set(live.id,live);for(const event of args.events)this.events.add(event.id);
            const ack={revision:live.revision,epoch:live.epoch,phase:live.phase,assigned_device_id:device};this.receipts.set(args.batch_id,ack);body=ack;
            if(this.loseFirstReply&&!this.lost){this.lost=true;return {abort:true};}
          }
        }else if(name==='club_sync_finish'){
          const live=this.matches.get(args.match_id);if(!live||live.assigned_device_id!==device)fail('42501','Assigned device required');
          if(!this.finished.has(args.operation_id)){if(live!.revision!==args.expected_revision||live!.phase!=='completed')fail('40001','Sync complete state first');this.finished.add(args.operation_id);live!.phase='reported';live!.revision++;}
          body={status:'reported',revision:1};
        }else if(name==='club_sync_offer'){
          const live=this.matches.get(args.match_id);if(!live||live.assigned_device_id!==device)fail('42501','Assigned device required');
          if(live!.revision!==args.expected_revision||live!.epoch!==args.expected_epoch)fail('40001','Refresh assignment');
          if(live!.state.isTimerRunning)fail('23514','Pause first');
          this.offers=[{id:args.operation_id,match_id:args.match_id,from_device_id:device,target_device_id:args.target_device,reason:args.reason,expires_at:'2030-01-01T00:00:00Z'}];body={offer_id:args.operation_id};
        }else if(name==='club_sync_accept'){
          const offer=this.offers.find(o=>o.id===args.offer_id);if(!offer||offer.target_device_id!==device)fail('42501','Target required');
          const live=this.matches.get(offer!.match_id)!;if(live.revision!==args.expected_revision||live.epoch!==args.expected_epoch)fail('40001','Refresh assignment');
          if(!args.cancel){live.assigned_device_id=device;live.epoch++;live.revision++;}this.offers=[];
          body={revision:live.revision,epoch:live.epoch,assigned_device_id:device};
        }else throw new Error(`Unexpected request ${name}`);
        return {status:200,body};
      }catch(error){
        const code=(error as {code?:string}).code;if(!code)throw error;
        return {status:409,body:{code,message:String(error)}};
      }
    });
    await page.addInitScript(()=>{
      const original=window.fetch.bind(window);
      window.fetch=async(input,init)=>{
        const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
        if(!url.startsWith('https://club-test.invalid/'))return original(input,init);
        if(!navigator.onLine)throw new TypeError('Offline');
        const request=new Request(input,init);
        const result=await (window as unknown as {__clubRpc(url:string,body:string|null):Promise<{abort?:boolean;status:number;body:unknown}>}).__clubRpc(url,request.method==='GET'?null:await request.text());
        if(result.abort)throw new TypeError('Lost response');
        return new Response(JSON.stringify(result.body),{status:result.status,headers:{'content-type':'application/json'}});
      };
    });
  }
}
async function open(page:Page,enable=false){
  await page.goto('/');await page.getByTitle('Settings',{exact:true}).click();await page.getByRole('button',{name:'Data',exact:true}).click();
  await page.getByLabel('Device name').fill('Court device');await page.getByRole('button',{name:'Connect this device',exact:true}).click();
  await page.getByLabel('Approved club').selectOption(club);
  if(enable){await page.getByLabel('Enable live sync on this device').click();await expect(page.getByLabel('Enable live sync on this device')).toBeChecked();await expect(page.getByText(/Sync enabled/)).toBeVisible();}
}
async function start(page:Page){
  await page.getByRole('button',{name:'Copy club roster to this device',exact:true}).click();await expect(page.getByText(/Roster copied/)).toBeVisible();
  await page.getByRole('dialog',{name:'Settings',exact:true}).getByRole('button',{name:'Close dialog',exact:true}).click();
  for(const [placeholder,name]of [['Player 1','Sync Alice'],['Player 2','Sync Bob']]){
    await page.getByPlaceholder(placeholder,{exact:true}).fill(name);await page.getByRole('button').filter({has:page.getByText(name,{exact:true})}).first().click();
  }
  await page.getByRole('button',{name:/Best of 3.*PARS-11/}).click();await page.getByRole('button',{name:/Single Game.*One game decides it/}).click();
  await page.getByRole('button',{name:'Start Refereeing',exact:true}).click();
}
async function settings(page:Page){await page.getByRole('button',{name:'Home',exact:true}).click();await page.getByTitle('Settings',{exact:true}).click();await page.getByRole('button',{name:'Data',exact:true}).click();await page.getByLabel('Approved club').selectOption(club);}
async function waitForOffline(page:Page){await page.evaluate(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise<void>(resolve=>navigator.serviceWorker.addEventListener('controllerchange',()=>resolve(),{once:true}));});}

test('persists offline rallies through reload and retries a lost response without duplicate points/results',async({page,context})=>{
  test.setTimeout(60000);const server=new Server();server.loseFirstReply=true;await server.install(page,deviceA);await open(page,true);
  await waitForOffline(page);await start(page);await context.setOffline(true);
  for(let i=0;i<3;i++)await page.getByTestId('score-player-1').click();
  await expect.poll(async()=>(await queued(page))[0]?.state.p1CurrentScore).toBe(3);
  await page.reload();await page.getByRole('button',{name:'Resume Match',exact:true}).click();await page.getByTestId('score-player-1').click();
  await expect.poll(async()=>(await queued(page))[0]?.state.p1CurrentScore).toBe(4);
  await context.setOffline(false);await expect.poll(()=>server.lost).toBe(true);
  await settings(page);await page.getByRole('button',{name:'Sync now',exact:true}).click();
  await expect.poll(async()=>(await queued(page))[0]?.status).toBe('synced');
  expect([...server.matches.values()][0].state.p1CurrentScore).toBe(4);expect(server.receipts.size).toBe(1);
  await page.getByRole('dialog',{name:'Settings',exact:true}).getByRole('button',{name:'Close dialog',exact:true}).click();await page.getByRole('button',{name:'Live Match',exact:true}).click();
  for(let i=0;i<7;i++)await page.getByTestId('score-player-1').click();await page.getByRole('button',{name:'Save Match & Exit to Home',exact:true}).click();
  await expect.poll(()=>server.finished.size,{timeout:15000}).toBe(1);await expect.poll(async()=>(await queued(page))[0]?.status).toBe('reported');
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.matches[0]);expect(saved.pointLog).toHaveLength(11);
  await page.reload();await expect.poll(()=>server.finished.size).toBe(1);expect([...server.matches.values()][0].state.p1CurrentScore).toBe(11);
});

test('two devices confirm a paused handoff and the stale source keeps its offline branch',async({page,browser},testInfo)=>{
  test.setTimeout(60000);const server=new Server();await server.install(page,deviceA);await open(page,true);await start(page);
  for(let i=0;i<3;i++)await page.getByTestId('score-player-1').click();
  await settings(page);await page.getByRole('button',{name:'Pause local timer for handoff',exact:true}).click();await page.getByRole('button',{name:'Sync now',exact:true}).click();
  await expect.poll(()=>[...server.matches.values()][0]?.state.isTimerRunning).toBe(false);
  await expect.poll(async()=>(await queued(page))[0]?.status).toBe('synced');
  await page.getByRole('button',{name:'Refresh referee assignments',exact:true}).click();
  const receiving=await browser.newContext({baseURL:'http://127.0.0.1:5183',serviceWorkers:'block',viewport:{width:320,height:812}});const target=await receiving.newPage();await server.install(target,deviceB);await open(target);
  // A newer checkpoint arrives after the source reviewed the assignment.
  [...server.matches.values()][0].revision++;
  await page.getByLabel('Receiving device').selectOption(deviceB);await page.getByRole('button',{name:'Offer paused match',exact:true}).click();
  await expect(page.getByText(/Checkpoint updated\. Review/)).toBeVisible();expect(server.offers).toHaveLength(0);
  await page.getByLabel('Receiving device').selectOption(deviceB);await page.getByRole('button',{name:'Offer paused match',exact:true}).click();await expect.poll(()=>server.offers.length).toBe(1);
  await target.getByRole('button',{name:'Refresh referee assignments',exact:true}).click();await target.getByRole('button',{name:'Accept paused match',exact:true}).click();
  await expect(target.getByText(/Handoff accepted/)).toBeVisible();expect([...server.matches.values()][0].assigned_device_id).toBe(deviceB);
  expect(await target.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await target.screenshot({path:testInfo.outputPath('paused-handoff.png'),fullPage:true});
  await target.getByRole('dialog',{name:'Settings',exact:true}).getByRole('button',{name:'Close dialog',exact:true}).click();await target.getByRole('button',{name:'Live Match',exact:true}).click();
  await target.getByTestId('score-player-1').click();await expect.poll(()=>[...server.matches.values()][0].state.p1CurrentScore).toBe(4);
  await page.context().setOffline(true);await page.getByRole('dialog',{name:'Settings',exact:true}).getByRole('button',{name:'Close dialog',exact:true}).click();await page.getByRole('button',{name:'Live Match',exact:true}).click();
  await page.getByTestId('score-player-1').click();await page.getByTestId('score-player-1').click();await expect.poll(async()=>(await queued(page))[0]?.state.p1CurrentScore).toBe(5);
  await page.context().setOffline(false);await settings(page);await page.getByRole('button',{name:'Sync now',exact:true}).click();
  await expect.poll(async()=>(await queued(page))[0]?.status).toBe('conflict');expect([...server.matches.values()][0].state.p1CurrentScore).toBe(4);
  expect((await queued(page))[0].state.p1CurrentScore).toBe(5);await receiving.close();
});

test('retains the local score and exports the original queue when IndexedDB records are damaged',async({page,context},testInfo)=>{
  const server=new Server();await server.install(page,deviceA);await open(page,true);await start(page);await context.setOffline(true);
  await page.getByTestId('score-player-1').click();await expect.poll(async()=>(await queued(page))[0]?.state.p1CurrentScore).toBe(1);
  await page.evaluate(async name=>new Promise<void>((resolve,reject)=>{
    const request=indexedDB.open(name,1);request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('records','readwrite'),store=tx.objectStore('records'),all=store.getAll();
      all.onsuccess=()=>{const row=all.result[0];row.revision=-1;store.put(row);};
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
    };request.onerror=()=>reject(request.error);
  }),dbName);
  await context.setOffline(false);await page.reload();await page.getByRole('button',{name:'Resume Match',exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:'Offline storage is damaged'})).toBeVisible();
  await settings(page);
  const download=page.waitForEvent('download',{predicate:value=>value.suggestedFilename()==='letty-sync-queue-backup.json'});
  await page.getByRole('button',{name:'Back up local sync queue',exact:true}).click();
  const file=await download;const path=testInfo.outputPath('sync-queue-backup.json');
  // Windows Chromium can briefly retain an exclusive handle after reporting completion.
  await expect(async()=>{
    await file.saveAs(path);const exported=JSON.parse(await readFile(path,'utf8'));
    expect(exported.records[0]).toMatchObject({revision:-1,state:{p1CurrentScore:1}});
  }).toPass({timeout:10000,intervals:[100,250,1000]});
  expect((await queued(page))[0].revision).toBe(-1);expect((await queued(page))[0].state.p1CurrentScore).toBe(1);
});

test('recovers a locally saved result after Save & Exit loses its IndexedDB commit',async({page,context})=>{
  test.setTimeout(60000);const server=new Server();await server.install(page,deviceA);await open(page,true);await waitForOffline(page);await start(page);
  await context.setOffline(true);
  for(let i=0;i<10;i++)await page.getByTestId('score-player-1').click();
  await expect.poll(async()=>(await queued(page))[0]?.state.p1CurrentScore).toBe(10);
  await page.evaluate(()=>{
    const original=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,key){
      if(this.name==='records'&&value.reportRequested)throw new DOMException('Interrupted queue commit','QuotaExceededError');
      return key===undefined?original.call(this,value):original.call(this,value,key);
    };
  });
  await page.getByTestId('score-player-1').click();await page.getByRole('button',{name:'Save Match & Exit to Home',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.matches[0].pointLog.length)).toBe(11);
  const interrupted=(await queued(page))[0];expect(interrupted.reportRequested).toBe(false);expect(server.finished.size).toBe(0);
  await page.reload();
  await expect.poll(async()=>(await queued(page))[0]?.reportRequested).toBe(true);
  expect((await queued(page))[0]).toMatchObject({finishOperation:interrupted.finishOperation,state:{p1CurrentScore:11,pointLog:expect.any(Array)}});
  expect((await queued(page))[0].state.pointLog).toHaveLength(11);
  await context.setOffline(false);await expect.poll(()=>server.finished.size,{timeout:15000}).toBe(1);
  await expect.poll(async()=>(await queued(page))[0]?.status).toBe('reported');
  await page.reload();expect(server.finished.size).toBe(1);
});

test('pauses sync offline, retains queued changes on reload and validates access before resuming',async({page,context},testInfo)=>{
  const server=new Server();await server.install(page,deviceA);await open(page,true);await waitForOffline(page);await start(page);
  await context.setOffline(true);await page.getByTestId('score-player-1').click();
  await expect.poll(async()=>(await queued(page))[0]?.state.p1CurrentScore).toBe(1);
  await page.getByRole('button',{name:'Home',exact:true}).click();await page.getByTitle('Settings',{exact:true}).click();await page.getByRole('button',{name:'Data',exact:true}).click();
  const before=(await queued(page))[0];
  await page.getByRole('button',{name:'Pause all automatic club sync',exact:true}).click();
  await expect(page.getByRole('region',{name:'Local club sync controls'}).getByRole('status')).toContainText('Automatic sync paused');
  expect((await queued(page))[0]).toEqual(before);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath('offline-sync-paused.png'),fullPage:true});
  await page.reload();await page.getByRole('button',{name:'Resume Match',exact:true}).click();
  await context.setOffline(false);await settings(page);
  await expect(page.getByLabel('Enable live sync on this device')).not.toBeChecked();
  await page.getByRole('button',{name:'Sync now',exact:true}).click();expect(server.applyCalls).toBe(0);
  server.accessEnabled=false;await page.getByLabel('Enable live sync on this device').click();
  await expect(page.getByRole('region',{name:'Offline club sync'}).getByRole('alert')).toContainText('Approved referee access required');
  await expect(page.getByLabel('Enable live sync on this device')).not.toBeChecked();expect(server.applyCalls).toBe(0);
  server.accessEnabled=true;
  await page.getByLabel('Enable live sync on this device').click();await expect(page.getByLabel('Enable live sync on this device')).toBeChecked();
  await page.getByRole('button',{name:'Sync now',exact:true}).click();await expect.poll(()=>[...server.matches.values()][0]?.state.p1CurrentScore).toBe(1);
});
