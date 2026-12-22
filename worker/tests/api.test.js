import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../src/worker.js';

class Binding {
 constructor(db){this.db=db}
 prepare(sql){const self=this;return {bind(...values){return {
  first:async()=>self.db.prepare(sql).get(...values)||null,
  all:async()=>({results:self.db.prepare(sql).all(...values)}),
  run:async()=>{const r=self.db.prepare(sql).run(...values);return {meta:{changes:r.changes}}}
 }}}}
 async batch(statements){this.db.exec('BEGIN');try{const out=[];for(const s of statements)out.push(await s.run());this.db.exec('COMMIT');return out}catch(e){this.db.exec('ROLLBACK');throw e}}
}
function setup(){const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../migrations/0001_init.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0002_backup_lock.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0003_fee_at_mark.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0004_dashboard_bridge.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0005_custom_sessions.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../migrations/0006_owner_signup.sql',import.meta.url),'utf8'));
 const env={DB:new Binding(db),ADMIN_SECRET:'a'.repeat(64),CODE_SECRET:'b'.repeat(64),ASSETS:{fetch:()=>new Response('static')}};
 let cookie='';async function send(path,method='GET',data,admin=false){const headers={origin:'https://local.test',...(data?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{}),...(admin?{authorization:'Bearer '+env.ADMIN_SECRET}:{})};const request=new Request('https://local.test'+path,{method,headers,body:data?JSON.stringify(data):undefined});const pending=[];const response=await worker.fetch(request,env,{waitUntil:p=>pending.push(p)});const c=response.headers.get('set-cookie');if(c)cookie=c.split(';')[0];await Promise.allSettled(pending);const json=await response.json();return {status:response.status,...json}}
 return {db,send,env};
}
test('owner provisions client, grants access, member marks once, and revocation ends access',async()=>{
 const {send,db}=setup(),today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 let r=await send('/api/admin/license','POST',{mobile:'9000000001',name:'My Business',password:'secure password 123',expires_at:'2099-12-31'},true);assert.equal(r.ok,true);
 r=await send('/api/login','POST',{mobile:'9000000001',password:'secure password 123'});assert.equal(r.ok,true);
 r=await send('/api/me');assert.equal(r.role,'owner');
 r=await send('/api/members','POST',{name:'Member A',mobile:'9000000002',fee_morning:6000,fee_lunch:0,fee_night:7000,credit:0});assert.equal(r.ok,true);const id=r.id;
 r=await send('/api/members/'+id+'/access','POST',{enabled:true});assert.equal(r.ok,true);const code=r.code;
 r=await send('/api/member/login','POST',{business_mobile:'9000000001',mobile:'9000000002',code});assert.equal(r.ok,true);
 r=await send('/api/attendance','POST',{session:'morning',day:today});assert.equal(r.ok,true);
 r=await send('/api/attendance','POST',{session:'morning',day:today});assert.equal(r.status,409);
 r=await send('/api/attendance?month='+today.slice(0,7));assert.equal(r.rows.length,1);
 // Owner can revoke the member without deleting historical attendance.
 r=await send('/api/login','POST',{mobile:'9000000001',password:'secure password 123'});assert.equal(r.ok,true);
 r=await send('/api/members/'+id+'/access','POST',{enabled:false});assert.equal(r.ok,true);
 assert.equal(db.prepare('SELECT count(*) AS n FROM attendance').get().n,1);
 r=await send('/api/member/login','POST',{business_mobile:'9000000001',mobile:'9000000002',code});assert.equal(r.status,401);
});
test('rejects cross-origin mutations and unauthorized admin calls',async()=>{
 const {env,send}=setup();let r=await send('/api/admin/license','POST',{mobile:'9000000001',name:'X',expires_at:'2099-12-31',password:'secure password'});assert.equal(r.status,403);
 const req=new Request('https://local.test/api/login',{method:'POST',headers:{origin:'https://evil.example'},body:'{}'});
 r=await worker.fetch(req,env,{waitUntil(){}});assert.equal(r.status,403);
});
test('Drive OAuth creates a backup in the owner account and records its revision',async()=>{
 const {send,env,db}=setup();env.GOOGLE_CLIENT_ID='id.apps.googleusercontent.com';env.GOOGLE_CLIENT_SECRET='client-secret';env.TOKEN_ENCRYPTION_KEY=Buffer.alloc(32,7).toString('base64');
 await send('/api/admin/license','POST',{mobile:'9000000001',name:'Drive Business',password:'secure password 123',expires_at:'2099-12-31'},true);
 const login=await worker.fetch(new Request('https://local.test/api/login',{method:'POST',headers:{origin:'https://local.test'},body:JSON.stringify({mobile:'9000000001',password:'secure password 123'})}),env,{waitUntil(){}});
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const start=await worker.fetch(new Request('https://local.test/api/google/start',{headers:{cookie}}),env,{waitUntil(){}});
 assert.equal(start.status,200);const state=new URL((await start.json()).url).searchParams.get('state');assert.ok(state);
 const old=globalThis.fetch;let uploads=0;
 globalThis.fetch=async (url,init)=>{
  if(String(url).includes('oauth2.googleapis.com/token'))return Response.json({access_token:'access',refresh_token:'refresh'});
  if(String(url).includes('/drive/v3/about'))return Response.json({user:{emailAddress:'owner@example.com'}});
  if(String(url).includes('/upload/drive/v3/files')){uploads++;assert.match(init.body,/management-live/);return Response.json({id:'file123'})}
  throw Error('unexpected fetch '+url);
 };
 try{
  const callback=await worker.fetch(new Request('https://local.test/api/google/callback?state='+state+'&code=code'),env,{waitUntil(){}});
  assert.equal(callback.status,302);assert.equal(uploads,1);
  const row=db.prepare('SELECT drive_file_id,drive_refresh_token,revision,backed_up_revision FROM businesses').get();
  assert.equal(row.drive_file_id,'file123');assert.notEqual(row.drive_refresh_token,'refresh');assert.equal(row.backed_up_revision,row.revision);
 }finally{globalThis.fetch=old}
});
test('owner cannot edit a member from another business',async()=>{
 const {send,db}=setup();
 await send('/api/admin/license','POST',{mobile:'9000000001',name:'A',password:'secure password 123',expires_at:'2099-12-31'},true);
 await send('/api/admin/license','POST',{mobile:'9000000003',name:'B',password:'secure password 456',expires_at:'2099-12-31'},true);
 const other=db.prepare('SELECT id FROM businesses WHERE mobile=?').get('9000000003').id;
 const id=crypto.randomUUID();db.prepare('INSERT INTO members(id,business_id,name,mobile) VALUES(?,?,?,?)').run(id,other,'Private member','9000000002');
 await send('/api/login','POST',{mobile:'9000000001',password:'secure password 123'});
 const r=await send('/api/members/'+id,'PATCH',{name:'Changed',mobile:'9000000002',fee_morning:0,fee_lunch:0,fee_night:0,credit:0});
 assert.equal(r.status,404);
 assert.equal(db.prepare('SELECT name FROM members WHERE id=?').get(id).name,'Private member');
});

