import {random,sha,passwordHash,passwordMatches,codeHash,encrypt,decrypt} from './crypto.js';
const SESSIONS=['morning','lunch','night'];
const PLANS=['1 Month','3 Months','1 Year'];
const SESSION_SECONDS=30*86400;
const validated=new WeakMap();
const validSession=x=>typeof x==='string'&&/^[a-z0-9_-]{1,40}$/i.test(x);
const json=(data,status=200,headers={})=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...headers}});
const fail=(message,status=400)=>json({ok:false,error:message},status);
const now=()=>Math.floor(Date.now()/1000);
const indiaDate=()=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return `${parts.year}-${parts.month}-${parts.day}`};
const fields=(x)=>({id:x.id,name:x.name,mobile:x.mobile,enabled:!!x.enabled,fee_morning:x.fee_morning,fee_lunch:x.fee_lunch,fee_night:x.fee_night,credit:x.credit,created_at:x.created_at});
const phone=x=>/^\d{10}$/.test(String(x||''))?String(x):null;
const amount=x=>Number.isSafeInteger(Number(x))&&Number(x)>=0&&Number(x)<=100000000?Number(x):null;
const uuid=()=>crypto.randomUUID();
function cookie(req){return /(?:^|;\s*)sid=([a-f0-9]{64})(?:;|$)/.exec(req.headers.get('cookie')||'')?.[1]||''}
function sessionCookie(token,secure=true){return `sid=${token}; HttpOnly; SameSite=Lax; Path=/api; Max-Age=2592000${secure?'; Secure':''}`}
async function auth(req,env){
 const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('authorization')||'')?.[1]||cookie(req);if(!token)return null;
 const tokenHash=await sha(token);
 const s=await env.DB.prepare('SELECT s.role,s.member_id,s.expires_at AS session_expires_at,b.* FROM sessions s JOIN businesses b ON b.id=s.business_id WHERE s.token_hash=? AND s.expires_at>? AND b.enabled=1 AND b.expires_at>=?').bind(tokenHash,now(),indiaDate()).first();
 if(!s)return null;
 if(s.role==='member'){
  const m=await env.DB.prepare('SELECT enabled FROM members WHERE id=? AND business_id=?').bind(s.member_id,s.id).first();
  if(!m?.enabled||!s.portal_enabled)return null;
 }
 // Extend only after a valid request, and at most once per hour per session.
 if(s.session_expires_at<now()+SESSION_SECONDS-3600)await env.DB.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=? AND expires_at>?').bind(now()+SESSION_SECONDS,tokenHash,now()).run();
 validated.set(req,token);
 return s;
}
async function issue(env,business,role,member=null){
 const token=random(32);
 await env.DB.prepare('INSERT INTO sessions(token_hash,business_id,member_id,role,expires_at) VALUES(?,?,?,?,?)').bind(await sha(token),business,member,role,now()+SESSION_SECONDS).run();
 return {token,headers:{'set-cookie':sessionCookie(token)}};
}
async function limited(env,key){
 const bucket=await sha(key);const time=now(),until=time+600;
 await env.DB.prepare('INSERT INTO login_attempts(bucket,count,window_until) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN window_until<? THEN 1 ELSE count+1 END,window_until=CASE WHEN window_until<? THEN ? ELSE window_until END').bind(bucket,until,time,time,until).run();
 return (await env.DB.prepare('SELECT count FROM login_attempts WHERE bucket=?').bind(bucket).first()).count>12;
}
async function body(req){
 if(Number(req.headers.get('content-length')||0)>200000)throw Error('Request too large');
 const text=await req.text();if(text.length>200000)throw Error('Request too large');
 return JSON.parse(text||'{}');
}
function requireOwner(s){if(!s||s.role!=='owner')throw Object.assign(Error('Owner login required'),{status:401})}
function requireMember(s){if(!s||s.role!=='member')throw Object.assign(Error('Member login required'),{status:401})}
function changed(ctx,env,id){ctx.waitUntil(backupBusiness(env,id).catch(e=>console.error('Backup pending:',String(e))))}
async function touch(env,id){await env.DB.prepare('UPDATE businesses SET revision=revision+1 WHERE id=?').bind(id).run()}
async function snapshot(env,id){
 const b=await env.DB.prepare('SELECT id,mobile,name,revision,drive_file_id,drive_refresh_token FROM businesses WHERE id=?').bind(id).first();
 const members=(await env.DB.prepare('SELECT id,name,mobile,enabled,fee_morning,fee_lunch,fee_night,credit,created_at,code_hash,legacy_id,profile_json,report_json FROM members WHERE business_id=? ORDER BY created_at').bind(id).all()).results;
 const attendance=(await env.DB.prepare('SELECT id,member_id,day,session,source,amount,created_at,acknowledged,policy,generation FROM attendance WHERE business_id=? ORDER BY day').bind(id).all()).results;
 const payments=(await env.DB.prepare('SELECT id,member_id,amount,month,created_at FROM payments WHERE business_id=? ORDER BY month').bind(id).all()).results;
 const removed_marks=(await env.DB.prepare('SELECT member_id,day,session,removed_at,generation FROM removed_marks WHERE member_id IN (SELECT id FROM members WHERE business_id=?)').bind(id).all()).results;
 return {app:'management-live',v:1,business_id:id,business_mobile:b.mobile,business_name:b.name,revision:b.revision,saved_at:new Date().toISOString(),members,attendance,payments,removed_marks};
}
async function accessToken(env,b){
 const refresh=await decrypt(b.drive_refresh_token,env.TOKEN_ENCRYPTION_KEY);
 const params=new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,refresh_token:refresh,grant_type:'refresh_token'});
 const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:params});
 const j=await r.json();if(!r.ok||!j.access_token)throw Error('Google Drive requires reconnecting');return j.access_token;
}
async function driveRequest(token,url,options={}){
 const r=await fetch(url,{...options,headers:{authorization:'Bearer '+token,...options.headers}});
 if(!r.ok)throw Error('Google Drive request failed ('+r.status+')');return r;
}
async function backupBusiness(env,id){
 const b=await env.DB.prepare('SELECT * FROM businesses WHERE id=?').bind(id).first();
 if(!b?.drive_refresh_token||b.backed_up_revision>=b.revision)return;
 const locked=await env.DB.prepare('UPDATE businesses SET backup_lock_until=? WHERE id=? AND backup_lock_until<? RETURNING id').bind(now()+90,id,now()).first();
 if(!locked)return;
 try{
  const data=await snapshot(env,id),token=await accessToken(env,b);
  const contents=JSON.stringify(data);let file=b.drive_file_id;
  if(!file){
   const meta={name:'Management-'+b.mobile+'.json',mimeType:'application/json',appProperties:{management_business_id:id}};
   const boundary='mgmt'+random(8);const payload=`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${contents}\r\n--${boundary}--`;
   const r=await driveRequest(token,'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',{method:'POST',headers:{'content-type':'multipart/related; boundary='+boundary},body:payload});file=(await r.json()).id;
   await env.DB.prepare('UPDATE businesses SET drive_file_id=? WHERE id=?').bind(file,id).run();
  }else{
   await driveRequest(token,'https://www.googleapis.com/upload/drive/v3/files/'+encodeURIComponent(file)+'?uploadType=media',{method:'PATCH',headers:{'content-type':'application/json'},body:contents});
  }
  await env.DB.prepare('UPDATE businesses SET backed_up_revision=MAX(backed_up_revision,?),backup_lock_until=0 WHERE id=?').bind(data.revision,id).run();
 }finally{await env.DB.prepare('UPDATE businesses SET backup_lock_until=0 WHERE id=?').bind(id).run()}
}
async function oauthStart(req,env,s){requireOwner(s);
 if(!env.GOOGLE_CLIENT_ID||!env.GOOGLE_CLIENT_SECRET||!env.TOKEN_ENCRYPTION_KEY)throw Error('Google Drive credentials are not configured');
 const state=random(32);await env.DB.prepare('INSERT INTO oauth_states(state_hash,business_id,expires_at) VALUES(?,?,?)').bind(await sha(state),s.id,now()+600).run();
 const u=new URL('https://accounts.google.com/o/oauth2/v2/auth');
 u.search=new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,redirect_uri:new URL('/api/google/callback',req.url).href,response_type:'code',scope:'https://www.googleapis.com/auth/drive.file',access_type:'offline',prompt:'consent',state}).toString();
 return json({ok:true,url:u.href});
}
async function oauthCallback(req,env){
 const u=new URL(req.url),state=u.searchParams.get('state')||'',code=u.searchParams.get('code');
 const stateHash=await sha(state);const row=await env.DB.prepare('DELETE FROM oauth_states WHERE state_hash=? AND expires_at>? RETURNING business_id').bind(stateHash,now()).first();
 if(!row||!code)return Response.redirect(new URL('/?drive=failed',req.url),302);
 // The one-use, 256-bit state is issued only after owner authentication.
 // The callback is a Google top-level redirect, where browsers may omit cookies.
 const businessId=row.business_id;
 const tokenResponse=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code,client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,redirect_uri:new URL('/api/google/callback',req.url).href,grant_type:'authorization_code'})});
 const token=await tokenResponse.json();if(!tokenResponse.ok||!token.refresh_token)throw Error('Google did not grant lasting access. Try Connect again.');
 const about=await (await driveRequest(token.access_token,'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')).json();
 const encrypted=await encrypt(token.refresh_token,env.TOKEN_ENCRYPTION_KEY);
 await env.DB.prepare('UPDATE businesses SET drive_refresh_token=?,drive_file_id=NULL,drive_email=?,backed_up_revision=-1 WHERE id=?').bind(encrypted,about.user?.emailAddress||'',businessId).run();
 try{await backupBusiness(env,businessId)}catch(e){console.error('Initial Drive backup pending',String(e))}
 return Response.redirect(new URL('/?drive=connected',req.url),302);
}
async function api(req,env,ctx){
 const u=new URL(req.url),path=u.pathname,method=req.method;
 if(path==='/api/health')return json({ok:true,service:'management-live'});
 if(path==='/api/google/callback'&&method==='GET')return oauthCallback(req,env);
 if(path==='/api/plans'&&method==='GET')return json({ok:true,plans:PLANS});
 if(path==='/api/owner/register'&&method==='POST'){
  const x=await body(req),mobile=phone(x.mobile),email=String(x.email||'').trim().toLowerCase(),name=String(x.name||'').trim(),password=String(x.password||''),plan=String(x.plan||'');
  if(!mobile||!name||name.length>80||email.length>254||!/^\S+@\S+\.\S+$/.test(email)||password.length<10||password.length>256||!PLANS.includes(plan))return fail('Enter a business name, email, mobile, password of at least 10 characters, and plan.');
  if(await limited(env,'register:'+mobile+':'+(req.headers.get('cf-connecting-ip')||'local')))return fail('Try again later',429);
  // Never let a public signup claim or reset an existing paid owner account.
  const exists=await env.DB.prepare('SELECT id FROM businesses WHERE mobile=?').bind(mobile).first();
  if(exists)return fail('An account already uses this mobile. Sign in or contact support.',409);
  try{await env.DB.prepare('INSERT INTO businesses(id,mobile,name,owner_email,owner_hash,plan,requested_plan,expires_at,enabled,portal_enabled) VALUES(?,?,?,?,?,?,?,?,0,0)').bind(uuid(),mobile,name,email,await passwordHash(password),plan,plan,'1970-01-01').run()}
  catch(e){if(/UNIQUE/.test(String(e)))return fail('An account already uses this mobile. Sign in or contact support.',409);throw e}
  return json({ok:true,account_state:'pending',message:'Account created. Your selected plan will unlock after payment is confirmed.'},201);
 }
 if(path==='/api/owner/plan-request'&&method==='POST'){
  const x=await body(req),mobile=phone(x.mobile),password=String(x.password||''),plan=String(x.plan||'');
  if(!mobile||!password||!PLANS.includes(plan)||await limited(env,'renew:'+mobile+':'+(req.headers.get('cf-connecting-ip')||'local')))return fail('Could not request plan',401);
  const b=await env.DB.prepare('SELECT id,owner_hash,enabled,expires_at FROM businesses WHERE mobile=?').bind(mobile).first();
  if(!b||!(await passwordMatches(password,b.owner_hash)))return fail('Could not request plan',401);
  if(b.enabled&&b.expires_at>=indiaDate())return fail('Your plan is already active. Sign in instead.',409);
  await env.DB.prepare('UPDATE businesses SET requested_plan=? WHERE id=?').bind(plan,b.id).run();
  return json({ok:true,account_state:'pending',message:'Plan request saved. Access resumes after payment is confirmed.'});
 }
 if(path==='/api/admin/license'&&method==='POST'){
  const provided=(req.headers.get('authorization')||'').replace(/^Bearer /,'');
  if(!env.ADMIN_SECRET||!provided||await sha(provided)!==await sha(env.ADMIN_SECRET))return fail('Access denied',403);
  const x=await body(req),mobile=phone(x.mobile),name=String(x.name||'').trim().slice(0,80),password=String(x.password||'');
  if(!mobile||!name||!/^\d{4}-\d{2}-\d{2}$/.test(String(x.expires_at||'')))return fail('Valid mobile, business name and expiry date required');
  const exists=await env.DB.prepare('SELECT id FROM businesses WHERE mobile=?').bind(mobile).first();
  if(!exists&&password.length<10)return fail('New owner password must be at least 10 characters');
  const hash=password?await passwordHash(password):null;
  if(exists){
   await env.DB.prepare('UPDATE businesses SET name=?,expires_at=?,enabled=?,plan=?,requested_plan=NULL,owner_hash=COALESCE(?,owner_hash),revision=revision+1 WHERE id=?').bind(name,x.expires_at,x.enabled===false?0:1,String(x.plan||'Monthly').slice(0,40),hash,exists.id).run();
   if(hash||x.enabled===false)await env.DB.prepare('DELETE FROM sessions WHERE business_id=?').bind(exists.id).run();
  }else await env.DB.prepare('INSERT INTO businesses(id,mobile,name,owner_hash,expires_at,enabled,plan) VALUES(?,?,?,?,?,?,?)').bind(uuid(),mobile,name,hash,x.expires_at,x.enabled===false?0:1,String(x.plan||'Monthly').slice(0,40)).run();
  return json({ok:true,message:exists?'License updated':'Client created'});
 }
 if(path==='/api/login'&&method==='POST'){
  const x=await body(req),mobile=phone(x.mobile),password=String(x.password||'');
  if(!mobile||!password||await limited(env,'owner:'+mobile+':'+(req.headers.get('cf-connecting-ip')||'local')))return fail('Login failed. Check your details or try later.',401);
  const b=await env.DB.prepare('SELECT * FROM businesses WHERE mobile=?').bind(mobile).first();
  if(!b||!(await passwordMatches(password,b.owner_hash)))return fail('Login failed. Check your details or try later.',401);
  if(!b.enabled||b.expires_at<indiaDate())return json({ok:false,plan_required:true,account_state:b.enabled?'expired':'pending',requested_plan:b.requested_plan||b.plan,plans:PLANS,error:'Choose a plan. Access resumes after payment is confirmed.'},403);
  const login=await issue(env,b.id,'owner');return json({ok:true,role:'owner',session_token:login.token},200,login.headers);
 }
 if(path==='/api/member/login'&&method==='POST'){
  const x=await body(req),business=phone(x.business_mobile),mobile=phone(x.mobile),code=String(x.code||'');
  if(!business||!mobile||code.length<8||await limited(env,'member:'+business+':'+mobile+':'+(req.headers.get('cf-connecting-ip')||'local')))return fail('Login failed. Check your details or try later.',401);
  const b=await env.DB.prepare('SELECT * FROM businesses WHERE mobile=?').bind(business).first();
  if(!b||!b.enabled||!b.portal_enabled||b.expires_at<indiaDate())return fail('Portal unavailable',403);
  const m=await env.DB.prepare('SELECT * FROM members WHERE business_id=? AND mobile=?').bind(b.id,mobile).first();
  if(!m?.enabled||!m.code_hash||await codeHash(code,env.CODE_SECRET)!==m.code_hash)return fail('Login failed. Check your details or try later.',401);
  const login=await issue(env,b.id,'member',m.id);return json({ok:true,role:'member',session_token:login.token},200,login.headers);
 }
 if(path==='/api/logout'&&method==='POST'){
  const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('authorization')||'')?.[1]||cookie(req);if(token)await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha(token)).run();
  return json({ok:true},200,{'set-cookie':'sid=; HttpOnly; Secure; SameSite=Lax; Path=/api; Max-Age=0'});
 }
 const s=await auth(req,env);
 if(path==='/api/me'&&method==='GET'){
  if(!s)return fail('Login required',401);
  if(s.role==='member')return json({ok:true,role:'member',business:{name:s.name,mobile:s.mobile},member:fields(await env.DB.prepare('SELECT * FROM members WHERE id=? AND business_id=?').bind(s.member_id,s.id).first())});
  return json({ok:true,role:'owner',business:{name:s.name,mobile:s.mobile,email:s.owner_email||'',plan:s.plan,expires_at:s.expires_at,portal_enabled:!!s.portal_enabled,drive_email:s.drive_email||'',revision:s.revision,backed_up_revision:s.backed_up_revision}});
 }
 if(path==='/api/bridge/state'&&method==='GET'){
  requireOwner(s);
  const rows=(await env.DB.prepare('SELECT id,legacy_id,name,mobile,enabled,profile_json FROM members WHERE business_id=? AND legacy_id IS NOT NULL ORDER BY name').bind(s.id).all()).results;
  return json({ok:true,enabled:!!s.portal_enabled,members:rows.map(m=>({id:m.legacy_id,worker_id:m.id,name:m.name,phone:m.mobile,active:!!m.enabled,profile:!!m.profile_json}))});
 }
 if(path==='/api/bridge/profiles'&&method==='POST'){
  requireOwner(s);const x=await body(req);
  if(!Array.isArray(x.profiles)||x.profiles.length>20)return fail('Send up to 20 member profiles at a time');
  const seen=new Set(),queries=[];
  for(const p of x.profiles){
   const id=String(p.id||''),mobile=phone(p.phone),name=String(p.name||'').trim(),sessions=p.sessions;
   if(!/^[a-zA-Z0-9_-]{1,80}$/.test(id)||seen.has(id)||!mobile||!name||name.length>80||!Array.isArray(sessions)||sessions.length>12||new Set(sessions.map(z=>z.id)).size!==sessions.length||sessions.some(z=>!validSession(z.id)||!String(z.name||'').trim()||amount(z.price)===null)||!/^([a-f0-9]{64})$/.test(p.policy||''))return fail('Invalid profile');
   seen.add(id);
   const existing=await env.DB.prepare('SELECT id,legacy_id FROM members WHERE business_id=? AND (legacy_id=? OR mobile=?)').bind(s.id,id,mobile).all();
   const match=existing.results.find(m=>m.legacy_id===id)||existing.results.find(m=>m.legacy_id===null);
   if(existing.results.some(m=>m.id!==match?.id)||match?.legacy_id&&match.legacy_id!==id)return fail('Two dashboard members use the same mobile number. Resolve the duplicate before syncing.',409);
   const rates=SESSIONS.map(k=>sessions.find(z=>z.id===k)?.price||0);
   if(match)queries.push(env.DB.prepare('UPDATE members SET enabled=CASE WHEN legacy_id IS NULL THEN 0 ELSE enabled END,code_hash=CASE WHEN legacy_id IS NULL THEN NULL ELSE code_hash END,legacy_id=?,name=?,mobile=?,profile_json=?,fee_morning=?,fee_lunch=?,fee_night=? WHERE id=? AND business_id=?').bind(id,name,mobile,JSON.stringify(p),...rates,match.id,s.id));
   else queries.push(env.DB.prepare('INSERT INTO members(id,business_id,legacy_id,name,mobile,profile_json,fee_morning,fee_lunch,fee_night) VALUES(?,?,?,?,?,?,?,?,?)').bind(uuid(),s.id,id,name,mobile,JSON.stringify(p),...rates));
  }
  try{if(queries.length)await env.DB.batch(queries)}catch(e){if(/UNIQUE/.test(String(e)))return fail('Two members use the same mobile number. Fix the dashboard records first.',409);throw e}
  return json({ok:true,count:queries.length});
 }
 if(path==='/api/bridge/pending'&&method==='GET'){
  requireOwner(s);
  const rows=(await env.DB.prepare("SELECT a.id AS key,m.legacy_id AS id,a.day AS date,a.session,a.policy,a.generation,a.amount,m.profile_json FROM attendance a JOIN members m ON m.id=a.member_id WHERE a.business_id=? AND a.source='member' AND a.acknowledged=0 ORDER BY a.created_at LIMIT 100").bind(s.id).all()).results;
  return json({ok:true,items:rows.map(r=>({key:r.key,id:r.id,date:r.date,session:r.session,name:(JSON.parse(r.profile_json||'{}').sessions||[]).find(z=>z.id===r.session)?.name||r.session,policy:r.policy,generation:r.generation,reopened:r.generation>0}))});
 }
 if(path==='/api/bridge/ack'&&method==='POST'){
  requireOwner(s);const x=await body(req);
  if(!Array.isArray(x.keys)||x.keys.length>100||x.keys.some(k=>!/^[-a-f0-9]{36}$/.test(k)))return fail('Invalid event keys');
  const queries=x.keys.map(k=>env.DB.prepare("UPDATE attendance SET acknowledged=1 WHERE id=? AND business_id=? AND source='member'").bind(k,s.id));
  if(queries.length)await env.DB.batch(queries);return json({ok:true});
 }
 if(path==='/api/bridge/reports'&&method==='POST'){
  requireOwner(s);const x=await body(req);
  if(!Array.isArray(x.reports)||x.reports.length>25)return fail('Invalid reports');
  const queries=[];
  for(const r of x.reports){if(!r||!r.id||!Array.isArray(r.bills)||!Array.isArray(r.history)||JSON.stringify(r).length>60000)return fail('Invalid report');
   queries.push(env.DB.prepare('UPDATE members SET report_json=? WHERE business_id=? AND legacy_id=?').bind(JSON.stringify(r),s.id,String(r.id)));
  }
  // A removed mark is reflected immediately in the member portal. Repeated publication must not delete a later re-mark.
  for(const r of x.reports)for(const session of (r.removedToday||[])){
   if(!validSession(session))continue;
   const m=await env.DB.prepare('SELECT id FROM members WHERE business_id=? AND legacy_id=?').bind(s.id,String(r.id)).first();if(!m)continue;
   const day=indiaDate(),gen=Number(r.removedGenerations?.[session]||0);
   queries.push(env.DB.prepare('DELETE FROM attendance WHERE member_id=? AND day=? AND session=? AND NOT EXISTS (SELECT 1 FROM removed_marks WHERE member_id=? AND day=? AND session=? AND generation>=?)').bind(m.id,day,session,m.id,day,session,gen));
   queries.push(env.DB.prepare('INSERT INTO removed_marks(member_id,day,session,removed_at,generation) VALUES(?,?,?,?,?) ON CONFLICT(member_id,day,session) DO UPDATE SET removed_at=CASE WHEN excluded.generation>generation THEN excluded.removed_at ELSE removed_at END,generation=MAX(generation,excluded.generation)').bind(m.id,day,session,now(),gen));
  }
  if(queries.length)await env.DB.batch(queries);
  return json({ok:true});
 }
 if(path==='/api/member/report'&&method==='GET'){
  requireMember(s);const row=await env.DB.prepare('SELECT report_json,profile_json FROM members WHERE id=? AND business_id=?').bind(s.member_id,s.id).first();
  return json({ok:true,report:row?.report_json?JSON.parse(row.report_json):null,profile:row?.profile_json?JSON.parse(row.profile_json):null});
 }
 if(path==='/api/members'&&method==='GET'){
  requireOwner(s);
  const members=(await env.DB.prepare('SELECT * FROM members WHERE business_id=? ORDER BY created_at DESC').bind(s.id).all()).results;
  return json({ok:true,members:members.map(fields)});
 }
 if(path==='/api/members'&&method==='POST'){
  requireOwner(s);const x=await body(req),mobile=phone(x.mobile),name=String(x.name||'').trim().slice(0,80);
  const fees=['fee_morning','fee_lunch','fee_night','credit'].map(k=>amount(x[k]||0));
  if(!mobile||!name||fees.some(v=>v===null))return fail('Enter a name, 10-digit mobile and valid fees in paise');
  const id=uuid();
  try{await env.DB.prepare('INSERT INTO members(id,business_id,name,mobile,fee_morning,fee_lunch,fee_night,credit) VALUES(?,?,?,?,?,?,?,?)').bind(id,s.id,name,mobile,...fees).run()}
  catch(e){if(/UNIQUE/.test(String(e)))return fail('This member mobile already exists',409);throw e}
  await touch(env,s.id);changed(ctx,env,s.id);return json({ok:true,id});
 }
 const edit=path.match(/^\/api\/members\/([a-f0-9-]+)$/);
 if(edit&&method==='PATCH'){
  requireOwner(s);const x=await body(req),name=String(x.name||'').trim().slice(0,80),mobile=phone(x.mobile),fees=['fee_morning','fee_lunch','fee_night','credit'].map(k=>amount(x[k]));
  if(!name||!mobile||fees.some(v=>v===null))return fail('Enter a valid name, mobile and fees');
  try{
   const row=await env.DB.prepare('UPDATE members SET name=?,mobile=?,fee_morning=?,fee_lunch=?,fee_night=?,credit=? WHERE id=? AND business_id=? RETURNING id').bind(name,mobile,...fees,edit[1],s.id).first();
   if(!row)return fail('Member not found',404);
  }catch(e){if(/UNIQUE/.test(String(e)))return fail('Mobile already used',409);throw e}
  await touch(env,s.id);changed(ctx,env,s.id);return json({ok:true});
 }
 if(edit&&method==='DELETE'){
  requireOwner(s);
  const row=await env.DB.prepare('UPDATE members SET enabled=0,code_hash=NULL WHERE id=? AND business_id=? RETURNING id').bind(edit[1],s.id).first();
  if(!row)return fail('Member not found',404);
  await env.DB.prepare('DELETE FROM sessions WHERE member_id=?').bind(edit[1]).run();
  await touch(env,s.id);changed(ctx,env,s.id);return json({ok:true});
 }
 if(path.match(/^\/api\/members\/[a-f0-9-]+\/access$/)&&method==='POST'){
  requireOwner(s);const id=path.split('/')[3],x=await body(req),enabled=x.enabled===true;
  const code=enabled?random(8).slice(0,12).toUpperCase():null;
  const row=await env.DB.prepare('UPDATE members SET enabled=?,code_hash=? WHERE id=? AND business_id=? RETURNING id,mobile').bind(+enabled,code?await codeHash(code,env.CODE_SECRET):null,id,s.id).first();
  if(!row)return fail('Member not found',404);
  await env.DB.prepare('DELETE FROM sessions WHERE member_id=?').bind(id).run();
  await touch(env,s.id);changed(ctx,env,s.id);
  return json({ok:true,code,mobile:row.mobile,business_mobile:s.mobile});
 }
 if(path==='/api/portal'&&method==='PATCH'){
  requireOwner(s);const x=await body(req);
  await env.DB.prepare('UPDATE businesses SET portal_enabled=?,revision=revision+1 WHERE id=?').bind(+(x.enabled===true),s.id).run();
  if(x.enabled!==true)await env.DB.prepare("DELETE FROM sessions WHERE business_id=? AND role='member'").bind(s.id).run();
  changed(ctx,env,s.id);return json({ok:true});
 }
 if(path==='/api/attendance'&&method==='GET'){
  if(!s)return fail('Login required',401);
  const month=u.searchParams.get('month')||indiaDate().slice(0,7);
  if(!/^\d{4}-\d{2}$/.test(month))return fail('Invalid month');
  const member=s.role==='member'?s.member_id:u.searchParams.get('member');
  let rows, payments;
  if(member){
   const m=await env.DB.prepare('SELECT id FROM members WHERE id=? AND business_id=?').bind(member,s.id).first();if(!m)return fail('Member not found',404);
   rows=(await env.DB.prepare('SELECT id,member_id,day,session,source,amount FROM attendance WHERE business_id=? AND member_id=? AND day LIKE ? ORDER BY day DESC,session').bind(s.id,member,month+'%').all()).results;
   payments=(await env.DB.prepare('SELECT id,amount,month FROM payments WHERE business_id=? AND member_id=? AND month=?').bind(s.id,member,month).all()).results;
  }else{
   requireOwner(s);
   rows=(await env.DB.prepare('SELECT id,member_id,day,session,source,amount FROM attendance WHERE business_id=? AND day LIKE ? ORDER BY day DESC,session').bind(s.id,month+'%').all()).results;
   payments=[];
  }
  let opening_credit=0;
  if(member){
   const m=await env.DB.prepare('SELECT credit FROM members WHERE id=?').bind(member).first();
   const pastCharges=await env.DB.prepare('SELECT COALESCE(SUM(amount),0) AS value FROM attendance WHERE member_id=? AND day<?').bind(member,month+'-01').first();
   const pastPayments=await env.DB.prepare('SELECT COALESCE(SUM(amount),0) AS value FROM payments WHERE member_id=? AND month<?').bind(member,month).first();
   opening_credit=Math.max(0,(m?.credit||0)+(pastPayments?.value||0)-(pastCharges?.value||0));
  }
  return json({ok:true,month,rows,payments,opening_credit,today:indiaDate()});
 }
 if(path==='/api/attendance'&&method==='POST'){
  if(!s)return fail('Login required',401);
  const x=await body(req),day=String(x.day||indiaDate()),session=String(x.session||''),member=s.role==='member'?s.member_id:x.member_id;
  if(!validSession(session)||day!==indiaDate())return fail('Only today’s assigned session can be marked');
  const m=await env.DB.prepare('SELECT id,enabled,fee_morning,fee_lunch,fee_night FROM members WHERE id=? AND business_id=?').bind(member,s.id).first();
  if(!m||s.role==='member'&&!m.enabled)return fail('Attendance access unavailable',403);
  const profile=s.role==='member'?await env.DB.prepare('SELECT profile_json FROM members WHERE id=?').bind(member).first():null;
  const published=profile?.profile_json?JSON.parse(profile.profile_json):null;
  const selected=published?.sessions?.find(p=>p.id===session);
  if(s.role==='member'&&published&&!selected||s.role==='member'&&!published&&!SESSIONS.includes(session)||s.role==='owner'&&!SESSIONS.includes(session))return fail('Session is not available',403);
  let generation=0;
  if(s.role==='member'){
   const tomb=await env.DB.prepare('SELECT removed_at,generation FROM removed_marks WHERE member_id=? AND day=? AND session=?').bind(member,day,session).first();
   if(tomb&&now()<tomb.removed_at+300)return fail('Owner removed this mark. You can mark it again after five minutes.',409);
   generation=tomb?tomb.generation+1:0;
  }
  try{await env.DB.prepare('INSERT INTO attendance(id,business_id,member_id,day,session,source,amount,acknowledged,policy,generation) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(uuid(),s.id,member,day,session,s.role,selected?.price??m['fee_'+session],s.role==='member'&&published?0:1,published?.policy||null,generation).run()}
  catch(e){if(/UNIQUE/.test(String(e)))return fail('Already marked for this session today',409);throw e}
  await touch(env,s.id);changed(ctx,env,s.id);return json({ok:true});
 }
 if(path.match(/^\/api\/attendance\/[a-f0-9-]+$/)&&method==='DELETE'){
  requireOwner(s);const id=path.split('/')[3];
  const row=await env.DB.prepare('DELETE FROM attendance WHERE id=? AND business_id=? RETURNING member_id,day,session').bind(id,s.id).first();
  if(!row)return fail('Mark not found',404);
  await env.DB.prepare('INSERT INTO removed_marks(member_id,day,session,removed_at,generation) VALUES(?,?,?,?,0) ON CONFLICT(member_id,day,session) DO UPDATE SET removed_at=excluded.removed_at,generation=generation+1').bind(row.member_id,row.day,row.session,now()).run();
  await touch(env,s.id);changed(ctx,env,s.id);return json({ok:true});
 }
 if(path==='/api/payments'&&method==='POST'){
  requireOwner(s);const x=await body(req),a=amount(x.amount),month=String(x.month||'');
  if(!a||!/^\d{4}-\d{2}$/.test(month))return fail('Enter payment in paise and valid month');
  const m=await env.DB.prepare('SELECT id FROM members WHERE id=? AND business_id=?').bind(x.member_id,s.id).first();if(!m)return fail('Member not found',404);
  await env.DB.prepare('INSERT INTO payments(id,business_id,member_id,amount,month) VALUES(?,?,?,?,?)').bind(uuid(),s.id,m.id,a,month).run();
  await touch(env,s.id);changed(ctx,env,s.id);return json({ok:true});
 }
 if(path==='/api/backup/export'&&method==='GET'){
  requireOwner(s);const data=await snapshot(env,s.id);
  return new Response(JSON.stringify(data,null,2),{headers:{'content-type':'application/json','content-disposition':'attachment; filename="management-backup.json"','cache-control':'no-store'}});
 }
 if(path==='/api/backup/status'&&method==='GET'){
  requireOwner(s);return json({ok:true,connected:!!s.drive_refresh_token,email:s.drive_email||'',revision:s.revision,backed_up_revision:s.backed_up_revision});
 }
 if(path==='/api/backup/sync'&&method==='POST'){
  requireOwner(s);if(!s.drive_refresh_token)return fail('Connect Google Drive first');
  await backupBusiness(env,s.id);
  const b=await env.DB.prepare('SELECT revision,backed_up_revision FROM businesses WHERE id=?').bind(s.id).first();
  return json({ok:true,...b,pending:b.revision!==b.backed_up_revision});
 }
 if(path==='/api/google/start'&&method==='GET')return oauthStart(req,env,s);
 if(path==='/api/backup/restore'&&method==='POST'){
  requireOwner(s);const x=await body(req);if(x.confirm!=='RESTORE')return fail('Confirmation required');
  if(!s.drive_refresh_token||!s.drive_file_id)return fail('No Drive backup available');
  const token=await accessToken(env,s),r=await driveRequest(token,'https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(s.drive_file_id)+'?alt=media');
  const d=await r.json();
  if(d.app!=='management-live'||d.business_id!==s.id||!Array.isArray(d.members)||!Array.isArray(d.attendance)||!Array.isArray(d.payments))return fail('Backup does not match this business');
  if(d.members.length>20000||d.attendance.length>200000||d.payments.length>200000||!Array.isArray(d.removed_marks||[])||(d.removed_marks||[]).length>200000)return fail('Backup too large');
  const validMembers=new Set(d.members.map(m=>m.id));
  if(d.members.some(m=>!m.id||!phone(m.mobile)||!m.name)||d.attendance.some(a=>!validMembers.has(a.member_id)||!validSession(a.session))||d.payments.some(p=>!validMembers.has(p.member_id))||(d.removed_marks||[]).some(m=>!validMembers.has(m.member_id)||!validSession(m.session)||!/^20\d\d-\d\d-\d\d$/.test(m.day)))return fail('Backup is invalid');
  // D1 batch is atomic. Keep all active member access codes and sessions only if their member survives.
  const current=(await env.DB.prepare('SELECT id,code_hash FROM members WHERE business_id=?').bind(s.id).all()).results;
  const codes=new Map(current.map(m=>[m.id,m.code_hash]));
  const queries=[env.DB.prepare('DELETE FROM removed_marks WHERE member_id IN (SELECT id FROM members WHERE business_id=?)').bind(s.id),env.DB.prepare('DELETE FROM attendance WHERE business_id=?').bind(s.id),env.DB.prepare('DELETE FROM payments WHERE business_id=?').bind(s.id),env.DB.prepare('DELETE FROM members WHERE business_id=?').bind(s.id)];
  for(const m of d.members)queries.push(env.DB.prepare('INSERT INTO members(id,business_id,name,mobile,enabled,fee_morning,fee_lunch,fee_night,credit,created_at,code_hash,legacy_id,profile_json,report_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(m.id,s.id,String(m.name).slice(0,80),m.mobile,+!!m.enabled,amount(m.fee_morning)||0,amount(m.fee_lunch)||0,amount(m.fee_night)||0,amount(m.credit)||0,m.created_at||new Date().toISOString(),codes.get(m.id)||m.code_hash||null,m.legacy_id||null,m.profile_json||null,m.report_json||null));
  for(const a of d.attendance)queries.push(env.DB.prepare('INSERT INTO attendance(id,business_id,member_id,day,session,source,created_at,amount,acknowledged,policy,generation) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(a.id,s.id,a.member_id,a.day,a.session,a.source||'owner',a.created_at||new Date().toISOString(),amount(a.amount)||0,a.acknowledged===0?0:1,a.policy||null,a.generation||0));
  for(const p of d.payments)queries.push(env.DB.prepare('INSERT INTO payments(id,business_id,member_id,amount,month,created_at) VALUES(?,?,?,?,?,?)').bind(p.id,s.id,p.member_id,amount(p.amount)||0,p.month,p.created_at||new Date().toISOString()));
  for(const m of d.removed_marks||[])queries.push(env.DB.prepare('INSERT INTO removed_marks(member_id,day,session,removed_at,generation) VALUES(?,?,?,?,?)').bind(m.member_id,m.day,m.session,Number(m.removed_at)||0,Number(m.generation)||0));
  queries.push(env.DB.prepare('UPDATE businesses SET revision=revision+1,backed_up_revision=revision+1 WHERE id=?').bind(s.id));
  // One atomic D1 batch avoids a partial restore. Larger datasets need an offline import.
  if(queries.length>2000)return fail('Large restore needs assisted import; data unchanged');
  await env.DB.batch(queries);
  await env.DB.prepare("DELETE FROM sessions WHERE business_id=? AND role='member'").bind(s.id).run();
  return json({ok:true,restored_members:d.members.length});
 }
 return fail('Unknown action',404);
}
export default {
 async fetch(req,env,ctx){
  const u=new URL(req.url);
  if(!u.pathname.startsWith('/api/'))return env.ASSETS.fetch(req);
  const origin=req.headers.get('origin');
  const dashboardOrigin='https://dikshantkhillare02-afk.github.io';
  const external=origin===dashboardOrigin;
  const cors=external?{'access-control-allow-origin':dashboardOrigin,'access-control-allow-methods':'GET,POST,PATCH,DELETE,OPTIONS','access-control-allow-headers':'Authorization,Content-Type','vary':'Origin'}:{};
  if(req.method==='OPTIONS')return external?new Response(null,{status:204,headers:cors}):fail('Invalid origin',403);
  if(!env.DB||!env.ADMIN_SECRET||!env.CODE_SECRET)return fail('Server is not configured',503);
  if(!['GET','POST','PATCH','DELETE'].includes(req.method))return fail('Method not allowed',405);
  if(req.method!=='GET'&&u.pathname!=='/api/admin/license'){
   if(origin&&origin!==u.origin&&!external)return fail('Invalid origin',403);
   if(!origin&&u.pathname!=='/api/google/callback')return fail('Origin required',403);
  }
  try{const response=await api(req,env,ctx),headers=new Headers(response.headers);
   if(validated.has(req)&&!external&&u.pathname!=='/api/logout')headers.set('set-cookie',sessionCookie(validated.get(req)));
   if(external)for(const [k,v] of Object.entries(cors))headers.set(k,v);
   return new Response(response.body,{status:response.status,headers})}
  catch(e){console.error('Request failed',u.pathname,String(e));const response=fail(e.status?e.message:'Server error. Please retry.',e.status||500);if(external)for(const [k,v] of Object.entries(cors))response.headers.set(k,v);return response}
 },
 async scheduled(_event,env){
  const rows=(await env.DB.prepare('SELECT id FROM businesses WHERE drive_refresh_token IS NOT NULL AND backed_up_revision<revision LIMIT 20').all()).results;
  for(const row of rows)try{await backupBusiness(env,row.id)}catch(e){console.error('Backup retry',row.id,String(e))}
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at<?').bind(now()).run();
  await env.DB.prepare('DELETE FROM oauth_states WHERE expires_at<?').bind(now()).run();
  await env.DB.prepare('DELETE FROM login_attempts WHERE window_until<?').bind(now()).run();
 }
};
