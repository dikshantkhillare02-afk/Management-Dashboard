/* Management Dashboard portal bridge. The private Google Drive bundle remains the source of bills. */
const OwnerPortal=(()=>{
 const key='management-owner-session';
 const el=id=>document.getElementById(id);
 let token=localStorage.getItem(key)||sessionStorage.getItem(key)||'',state=null,busy=false,issued=new Map(),timer=null,socket=null,reconnect=null,applyingMarks=false,lastRun=0,liveBusy=false,liveAgain=false,liveVersion=0,lastPendingSignature='',lastPendingRetry=0,ownerMobile='',liveSnapshot=null;
 const status=t=>{el('portalStatus').textContent=t};
 async function api(path,method='GET',body,signal){
  const r=await fetch(MANAGEMENT_WORKER_URL+'/api/'+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined,credentials:'omit',cache:'no-store',signal});
  const x=await r.json();if(!r.ok)throw Error(x.error||'Portal connection failed.');return x;
 }
 function schedule(delay=500){clearTimeout(timer);timer=setTimeout(()=>{timer=null;if(busy){schedule(2000);return}sync().catch(e=>status(e.message))},delay)}
 // Poll only the lightweight D1 attendance view, without waiting for any Drive calls.
 async function live(){
  if(!token||!state?.enabled||!LIC.ok||ownerMobile!==LIC.mobile||loadBad||document.hidden)return;
  if(liveBusy){liveAgain=true;return}
  const current=token,version=++liveVersion,mobile=LIC.mobile;liveBusy=true;
  try{
   const q=liveSnapshot?'?revision='+encodeURIComponent(liveSnapshot.revision)+'&date='+encodeURIComponent(liveSnapshot.date):'';
   const response=await api('bridge/live'+q,'GET',undefined,typeof AbortSignal.timeout==='function'?AbortSignal.timeout(8000):undefined);
   if(current!==token||version!==liveVersion||mobile!==LIC.mobile||!state?.enabled||!LIC.ok)return;
   if(!response.unchanged)liveSnapshot=response;
   const result=liveSnapshot;if(!result)return;
   Attendance.portalPreview(result.items,mobile);
   const signature=result.items.filter(x=>!x.acknowledged).map(x=>x.key).sort().join(',');
   if(result.pending&&!busy&&(signature!==lastPendingSignature||Date.now()-lastPendingRetry>=30000)){
    lastPendingSignature=signature;lastPendingRetry=Date.now();syncMarks().catch(e=>status(e.message));
   }
  }catch(e){if(current===token&&version===liveVersion){status('Live attendance unavailable: '+e.message);if(/login required/i.test(e.message))Attendance.portalPreview([],mobile)}}
  finally{liveBusy=false;if(liveAgain){liveAgain=false;queueMicrotask(live)}}
 }
 function profiles(){return members.map(m=>Attendance.portalProfile(m)).filter(p=>p&&p.sessions.length&&/^\d{10}$/.test(p.phone))}
 function ready(){return LIC.ok&&!loadBad&&!cloudBusy&&DriveSync.isConnected()&&Attendance.portalReady()}
 function draw(){
  el('portalLogin').hidden=!!token;el('portalControls').hidden=!token;
  if(!state)return;
  el('portalEnabled').checked=state.enabled;el('portalEnabled').disabled=busy;
  const active=(state.members||[]).filter(m=>m.active),available=profiles().filter(p=>!active.some(m=>m.id===p.id));
  el('portalCounts').textContent=active.length+' / '+(state.portal_limit??50)+' portal places used · '+available.length+' available for access. Owner members and manual attendance have no cap.';
  const match=(m,q)=>(m.name+' '+(m.phone||m.mobile)).toLowerCase().includes(q.trim().toLowerCase());
  const select=el('portalMember'),old=select.value;select.replaceChildren(new Option('Choose member',''));
  for(const p of available.filter(p=>match(p,el('portalSearchAdd').value)))select.add(new Option(p.name+' · '+p.phone,p.id));select.value=old;if(!select.value)select.value='';
  const list=el('portalMembers');
  const openMonths=new Set([...list.querySelectorAll('details[data-month]')].filter(d=>d.open).map(d=>d.dataset.month));
  list.replaceChildren();
  const byMonth=new Map();
  for(const m of active.filter(m=>match(m,el('portalSearchList').value))){
   const joined=members.find(p=>String(p.id)===String(m.id))?.start||'';
   const key=/^\d{4}-\d{2}/.test(joined)?joined.slice(0,7):'unknown';
   if(!byMonth.has(key))byMonth.set(key,[]);byMonth.get(key).push(m);
  }
  for(const [month,group] of [...byMonth].sort(([a],[b])=>b.localeCompare(a))){
   const section=document.createElement('details');section.dataset.month=month;section.open=openMonths.has(month);
   const heading=document.createElement('summary');
   const label=month==='unknown'?'Joining month unavailable':new Date(Number(month.slice(0,4)),Number(month.slice(5,7))-1,1).toLocaleDateString('en-IN',{month:'long',year:'numeric'});
   heading.textContent=label+' · '+group.length+' member'+(group.length===1?'':'s')+' · View members';section.append(heading);
   for(const m of group){
   const row=document.createElement('div');row.className='card';row.style.marginTop='8px';
   const title=document.createElement('b');title.textContent=m.name+' · '+m.phone;row.append(title);
   const actions=document.createElement('div');actions.className='acts';
   const button=(label,fn)=>{const b=document.createElement('button');b.type='button';b.className='btn sm';b.textContent=label;b.disabled=busy;b.onclick=()=>run(fn);actions.append(b)};
   button('View member',async()=>{window.dispatchEvent(new CustomEvent('management:view-member',{detail:{id:m.id}}))});
   button('Regenerate access',async()=>{if(confirm('Replace this member’s access code?'))await grant(m.id)});
   button('Revoke access',async()=>{if(!confirm('Revoke this member’s portal access?'))return;await api('members/'+m.worker_id+'/access','POST',{enabled:false});issued.delete(m.id);state=await api('bridge/state');draw();status('Access revoked.')});
   const secret=issued.get(m.id);
   if(secret){const link=document.createElement('a');link.className='btn sm';link.textContent='Send Portal on WhatsApp';link.target='_blank';link.rel='noopener noreferrer';link.href='https://wa.me/91'+m.phone+'?text='+encodeURIComponent('Attendance Portal: '+new URL('member.html?business='+encodeURIComponent(LIC.mobile),location.href).href+'\nYour mobile: '+m.phone+'\nAccess code: '+secret);actions.append(link)}
   else button('Send Portal on WhatsApp',async()=>{if(confirm('Generate a fresh access code to share? The old code will stop working.'))await grant(m.id)});
   row.append(actions);section.append(row);
   }
   list.append(section);
  }
  if(!list.children.length)list.textContent=active.length?'No matching member.':'No enabled members yet.';
  el('portalAdd').disabled=busy||!ready()||active.length>=(state.portal_limit??50);el('portalSync').disabled=busy;
 }
 async function run(fn){if(busy)return;busy=true;draw();try{await fn()}catch(e){status(e.message);if(/login required/i.test(e.message)){token='';ownerMobile='';liveSnapshot=null;++liveVersion;Attendance.portalPreview([],LIC.mobile);localStorage.removeItem(key);sessionStorage.removeItem(key);disconnect();state=null;draw()}}finally{busy=false;draw()}}
 async function verified(){
  if(!ready())throw Error('Waiting for Google Drive and Attendance to finish syncing.');
  const bundle=await DriveSync.readBundle();
  if(!Attendance.portalSettingsMatch(bundle.attendance?.buckets?.settings?.state))throw Error('Attendance settings changed in Drive. Sync again.');
  const raw=localStorage.getItem(recordKey());
  if(!bundle.dashboard||JSON.stringify({members:bundle.dashboard.members,cfg:bundle.dashboard.cfg,removed:bundle.dashboard.removed})!==raw)throw Error('Dashboard changes are waiting for Drive confirmation.');
  return bundle;
 }
 async function grant(id){
  const p=profiles().find(p=>p.id===id);if(!p)throw Error('Choose a current attendance member.');
  await verified();await api('bridge/profiles','POST',{profiles:[p]});
  state=await api('bridge/state');const m=state.members.find(m=>m.id===id);if(!m)throw Error('Member was not published.');
  const x=await api('members/'+m.worker_id+'/access','POST',{enabled:true});issued.set(id,x.code);
  state=await api('bridge/state');draw();status('Access generated. Tap Send Portal on WhatsApp.');schedule();
 }
 async function sync(){
  if(!token||busy||!state?.enabled||document.hidden||!LIC.ok||ownerMobile!==LIC.mobile)return;lastRun=Date.now();
  await run(async()=>{
   const bundle=await verified();const all=profiles(),ids=new Set(all.map(p=>p.id));
   for(const m of state.members.filter(m=>m.active&&!ids.has(m.id))){
    await api('members/'+m.worker_id+'/access','POST',{enabled:false});issued.delete(m.id);
   }
   state=await api('bridge/state');const ps=all.filter(p=>state.members.some(m=>m.active&&m.id===p.id));
   for(let i=0;i<ps.length;i+=20)await api('bridge/profiles','POST',{profiles:ps.slice(i,i+20)});
   const pending=await api('bridge/pending');let acked=[];
   if(pending.items.length){applyingMarks=true;let result;try{result=await Attendance.portalImport(pending.items)}finally{applyingMarks=false}acked=result.acked;
    el('portalReview').textContent=result.blocked.length?result.blocked.length+' member marks need review.':'';}
   // Read again after importing. Publish bills only from a verified, fully synced Drive bundle.
   const confirmed=await verified();const reports=Attendance.portalReports(confirmed,ps.map(p=>p.id));
   let batch=[],size=0;
   for(const report of reports){const bytes=JSON.stringify(report).length;
    if(batch.length&&(batch.length>=10||size+bytes>120000)){await api('bridge/reports','POST',{reports:batch});batch=[];size=0}
    batch.push(report);size+=bytes;
   }
   if(batch.length)await api('bridge/reports','POST',{reports:batch});
   if(acked.length)await api('bridge/ack','POST',{keys:acked});
   state=await api('bridge/state');status(el('portalReview').textContent||'Portal synced with Google Drive.');
  });
 }
 async function syncMarks(){
  if(!token||!state?.enabled||document.hidden||!LIC.ok||ownerMobile!==LIC.mobile||busy)return;
  await run(async()=>{
   await verified();const pending=await api('bridge/pending');
   if(!pending.items.length)return;
   applyingMarks=true;let result;try{result=await Attendance.portalImport(pending.items)}finally{applyingMarks=false}
   el('portalReview').textContent=result.blocked.length?result.blocked.length+' member marks need review.':'';
   const ids=[...new Set(pending.items.filter(p=>result.acked.includes(p.key)).map(p=>p.id))];
   if(ids.length){const confirmed=await verified(),reports=Attendance.portalReports(confirmed,ids);let batch=[],size=0;for(const r of reports){const bytes=JSON.stringify(r).length;if(batch.length&&(batch.length>=10||size+bytes>120000)){await api('bridge/reports','POST',{reports:batch});batch=[];size=0}batch.push(r);size+=bytes}if(batch.length)await api('bridge/reports','POST',{reports:batch});Attendance.refresh();refreshNow(true)}
   if(result.acked.length)await api('bridge/ack','POST',{keys:result.acked});
   status(result.acked.length+' new member attendance mark'+(result.acked.length===1?'':'s')+' received.');
  });
 }
 function disconnect(){clearTimeout(reconnect);if(socket){const old=socket;socket=null;old.onclose=null;old.close()}}
 function connect(){
  disconnect();if(!token||!state?.enabled||document.hidden||!LIC.ok||ownerMobile!==LIC.mobile||typeof WebSocket==='undefined')return;
  const url=new URL('/api/bridge/events',MANAGEMENT_WORKER_URL);url.protocol=url.protocol==='https:'?'wss:':'ws:';
  try{socket=new WebSocket(url.href,['session.'+token]);socket.onopen=()=>live();socket.onmessage=()=>live();
   socket.onclose=()=>{socket=null;if(token&&state?.enabled)reconnect=setTimeout(connect,5000)};
  }catch(e){status('Live updates unavailable. Use Refresh.');reconnect=setTimeout(connect,5000)}
 }
 function bind(){
  el('portalOwnerMobile').value=LIC.ok?LIC.mobile:'';
  el('portalLogin').onsubmit=e=>{e.preventDefault();run(async()=>{
   const mobile=el('portalOwnerMobile').value.trim();if(mobile!==LIC.mobile)throw Error('Use the activated dashboard owner mobile.');
   const x=await api('login','POST',{mobile,password:el('portalOwnerPassword').value});
   token=x.session_token;ownerMobile=mobile;liveSnapshot=null;(localStorage.getItem(key)?localStorage:sessionStorage).setItem(key,token);el('portalOwnerPassword').value='';
   state=await api('bridge/state');draw();status('Connected. Checking Google Drive…');live();schedule();connect();
  })};
  el('portalLogout').onclick=()=>run(async()=>{await api('logout','POST');token='';localStorage.removeItem(key);sessionStorage.removeItem(key);disconnect();issued.clear();state=null;ownerMobile='';liveSnapshot=null;++liveVersion;Attendance.portalPreview([],LIC.mobile);draw();status('Portal disconnected on this device.')});
  el('portalEnabled').onchange=e=>run(async()=>{const enabled=e.target.checked;
   if(enabled)await verified();await api('portal','PATCH',{enabled});state=await api('bridge/state');draw();status(enabled?'Portal enabled. Choose members to grant access.':'Portal disabled. Records remain saved.');if(enabled){live();schedule();connect()}else{disconnect();++liveVersion;liveSnapshot=null;Attendance.portalPreview([],LIC.mobile)}});
  el('portalAdd').onclick=()=>run(()=>grant(el('portalMember').value));
  el('portalSync').onclick=()=>{live();schedule(0)};
  el('portalSearchAdd').oninput=el('portalSearchList').oninput=draw;
  window.addEventListener('online',()=>{live();schedule();connect()});document.addEventListener('visibilitychange',()=>{if(!document.hidden){live();schedule();connect()}else disconnect()});
  setInterval(live,10000);
  setInterval(()=>{if(token&&state?.enabled&&!document.hidden&&Date.now()-lastRun>=300000)schedule(0)},30000);
  if(token)run(async()=>{const me=await api('me');if(me.role!=='owner'||me.business.mobile!==LIC.mobile)throw Error('Owner login required');ownerMobile=me.business.mobile;liveSnapshot=null;state=await api('bridge/state');draw();status('Connected. Checking Google Drive…');live();schedule();connect()});
  else draw();
 }
 async function removeMark(id,day,session,generation){
  if(!token||!state?.enabled||ownerMobile!==LIC.mobile)throw Error('Connect the owner portal before removing attendance.');
  if(!state.members.some(m=>m.active&&String(m.id)===String(id)))return;
  await api('bridge/remove-mark','POST',{id,day,session,generation});
  liveSnapshot=null;++liveVersion;live();
 }
 return {bind,live,removeMark,refresh:()=>{live();schedule(0);connect()},changed:()=>{if(!applyingMarks&&token&&state?.enabled)schedule(2500)},driveReady:()=>{if(!applyingMarks&&token&&state?.enabled)schedule(1000)}};
})();