test('owner and member sessions survive a fresh request with bearer token and reject revoked access',async()=>{
 const {env,send}=setup();
 await send('/api/admin/license','POST',{mobile:'9000000001',name:'A',password:'secure password 123',expires_at:'2099-12-31'},true);
 const response=await worker.fetch(new Request('https://local.test/api/login',{method:'POST',headers:{origin:'https://local.test'},body:JSON.stringify({mobile:'9000000001',password:'secure password 123'})}),env,{waitUntil(){}});
 const login=await response.json();assert.match(login.session_token,/^[a-f0-9]{64}$/);
 const me=await worker.fetch(new Request('https://local.test/api/me',{headers:{authorization:'Bearer '+login.session_token}}),env,{waitUntil(){}});
 assert.equal((await me.json()).role,'owner');
 const logout=await worker.fetch(new Request('https://local.test/api/logout',{method:'POST',headers:{origin:'https://local.test',authorization:'Bearer '+login.session_token}}),env,{waitUntil(){}});
 assert.equal(logout.status,200);
 const denied=await worker.fetch(new Request('https://local.test/api/me',{headers:{authorization:'Bearer '+login.session_token}}),env,{waitUntil(){}});
 assert.equal(denied.status,401);
});

test('GitHub dashboard syncs selected member and confirms marks without exposing them to another origin',async()=>{
 const {env,send}=setup();
 await send('/api/admin/license','POST',{mobile:'9000000001',name:'Drive Business',password:'secure password 123',expires_at:'2099-12-31'},true);
 const web='https://dikshantkhillare02-afk.github.io',url='https://local.test';
 async function request(path,method='GET',data,token,origin=web){const headers={origin,...(token?{authorization:'Bearer '+token}:{}),...(data?{'content-type':'application/json'}:{})};const res=await worker.fetch(new Request(url+path,{method,headers,body:data?JSON.stringify(data):undefined}),env,{waitUntil(){}});return {status:res.status,cors:res.headers.get('access-control-allow-origin'),...(await res.json())}}
 const login=await request('/api/login','POST',{mobile:'9000000001',password:'secure password 123'});assert.equal(login.status,200);assert.equal(login.cors,web);const owner=login.session_token;
 const profile={id:'123456',name:'Member A',phone:'9000000002',sessions:[{id:'morning',name:'Morning',price:6000}],policy:'f'.repeat(64)};
 let r=await request('/api/bridge/profiles','POST',{profiles:[profile]},owner);assert.equal(r.ok,true);
 r=await request('/api/bridge/state','GET',undefined,owner);assert.equal(r.members.length,1);const id=r.members[0].worker_id;
 r=await request('/api/members/'+id+'/access','POST',{enabled:true},owner);const code=r.code;
 const member=await request('/api/member/login','POST',{business_mobile:'9000000001',mobile:'9000000002',code});assert.equal(member.ok,true);
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 r=await request('/api/attendance','POST',{session:'morning',day:today},member.session_token);assert.equal(r.ok,true);
 r=await request('/api/bridge/pending','GET',undefined,owner);assert.equal(r.items.length,1);assert.equal(r.items[0].id,'123456');assert.equal(r.items[0].policy,profile.policy);
 const event=r.items[0].key;r=await request('/api/bridge/ack','POST',{keys:[event]},owner);assert.equal(r.ok,true);
 r=await request('/api/bridge/pending','GET',undefined,owner);assert.equal(r.items.length,0);
 r=await request('/api/bridge/reports','POST',{reports:[{id:'123456',bills:[{month:today.slice(0,7),charges:6000,paid:0,balance:6000,opening:0,credit:0,sessions:1}],history:[{date:today,session:'morning',name:'Morning',price:6000}]}]},owner);assert.equal(r.ok,true);
 r=await request('/api/member/report','GET',undefined,member.session_token);assert.equal(r.report.bills[0].charges,6000);
 r=await request('/api/bridge/state','GET',undefined,owner,'https://evil.example');assert.equal(r.status,200); // Read requests still require a valid bearer token.
 r=await request('/api/bridge/profiles','POST',{profiles:[profile]},owner,'https://evil.example');assert.equal(r.status,403);
});

