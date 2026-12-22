/* Management Dashboard portal bridge. The private Google Drive bundle remains the source of bills. */
const OwnerPortal=(()=>{
 const key='management-owner-session';
 const el=id=>document.getElementById(id);
 let token=localStorage.getItem(key)||'',state=null,busy=false,issued=new Map(),timer=null,lastRun=0;
 const status=t=>{el('portalStatus').textContent=t};
 async function api(path,method='GET',body){
  const r=await fetch(MANAGEMENT_WORKER_URL+'/api/'+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined,credentials:'omit'});
  const x=await r.json();if(!r.ok)throw Error(x.error||'Portal connection failed.');return x;
 }
 function schedule(delay=500){clearTimeout(timer);timer=setTimeout(()=>{timer=null;sync().catch(e=>status(e.message))},delay)}
 function profiles(){return members.map(m=>Attendance.portalProfile(m)).filter(p=>p&&p.sessions.length&&/^\d{10}$/.test(p.phone))}
 function ready(){return LIC.ok&&!loadBad&&!cloudBusy&&DriveSync.isConnected()&&Attendance.portalReady()}
 function draw(){
  el('portalLogin').hidden=!!token;el('portalControls').hidden=!token;
  if(!state)return;
  el('portalEnabled').checked=state.enabled;el('portalEnabled').disabled=busy;
  const active=(state.members||[]).filter(m=>m.active),available=profiles().filter(p=>!active.some(m=>m.id===p.id));
  el('portalCounts').textContent=active.length+' enabled · '+available.length+' available';
  const match=(m,q)=>(m.name+' '+(m.phone||m.mobile)).toLowerCase().includes(q.trim().toLowerCase());
  const select=el('portalMember'),old=select.value;select.replaceChildren(new Option('Choose member',''));
  for(const p of available.filter(p=>match(p,el('portalSearchAdd').value)))select.add(new Option(p.name+' · '+p.phone,p.id));select.value=old;if(!select.value)select.value='';
  const list=el('portalMembers');list.replaceChildren();
  for(const m of active.filter(m=>match(m,el('portalSearchList').value))){
   const row=document.createElement('div');row.className='card';row.style.marginTop='8px';
   const title=document.createElement('b');title.textContent=m.name+' · '+m.phone;row.append(title);
   const actions=document.createElement('div');actions.className='acts';
   const button=(label,fn)=>{const b=document.createElement('button');b.type='button';b.className='btn sm';b.textContent=label;b.disabled=busy;b.onclick=()=>run(fn);actions.append(b)};
   button('Regenerate access',async()=>{if(confirm('Replace this member’s access code?'))await grant(m.id)});
   button('Revoke access',async()=>{if(!confirm('Revoke this member’s portal access?'))return;await api('members/'+m.worker_id+'/access','POST',{enabled:false});issued.delete(m.id);state=await api('bridge/state');draw();status('Access revoked.')});
   const secret=issued.get(m.id);
   if(secret){const link=document.createElement('a');link.className='btn sm';link.textContent='Send Portal on WhatsApp';link.target='_blank';link.rel='noopener noreferrer';link.href='https://wa.me/91'+m.phone+'?text='+encodeURIComponent('Attendance Portal: '+new URL('member.html?business='+encodeURIComponent(LIC.mobile),location.href).href+'\nYour mobile: '+m.phone+'\nAccess code: '+secret);actions.append(link)}
   else button('Send Portal on WhatsApp',async()=>{if(confirm('Generate a fresh access code to share? The old code will stop working.'))await grant(m.id)});
   row.append(actions);list.append(row);
  }
  if(!list.children.length)list.textContent=active.length?'No matching member.':'No enabled members yet.';
  el('portalAdd').disabled=busy||!ready();el('portalSync').disabled=busy;
 }
 async function run(fn){if(busy)return;busy=true;draw();try{await fn()}catch(e){status(e.message);if(/login required/i.test(e.message)){token='';localStorage.removeItem(key);state=null;draw()}}finally{busy=false;draw()}}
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
  if(!token||busy||!state?.enabled||document.hidden)return;lastRun=Date.now();
  await run(async()=>{
   const bundle=await verified();const all=profiles(),ids=new Set(all.map(p=>p.id));
   for(const m of state.members.filter(m=>m.active&&!ids.has(m.id))){
    await api('members/'+m.worker_id+'/access','POST',{enabled:false});issued.delete(m.id);
   }
   state=await api('bridge/state');const ps=all.filter(p=>state.members.some(m=>m.active&&m.id===p.id));
   for(let i=0;i<ps.length;i+=20)await api('bridge/profiles','POST',{profiles:ps.slice(i,i+20)});
   const pending=await api('bridge/pending');
   if(pending.items.length){const result=await Attendance.portalImport(pending.items);if(result.acked.length)await api('bridge/ack','POST',{keys:result.acked});
    el('portalReview').textContent=result.blocked.length?result.blocked.length+' member marks need review.':'';}
   // Read again after importing. Publish bills only from a verified, fully synced Drive bundle.
   const confirmed=await verified();const reports=Attendance.portalReports(confirmed,ps.map(p=>p.id));
   let batch=[],size=0;
   for(const report of reports){const bytes=JSON.stringify(report).length;
    if(batch.length&&(batch.length>=10||size+bytes>120000)){await api('bridge/reports','POST',{reports:batch});batch=[];size=0}
    batch.push(report);size+=bytes;
   }
   if(batch.length)await api('bridge/reports','POST',{reports:batch});
   state=await api('bridge/state');status(el('portalReview').textContent||'Portal synced with Google Drive.');
  });
 }
 function bind(){
  el('portalOwnerMobile').value=LIC.ok?LIC.mobile:'';
  el('portalLogin').onsubmit=e=>{e.preventDefault();run(async()=>{
   const mobile=el('portalOwnerMobile').value.trim();if(mobile!==LIC.mobile)throw Error('Use the activated dashboard owner mobile.');
   const x=await api('login','POST',{mobile,password:el('portalOwnerPassword').value});
   token=x.session_token;localStorage.setItem(key,token);el('portalOwnerPassword').value='';
   state=await api('bridge/state');draw();status('Connected. Checking Google Drive…');schedule();
  })};
  el('portalLogout').onclick=()=>run(async()=>{await api('logout','POST');token='';localStorage.removeItem(key);issued.clear();state=null;draw();status('Portal disconnected on this device.')});
  el('portalEnabled').onchange=e=>run(async()=>{const enabled=e.target.checked;
   if(enabled)await verified();await api('portal','PATCH',{enabled});state=await api('bridge/state');draw();status(enabled?'Portal enabled. Choose members to grant access.':'Portal disabled. Records remain saved.');if(enabled)schedule()});
  el('portalAdd').onclick=()=>run(()=>grant(el('portalMember').value));
  el('portalSync').onclick=()=>schedule(0);
  el('portalSearchAdd').oninput=el('portalSearchList').oninput=draw;
  window.addEventListener('online',()=>schedule());document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule()});
  setInterval(()=>{if(token&&state?.enabled&&!document.hidden&&Date.now()-lastRun>15000)schedule()},15000);
  if(token)run(async()=>{const me=await api('me');if(me.role!=='owner'||me.business.mobile!==LIC.mobile)throw Error('Owner login required');state=await api('bridge/state');draw();status('Connected. Checking Google Drive…');schedule()});
  else draw();
 }
 return {bind,changed:()=>{if(token&&state?.enabled)schedule(2500)},driveReady:()=>{if(token&&state?.enabled)schedule(1000)}};
})();