test('owner removal appears in member status and allows a later re-mark without repeated report deleting it',async()=>{
 const {env,send,db}=setup();await send('/api/admin/license','POST',{mobile:'9000000001',name:'Business',password:'secure password 123',expires_at:'2099-12-31'},true);
 const root='https://local.test';async function request(path,method='GET',data,token){const res=await worker.fetch(new Request(root+path,{method,headers:{origin:root,...(token?{authorization:'Bearer '+token}:{})},body:data?JSON.stringify(data):undefined}),env,{waitUntil(){}});return {status:res.status,...await res.json()}}
 const owner=(await request('/api/login','POST',{mobile:'9000000001',password:'secure password 123'})).session_token;
 const profile={id:'m1',name:'A',phone:'9000000002',sessions:[{id:'morning',name:'Morning',price:6000}],policy:'f'.repeat(64)};
 await request('/api/bridge/profiles','POST',{profiles:[profile]},owner);
 const id=(await request('/api/bridge/state','GET',null,owner)).members[0].worker_id;
 const code=(await request('/api/members/'+id+'/access','POST',{enabled:true},owner)).code;
 const member=(await request('/api/member/login','POST',{business_mobile:'9000000001',mobile:'9000000002',code})).session_token;
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 assert.equal((await request('/api/attendance','POST',{session:'morning',day},member)).ok,true);
 const report={id:'m1',bills:[],history:[],removedToday:['morning'],removedGenerations:{morning:0}};
 assert.equal((await request('/api/bridge/reports','POST',{reports:[report]},owner)).ok,true);
 assert.equal((await request('/api/attendance','POST',{session:'morning',day},member)).status,409);
 db.prepare('UPDATE removed_marks SET removed_at=removed_at-301').run();
 assert.equal((await request('/api/attendance','POST',{session:'morning',day},member)).ok,true);
 assert.equal((await request('/api/bridge/reports','POST',{reports:[report]},owner)).ok,true);
 assert.equal(db.prepare('SELECT generation FROM attendance').get().generation,1);
});

test('one hundred concurrent member marks remain distinct and visible in owner pending queue',async()=>{
 const {db,env,send}=setup();
 await send('/api/admin/license','POST',{mobile:'9000000001',name:'Busy Studio',password:'secure password 123',expires_at:'2099-12-31'},true);
 const business=db.prepare('SELECT id FROM businesses WHERE mobile=?').get('9000000001').id;
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const policy='a'.repeat(64),requests=[];
 for(let i=0;i<100;i++){
  const id=crypto.randomUUID(),legacy='member'+i,mobile=String(9100000000+i),token=randomBytes(32).toString('hex'),hash=createHash('sha256').update(token).digest('hex');
  const profile={id:legacy,name:'Test '+i,phone:mobile,policy,sessions:[{id:'morning',name:'Morning',price:5000}]};
  db.prepare('INSERT INTO members(id,business_id,legacy_id,name,mobile,profile_json,fee_morning,enabled) VALUES(?,?,?,?,?,?,?,1)').run(id,business,legacy,profile.name,mobile,JSON.stringify(profile),5000);
  db.prepare("INSERT INTO sessions(token_hash,business_id,member_id,role,expires_at) VALUES(?,?,?,'member',?)").run(hash,business,id,Math.floor(Date.now()/1000)+3600);
  requests.push(worker.fetch(new Request('https://local.test/api/attendance',{method:'POST',headers:{origin:'https://local.test',authorization:'Bearer '+token},body:JSON.stringify({session:'morning',day})}),env,{waitUntil(){}}));
 }
 const responses=await Promise.all(requests);assert.ok(responses.every(r=>r.status===200));
 assert.equal(db.prepare('SELECT count(*) AS n FROM attendance').get().n,100);
 await send('/api/login','POST',{mobile:'9000000001',password:'secure password 123'});
 const pending=await send('/api/bridge/pending');assert.equal(pending.items.length,100);
});

test('bridging an existing standalone member links their record but requires an explicit new access grant',async()=>{
 const {send,db}=setup();
 await send('/api/admin/license','POST',{mobile:'9000000001',name:'Business',password:'secure password 123',expires_at:'2099-12-31'},true);
 await send('/api/login','POST',{mobile:'9000000001',password:'secure password 123'});
 const standalone=await send('/api/members','POST',{name:'Old Test',mobile:'9000000002',fee_morning:5000,fee_lunch:0,fee_night:0,credit:0});
 const oldCode=await send('/api/members/'+standalone.id+'/access','POST',{enabled:true});assert.ok(oldCode.code);
 const profile={id:'123456',name:'Dashboard Test',phone:'9000000002',policy:'f'.repeat(64),sessions:[{id:'morning',name:'Morning',price:6000}]};
 const result=await send('/api/bridge/profiles','POST',{profiles:[profile]});assert.equal(result.ok,true);
 const row=db.prepare('SELECT id,legacy_id,enabled,code_hash,fee_morning FROM members').get();
 assert.equal(row.id,standalone.id);assert.equal(row.legacy_id,'123456');assert.equal(row.enabled,0);assert.equal(row.code_hash,null);assert.equal(row.fee_morning,6000);
});

test('a renamed custom attendance session uses the published fee and can be confirmed in Drive',async()=>{
 const {send,db}=setup();await send('/api/admin/license','POST',{mobile:'9000000001',name:'Business',password:'secure password 123',expires_at:'2099-12-31'},true);
 await send('/api/login','POST',{mobile:'9000000001',password:'secure password 123'});
 const profile={id:'client-member',name:'A',phone:'9000000002',policy:'a'.repeat(64),sessions:[{id:'abc123',name:'Evening class',price:7500}]};
 assert.equal((await send('/api/bridge/profiles','POST',{profiles:[profile]})).ok,true);
 const state=await send('/api/bridge/state'),id=state.members[0].worker_id;
 const code=(await send('/api/members/'+id+'/access','POST',{enabled:true})).code;
 await send('/api/member/login','POST',{business_mobile:'9000000001',mobile:'9000000002',code});
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 assert.equal((await send('/api/attendance','POST',{session:'abc123',day:today})).ok,true);
 assert.equal(db.prepare('SELECT amount FROM attendance WHERE member_id=?').get(id).amount,7500);
 await send('/api/login','POST',{mobile:'9000000001',password:'secure password 123'});
 const pending=await send('/api/bridge/pending');assert.equal(pending.items[0].session,'abc123');assert.equal(pending.items[0].name,'Evening class');
});

test('member cannot backdate or mark tomorrow, and cannot call owner bridge endpoints',async()=>{
 const {send}=setup();await send('/api/admin/license','POST',{mobile:'9000000001',name:'Business',password:'secure password 123',expires_at:'2099-12-31'},true);
 await send('/api/login','POST',{mobile:'9000000001',password:'secure password 123'});
 const profile={id:'m1',name:'A',phone:'9000000002',policy:'a'.repeat(64),sessions:[{id:'morning',name:'Morning',price:5000}]};
 await send('/api/bridge/profiles','POST',{profiles:[profile]});const id=(await send('/api/bridge/state')).members[0].worker_id;
 const code=(await send('/api/members/'+id+'/access','POST',{enabled:true})).code;
 await send('/api/member/login','POST',{business_mobile:'9000000001',mobile:'9000000002',code});
 assert.equal((await send('/api/attendance','POST',{session:'morning',day:'2020-01-01'})).status,400);
 assert.equal((await send('/api/attendance','POST',{session:'morning',day:'2099-01-01'})).status,400);
 assert.equal((await send('/api/bridge/state')).status,401);
 assert.equal((await send('/api/bridge/reports','POST',{reports:[]})).status,401);
});

test('custom-session migration preserves existing attendance and uniqueness',()=>{
 const db=new DatabaseSync(':memory:');for(const n of ['0001_init','0002_backup_lock','0003_fee_at_mark','0004_dashboard_bridge'])db.exec(readFileSync(new URL('../migrations/'+n+'.sql',import.meta.url),'utf8'));
 db.prepare("INSERT INTO businesses(id,mobile,name,owner_hash,expires_at) VALUES('b','9000000001','B','hash','2099-12-31')").run();
 db.prepare("INSERT INTO members(id,business_id,name,mobile) VALUES('m','b','M','9000000002')").run();
 db.prepare("INSERT INTO attendance(id,business_id,member_id,day,session,source,amount,acknowledged,policy,generation) VALUES('a','b','m','2026-12-21','morning','member',6000,0,'p',1)").run();
 db.exec(readFileSync(new URL('../migrations/0005_custom_sessions.sql',import.meta.url),'utf8'));
 const row=db.prepare('SELECT * FROM attendance').get();assert.equal(row.amount,6000);assert.equal(row.generation,1);assert.equal(row.acknowledged,0);
 assert.throws(()=>db.prepare("INSERT INTO attendance(id,business_id,member_id,day,session,source,amount) VALUES('b','b','m','2026-12-21','morning','member',6000)").run(),/UNIQUE/);
 db.prepare("INSERT INTO attendance(id,business_id,member_id,day,session,source,amount) VALUES('c','b','m','2026-12-21','custom-session','member',6000)").run();
});

test('new owner signup is pending, activation keeps their password, and existing paid mobile cannot be claimed',async()=>{
 const {send,db}=setup();
 let r=await send('/api/owner/register','POST',{mobile:'9000000001',name:'New Business',email:'Owner@Example.com',password:'owner password 123',plan:'3 Months'});
 assert.equal(r.status,201);assert.equal(r.account_state,'pending');
 const row=db.prepare('SELECT owner_email,enabled,expires_at,requested_plan FROM businesses').get();
 assert.equal(row.owner_email,'owner@example.com');assert.equal(row.enabled,0);assert.equal(row.requested_plan,'3 Months');
 r=await send('/api/login','POST',{mobile:'9000000001',password:'owner password 123'});assert.equal(r.plan_required,true);
 r=await send('/api/owner/register','POST',{mobile:'9000000001',name:'Hijack',email:'bad@example.com',password:'attacker password',plan:'1 Month'});assert.equal(r.status,409);
 assert.equal(db.prepare('SELECT owner_email FROM businesses').get().owner_email,'owner@example.com');
 r=await send('/api/admin/license','POST',{mobile:'9000000001',name:'New Business',password:'',plan:'3 Months',expires_at:'2099-12-31',enabled:true},true);assert.equal(r.ok,true);
 r=await send('/api/login','POST',{mobile:'9000000001',password:'owner password 123'});assert.equal(r.role,'owner');
});

test('expired owner can choose a renewal plan but cannot create an active session until activation',async()=>{
 const {send,db}=setup();
 await send('/api/admin/license','POST',{mobile:'9000000001',name:'Existing',password:'owner password 123',plan:'1 Month',expires_at:'2020-01-01'},true);
 let r=await send('/api/login','POST',{mobile:'9000000001',password:'owner password 123'});assert.equal(r.plan_required,true);assert.equal(r.status,403);
 r=await send('/api/owner/plan-request','POST',{mobile:'9000000001',password:'wrong password',plan:'1 Year'});assert.equal(r.status,401);
 r=await send('/api/owner/plan-request','POST',{mobile:'9000000001',password:'owner password 123',plan:'1 Year'});assert.equal(r.ok,true);
 assert.equal(db.prepare('SELECT requested_plan FROM businesses').get().requested_plan,'1 Year');
 await send('/api/admin/license','POST',{mobile:'9000000001',name:'Existing',password:'',plan:'1 Year',expires_at:'2099-12-31'},true);
 r=await send('/api/login','POST',{mobile:'9000000001',password:'owner password 123'});assert.equal(r.role,'owner');
});

test('validated use extends session expiry and cookie while an inactive session cannot return',async()=>{
 const {send,db,env}=setup();
 await send('/api/admin/license','POST',{mobile:'9000000001',name:'Existing',password:'owner password 123',expires_at:'2099-12-31'},true);
 const login=await send('/api/login','POST',{mobile:'9000000001',password:'owner password 123'});
 const token=login.session_token;
 db.prepare('UPDATE sessions SET expires_at=?').run(Math.floor(Date.now()/1000)+3600);
 const r=await worker.fetch(new Request('https://local.test/api/me',{headers:{authorization:'Bearer '+token}}),env,{waitUntil(){}});
 assert.equal((await r.json()).role,'owner');assert.match(r.headers.get('set-cookie'),/Max-Age=2592000/);
 assert.ok(db.prepare('SELECT expires_at FROM sessions').get().expires_at>Math.floor(Date.now()/1000)+29*86400);
 db.prepare('UPDATE sessions SET expires_at=?').run(Math.floor(Date.now()/1000)-1);
 assert.equal((await send('/api/me')).status,401);
});
