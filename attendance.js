/* Attendance extension. Existing dashboard storage and licensing stay independent. */
const Attendance=(()=>{
 const defaults=()=>({enabled:false,timezone:'Asia/Kolkata',label:'Sessions',sessions:[
  {id:'morning',name:'Morning',price:6000,time:'',active:true},
  {id:'lunch',name:'Lunch',price:6500,time:'',active:true},
  {id:'night',name:'Night',price:7000,time:'',active:true}]});
 const money=p=>rs(p/100),copy=v=>JSON.parse(JSON.stringify(v)),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const monthOK=m=>/^20\d\d-(0[1-9]|1[0-2])$/.test(m);
 const dateOK=d=>typeof d==='string'&&monthOK(d.slice(0,7))&&ISO_D.test(d);
 const uid=()=>crypto.randomUUID().replace(/-/g,'');
 const $a=id=>document.getElementById(id);
 let scope='',cache={},busy=false,notice='',day='',lastToday='',month='',view='daily',search='',filter='all',calendarMember=null,calendarMonth='',calendarDay='',assignMember=null,settingsDraft=null,settingsOpen=false,feeFilter='all',billingFilter='all',newSig='',paymentTarget=null,newMemberScope='';
 let portalLive=[],portalMobile='';
 let reportBusy=false,monthlyPdfAvailable=false;
 let reminderMode='membership',overviewIndexState=null,overviewIndex=null,planMode='membership',planCalc='daily',history={month:'',at:0,loading:false,average:null,averagePaid:null,count:0,error:false};
 const connection=()=>{try{
  if(!LIC.ok||localStorage.getItem('gymdesk-mobile')!==LIC.mobile||!DriveSync.isConnected())return null;
  return {mobile:LIC.mobile};
 }catch(e){return null}};
 const prefix=c=>'gymdesk-att-v1:'+c.mobile+':drive:';
 const key=b=>scope+b;
 function read(b){if(!scope)return null;try{const r=localStorage.getItem(key(b));return r?JSON.parse(r):null}catch(e){return null}}
 function write(b,r){localStorage.setItem(key(b),JSON.stringify(r));cache[b]=r;}
 const entry=b=>cache[b]||read(b);
 const current=b=>{const r=entry(b);return r?r.state:{}};
 const openingCredit=b=>entry(b)?.openingCredit||{};
 const hasEarlierPending=b=>!!scope&&Object.keys(localStorage).some(k=>{if(!k.startsWith(scope))return false;const period=k.slice(scope.length);return monthOK(period)&&period<b&&!!entry(period)?.queue?.length});
 const creditReady=b=>entry(b)?.creditVersion===2&&!entry(b)?.creditStale&&!hasEarlierPending(b);
 const creditNotice=b=>'Sync earlier months to update Credit.';
 const creditText=r=>'Credit: '+money(r.credit)+' · Pending: '+money(r.balance);

 const cfgA=()=>current('settings').config||defaults();
 const enabled=()=>!!LIC.ok&&!!scope&&cfgA().enabled;
 const today=()=>{try{const p=new Intl.DateTimeFormat('en-CA',{timeZone:cfgA().timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const x=t=>p.find(y=>y.type===t).value;return x('year')+'-'+x('month')+'-'+x('day')}catch(e){return T()}};
 const label=()=>{const v=cfgA().label;return typeof v==='string'&&v.trim()&&v.length<=24?v.trim():'Sessions'};
 const eligible=m=>m.billingType!=='membership';
 const active=()=>cfgA().sessions.filter(x=>x.active);
 const assignment=id=>current('settings')['m:'+id]||{sessions:active().map(s=>s.id),mode:'session',rate:0};
 const rowKey=(id,d)=>'d:'+id+':'+d, billKey=id=>'b:'+id;
 const get=(b,k)=>Object.prototype.hasOwnProperty.call(current(b),k)?current(b)[k]:null;
 // Live D1 preview is read-only: it never enters the Drive mutation queue or financial exports.
 function portalPreview(items,mobile){
  if(!LIC.ok||mobile!==LIC.mobile)return;
  const next=Array.isArray(items)?items:[];
  if(portalMobile===mobile&&same(portalLive,next))return;
  portalMobile=mobile;portalLive=next;refresh();
 }
 function previewState(b){
  const original=current(b),state={...original},pending=new Set();
  if(!LIC.ok||portalMobile!==LIC.mobile||!enabled())return {state,pending};
  const directory=new Map(members.map(m=>[String(m.id),m]));
  for(const e of portalLive){
   if(!e.date?.startsWith(b)||!dateOK(e.date)||!e.id)continue;
   const m=directory.get(String(e.id));if(!m||!eligible(m)||isDemo(m))continue;
   const k=rowKey(e.id,e.date),prior=state[k];
   if(prior?.sessions?.some(s=>s.id===e.session))continue;
   if(prior?.portalRemoved?.includes(e.session)&&Number(e.generation||0)<=Number(prior.portalRemovedGen?.[e.session]||0))continue;
   const session=cfgA().sessions.find(s=>s.id===e.session);
   const row=copy(prior||{name:m.name,sessions:[]});
   row.sessions.push({id:e.session,name:session?.name||e.session,price:e.amount});state[k]=row;
   if(!state[billKey(e.id)])state[billKey(e.id)]=snapshot(m);
   pending.add(k+'|'+e.session);
  }
  return {state,pending};
 }
 function pendingBuckets(){if(!scope)return [];return Object.keys(localStorage).filter(k=>k.startsWith(scope)).map(k=>k.slice(scope.length)).filter(b=>{const r=read(b);return r&&r.queue&&r.queue.length})}
 function syncIndicator(){
  const e=$a('attStatus');if(e){e.textContent=notice;e.setAttribute('data-state',notice.startsWith('Attendance not synced:')?'error':notice.startsWith('Attendance synced to')?'synced':/waiting|Checking|Saved on device/.test(notice)?'pending':'idle')}
  const f=$a('attSettingsStatus');if(f)f.textContent=notice;
 }
 function status(s){notice=s;syncIndicator()}
 // Emulates the old Apps Script actions against the shared Google Drive bundle.
 // Conflict semantics match the original: each change carries the value it
 // expects to replace ('old'); a change is rejected if the live value differs.
 function applyChanges(remoteState,changes){
  const state={...remoteState};
  for(const ch of changes){
   const live=Object.prototype.hasOwnProperty.call(state,ch.key)?state[ch.key]:null;
   if(same(live,ch.value))continue;
   if(!same(live,ch.old))return {conflict:true,key:ch.key};
   if(ch.value===null)delete state[ch.key];else state[ch.key]=ch.value;
  }
  return {ok:true,state};
 }
 async function call(action,extra={},conn=connection()){
  if(!conn)throw Error('Connect Google Drive first.');
  if(action==='reports')return {ok:true};
  if(action==='list'){
   const bundle=await DriveSync.readBundle();
   return {ok:true,buckets:Object.keys(bundle.attendance.buckets)};
  }
  if(action==='read'){
   const bundle=await DriveSync.readBundle();
   const rec=bundle.attendance.buckets[extra.bucket]||{};
   return {ok:true,state:rec.state||{},creditVersion:2,openingCredit:monthOK(extra.bucket)?ledgerOpening(bundle.attendance.buckets,extra.bucket):{}};
  }
  if(action==='batch'){
   return await DriveSync.update(async bundle=>{
    const rec=bundle.attendance.buckets[extra.bucket]||{state:{},openingCredit:{}};
    let state=rec.state||{};const applied={...(rec.appliedTransactions||{})};
    for(const op of extra.ops){
     // The transaction marker is committed in the very same Drive write as its
     // mutations. A lost response cannot replay an already committed operation.
     if(applied[op.tx])continue;
     const r=applyChanges(state,op.changes);
     if(r.conflict)return {bundle,result:{conflict:true,key:r.key}};
     state=r.state;applied[op.tx]=1;
    }
    bundle.attendance.buckets[extra.bucket]={...rec,state,openingCredit:rec.openingCredit||{},appliedTransactions:applied};
    return {bundle,result:{ok:true}};
   });
  }
  if(action==='write'){
   return await DriveSync.update(async bundle=>{
    const rec=bundle.attendance.buckets[extra.bucket]||{state:{},openingCredit:{}};
    const r=applyChanges(rec.state||{},extra.changes);
    if(r.conflict)return {bundle,result:{conflict:true,key:r.key}};
    bundle.attendance.buckets[extra.bucket]={...rec,state:r.state,openingCredit:rec.openingCredit||{}};
    return {bundle,result:{ok:true}};
   });
  }
  throw Error('Unknown action.');
 }
 function switchScope(){
  const c=connection(),next=c?prefix(c):'';
  if(next===scope)return false;
  scope=next;cache={};portalLive=[];portalMobile='';reminderMode='membership';overviewIndexState=null;overviewIndex=null;planMode='membership';planCalc='daily';history={month:'',at:0,loading:false,average:null,averagePaid:null,count:0,error:false};day='';month='';lastToday='';calendarMember=null;settingsDraft=null;settingsOpen=false;
  paymentTarget=null;newSig='';newMemberScope='';feeFilter='all';billingFilter='all';filter='all';search='';if($a('newBillingType'))$a('newBillingType').value='membership';if($a('attNewMode'))$a('attNewMode').value='session';if($a('attNewRate'))$a('attNewRate').value='0';if($a('attNewCredit'))$a('attNewCredit').value='';for(const id of ['attCalendar','attAssign','attPayment'])if($a(id)?.open)$a(id).close();
  notice=scope?'Checking attendance backup…':'Connect Google Drive in Settings to enable Attendance.';
  return true;
 }
 function compact(){
  if(!scope)return;
  const keep=new Set(['settings',day.slice(0,7),month,calendarMonth]);if(enabled())keep.add(today().slice(0,7));
  for(const b of Object.keys(cache))if(!keep.has(b)&&!entry(b)?.queue.length)delete cache[b];
  for(const k of Object.keys(localStorage))if(k.startsWith(scope)){
   const b=k.slice(scope.length),r=read(b);if(!keep.has(b)&&r&&!r.queue.length)localStorage.removeItem(k);
  }
 }
 async function syncBucket(b,conn,startScope){
  if(startScope!==scope)return;
  let r=read(b);
  while(r?.queue?.length){
   let ops=[];for(const op of r.queue){if(ops.length>=30||JSON.stringify([...ops,op]).length>220000)break;ops.push(op)}
   if(!ops.length)throw Error('Attendance change exceeds safe batch size.');
   const result=await call('batch',{bucket:b,ops},conn);
   if(startScope!==scope)return;
   if(result.conflict)throw Error('Conflict in '+b+'. Another device changed '+result.key+'. Pending changes are retained; export them or discard only after reviewing.');
   r=read(b);if(!r||ops.some((op,i)=>r.queue[i]?.tx!==op.tx))throw Error('Another tab changed the pending queue. Retry.');
   r.queue.splice(0,ops.length);write(b,r);invalidateLaterCredit(b);
  }
  const remote=await call('read',{bucket:b},conn);
  if(startScope!==scope)return;
  if(!remote.state||typeof remote.state!=='object')throw Error('Attendance backend must be updated.');
  r=read(b);if(r?.queue?.length)return;
  write(b,{state:remote.state,queue:[],creditVersion:remote.creditVersion,openingCredit:remote.creditVersion===2?(remote.openingCredit||{}):(r?.openingCredit||{})});
 }
 async function sync(){
  if(busy)return;
  switchScope();const conn=connection(),startScope=scope;if(!conn){refresh();return;}
  const previouslyEnabled=enabled(),hadPending=pendingBuckets().length>0;busy=true;
  status('Checking attendance backup…');
  try{
   const buckets=new Set(['settings',...pendingBuckets()]);
   if(enabled()||tab==='attendance'){if(monthOK(day.slice(0,7)))buckets.add(day.slice(0,7));if(monthOK(month))buckets.add(month);if(calendarMember&&monthOK(calendarMonth))buckets.add(calendarMonth)}
   if(enabled())buckets.add(today().slice(0,7));
   for(const b of [...buckets].sort((a,b)=>a==='settings'?-1:b==='settings'?1:a.localeCompare(b)))await syncBucket(b,conn,startScope);
   if(startScope===scope){status(pendingBuckets().length?'Attendance changes waiting to sync.':'Attendance synced to Google Drive.');compact()}
  }catch(e){if(startScope===scope)status('Attendance not synced: '+cloudErr(e))}
  finally{busy=false;refresh();if(startScope!==scope)sync();else{if(previouslyEnabled!==enabled())render();if(hadPending&&!pendingBuckets().length&&typeof OwnerPortal!=='undefined')OwnerPortal.changed()}}
 }
 async function retrySync(){
  if(typeof OwnerPortal!=='undefined')OwnerPortal.live();
  if(busy){status('Attendance sync is still running. Wait a moment, then tap Sync now again.');return}
  if(!connection()){status('Connect Google Drive in Settings to sync attendance.');return}
  status('Opening Google Drive sign-in…');
  try{await DriveSync.authorize();await sync()}
  catch(e){status('Attendance not synced: '+cloudErr(e))}
 }
 function invalidateLaterCredit(b){
  if(!monthOK(b))return;
  const later=new Set([...Object.keys(cache),...Object.keys(localStorage).filter(k=>k.startsWith(scope)).map(k=>k.slice(scope.length))]);
  for(const k of later){if(!monthOK(k)||k<=b)continue;const r=entry(k);if(!r)continue;const stale={...r,creditStale:true};try{write(k,stale)}catch(e){cache[k]=stale}}
 }
 function mutate(b,values){
  if(!scope||!connection()||!LIC.ok||loadBad){toast('Connect and restore the private Google Sheet first.');return false;}
  const r=read(b);if(!r){toast('Load this attendance period online before recording.');sync();return false}
  const state=copy(r.state),changes=[];
  for(const [k,v] of Object.entries(values)){
   const old=Object.prototype.hasOwnProperty.call(state,k)?state[k]:null;
   if(!same(old,v)){changes.push({key:k,old,value:v});state[k]=v}
  }
  if(!changes.length)return true;
  if(r.queue.length>=1500){toast('Too many pending changes. Connect Google Drive before continuing.');return false;}
  try{write(b,{...r,state,queue:[...r.queue,{tx:uid(),changes}]})}
  catch(e){toast('Device storage unavailable. Attendance was NOT changed.');return false;}
  invalidateLaterCredit(b);
  if(monthOK(b)&&b<today().slice(0,7))history={month:'',at:0,loading:false,average:null,averagePaid:null,count:0,error:false};
  status('Saved on device; waiting for Google Drive.');refresh();sync();return true
 }
 function dateInit(){
  const t=today();
  if(!day||day===lastToday)day=t;
  if(!month||month===lastToday.slice(0,7))month=t.slice(0,7);
  lastToday=t;
 }
 function hook(){
  const changed=switchScope();dateInit();
  const t=$a('attTab');if(t)t.hidden=!enabled();
  if(tab==='attendance'&&!enabled())showTab('overview');
  if(changed||scope&&!entry('settings'))sync();
  refresh();
 }
 function memberSessionsText(m){if(!enabled())return '';const list=assignment(m.id).sessions.map(id=>cfgA().sessions.find(s=>s.id===id)?.name||id);return list.length?'<br><span class="note">'+esc(list.join(', '))+'</span>':''}
 function memberButton(m){return enabled()&&eligible(m)?'<button class="btn sm" type="button" data-att-cal="'+esc(m.id)+'">Calendar</button>':''}
 function getBill(b,id){return get(b,billKey(id))}
 // Single pass through the month, shared by bills and Overview. All amounts stay in paise.
 // Each month's brought-forward net is derived from the original journal.
 // Positive amounts are credit; negative amounts are unpaid debt. Legacy
 // opening-credit records are seeds only when an ID has no earlier ledger
 // history; never add a copied opening-credit snapshot twice.
 function ledgerOpening(buckets,target){
  let balance=Object.create(null);const seen=new Set();
  const periods=[...new Set([...Object.keys(buckets).filter(b=>monthOK(b)&&b<=target),target])].sort();
  for(const month of periods){
   const record=buckets[month]||{};
   for(const [id,seed] of Object.entries(record.openingCredit||{})){
    if(!seen.has(id)&&Number.isSafeInteger(seed?.amount)){balance[id]={amount:seed.amount,name:String(seed.name||'')};seen.add(id)}
   }
   if(month===target)return balance;
   const next=Object.create(null);
   for(const [id,r] of monthIndex(record.state||{},balance)){
    seen.add(id);const net=r.credit-r.balance;
    if(net!==0)next[id]={amount:net,name:r.bill?.name||balance[id]?.name||''};
   }
   balance=next;
  }
  return balance;
 }
 function monthIndex(state,opening={}){
  const byMember=new Map(),getRow=id=>{if(!byMember.has(id))byMember.set(id,{days:0,sessions:0,items:0,charges:0,paid:0,balance:0,opening:0,credit:0,rows:[],bill:null});return byMember.get(id)};
  for(const [k,v] of Object.entries(state)){
   if(!/^[bdp]:/.test(k))continue;const id=k.split(':')[1],r=getRow(id);
   if(k.startsWith('b:'))r.bill=v;
   else if(k.startsWith('p:')){r.paid+=v.amount;const k=v.payment_mode==='cash'?'cash':v.payment_mode==='online'?'online':'unspecified';r.paymentModes??={cash:0,online:0,unspecified:0};r.paymentModes[k]+=v.amount;}
   else if(v.sessions.length){r.rows.push([k,v]);r.days++;r.sessions+=v.sessions.length;r.items+=v.sessions.reduce((n,x)=>n+x.price,0)}
  }
  for(const [id,v] of Object.entries(opening))getRow(id).opening=v.amount;
  for(const r of byMember.values()){const b=r.bill;r.charges=!b?0:b.mode==='monthly'?b.rate:b.mode==='day'?r.days*b.rate:r.items;const net=r.charges-r.paid-r.opening;r.balance=Math.max(0,net);r.credit=Math.max(0,-net)}

  return byMember;
 }
 function memberStatus(m,b=today().slice(0,7)){
  if(!enabled())return{k:'active',d:Infinity,label:'Attendance only · disabled',cls:'ok'};
  const r=entry(b);if(!r)return{k:'active',d:Infinity,label:'Attendance only · bills not loaded',cls:'ok'};
  if(overviewIndexState!==r){overviewIndexState=r;overviewIndex=monthIndex(r.state,openingCredit(b))}
  const stats=overviewIndex.get(String(m.id)),balance=stats?.balance||0;
  if(!creditReady(b))return{k:balance>0?'pending':'active',d:balance>0?0:Infinity,label:(balance>0?'Pending estimate · '+money(balance):'Credit sync required'),cls:'warn'};
  return balance>0?{k:'pending',d:0,label:'Pending bill · '+money(balance),cls:'bad'}:{k:'active',d:Infinity,label:stats?.credit?'Active · Credit '+money(stats.credit):'Active · attendance',cls:'ok'};
 }
 const emptyStats=()=>({days:0,sessions:0,items:0,charges:0,paid:0,balance:0,opening:0,credit:0,rows:[],bill:null});
 function monthlyStats(b,id){return monthIndex(current(b),openingCredit(b)).get(String(id))||emptyStats()}
 function monthSummary(state){
  const byMode={session:{count:0,charges:0,paid:0},monthly:{count:0,charges:0,paid:0},day:{count:0,charges:0,paid:0}};
  let charges=0,paid=0;for(const r of monthIndex(state).values()){charges+=r.charges;paid+=r.paid;if(r.bill&&byMode[r.bill.mode]){byMode[r.bill.mode].count++;byMode[r.bill.mode].charges+=r.charges;byMode[r.bill.mode].paid+=r.paid}}
  return {charges,paid,balance:charges-paid,byMode};
 }
 // Each member is counted in exactly one session combination. Charges are stored historical bills, never multiplied by current fees.
 function assignedPlanRows(kind,state=null,opening={}){
  const sessions=active(),groups=new Map(),membersById=new Map(),daily=kind==='daily',index=state?monthIndex(state,opening):new Map();
  const groupKey=selected=>selected.map(x=>x.id).join('|');
  const isAll=selected=>sessions.length>1&&selected.length===sessions.length;
  const add=(selected)=>{
   const key=groupKey(selected),name=isAll(selected)?'All '+label().toLowerCase():selected.map(x=>x.name).join(', ')||'No active sessions';
   if(!groups.has(key))groups.set(key,{name,rate:daily?selected.reduce((n,x)=>n+x.price,0):null,people:[],extra:isAll(selected)?selected.map(x=>x.name).join(', '):'',sessionCount:selected.length,rates:new Set(),legacyRates:new Set(),sessions:0,days:0,charges:0,paid:0,balance:0,credit:0,opening:0});
   return groups.get(key);
  };
  for(const x of sessions)add([x]);if(sessions.length>1)add(sessions);
  let count=0;
  for(const member of members){
   if(!eligible(member)||isDemo(member))continue;
   const a=assignment(member.id),fixed=a.mode==='monthly';
   if((kind==='monthly')!==fixed)continue;count++;
   const selected=sessions.filter(x=>a.sessions.includes(x.id)),g=add(selected);g.people.push(member.name);membersById.set(String(member.id),g);
   if(fixed)g.rates.add(a.rate);else if(a.mode==='day')g.legacyRates.add(a.rate);
  }
  for(const [id,r] of index){
   if(r.bill&&(kind==='monthly')!==(r.bill.mode==='monthly'))continue;
   const g=membersById.get(id);if(!g)continue;
   g.sessions+=r.sessions;g.days+=r.days;g.charges+=r.charges;g.paid+=r.paid;g.balance+=r.balance;g.credit+=r.credit;g.opening+=r.opening;
  }
  const rows=[...groups.values()];
  for(const g of rows){g.rates=[...g.rates].sort((a,b)=>a-b);g.legacyRates=[...g.legacyRates].sort((a,b)=>a-b);if(!daily&&g.rates.length===1)g.rate=g.rates[0];}
  return {count,rows,loaded:state!==null};
 }
 function selectedBillSummary(summary,kind){
  const modes=kind==='monthly'?['monthly']:['session','day'];
  const amounts=modes.reduce((t,k)=>({charges:t.charges+summary.byMode[k].charges,paid:t.paid+summary.byMode[k].paid}),{charges:0,paid:0});
  return {...amounts,balance:amounts.charges-amounts.paid};
 }
 function drawAssignedPlans(state,opening){
  const a=assignedPlanRows(planCalc,state,opening),daily=planCalc==='daily';
  $a('planPerDay').setAttribute('aria-pressed',daily);$a('planFixedMonthly').setAttribute('aria-pressed',!daily);
  
  const memberList=people=>!people.length?'0':'<details><summary>'+people.length+'</summary><div class="plan-assigned-names">'+people.map(n=>'<span>'+esc(n)+'</span>').join('')+'</div></details>';
  const range=r=>r.length?(r.length===1?money(r[0]):money(r[0])+'–'+money(r[r.length-1])):'—';
  const fee=x=>{
   if(!daily)return range(x.rates);
   const multi=x.sessionCount>1,normal=money(x.rate)+(multi?'<span class="plan-group-fee-note">all checked</span>':'');
   return normal+(x.legacyRates.length?'<span class="plan-group-fee-note">Legacy daily rate: '+range(x.legacyRates)+'</span>':'');
  };
  $a('planAttRows').innerHTML=a.rows.map(x=>'<tr><td>'+esc(x.name)+(x.extra?'<br><span class="note">'+esc(x.extra)+'</span>':'')+'</td><td>'+fee(x)+'</td><td>'+memberList(x.people)+'</td><td title="Checked '+esc(label().toLowerCase())+' this month">'+(a.loaded?x.sessions:'—')+'</td><td><span class="plan-group-amount">'+(a.loaded?money(x.charges):'—')+'</span></td></tr>').join('')||'<tr><td colspan="5" class="note">No assigned members yet.</td></tr>';
  $a('planAssignedNote').textContent=a.count+' current assigned members. Tap a member count for names. '+(daily?'Group fees are the rates if all assigned sessions are checked.':'Monthly fees are agreed member rates.')+' Historical bills remain in Monthly Bills.';
  return a;
 }
 function precedingMonths(ym){const [y,m]=ym.split('-').map(Number);return [1,2,3].map(i=>new Date(Date.UTC(y,m-1-i,1)).toISOString().slice(0,7))}
 async function loadPlanHistory(force=false){
  const c=connection(),ym=today().slice(0,7);if(!c||!enabled()||planMode!=='attendance'||tab!=='overview')return;
  if(history.month===ym&&(history.loading||!force&&Date.now()-history.at<(history.error?60000:180000)))return;
  const h=history={month:ym,at:Date.now(),loading:true,average:history.month===ym?history.average:null,averagePaid:history.month===ym?history.averagePaid:null,count:history.month===ym?history.count:0,error:false},start=scope;
  drawPlanOverview(false);
  try{
   const result=await call('list',{},c);if(!Array.isArray(result.buckets))throw Error('Attendance history unavailable.');
   if(history!==h||scope!==start)return;
   const all=[...new Set([...result.buckets,...pendingBuckets()])].filter(b=>monthOK(b)&&b<ym).sort(),earliest=all[0],months=earliest?precedingMonths(ym).filter(b=>b>=earliest):[];
   let total=0,paid=0;
   for(const b of months){
    if(history!==h||scope!==start)return;
    const local=entry(b);let summary;if(local?.queue?.length)summary=monthSummary(local.state);
    else if(all.includes(b)){const result=await call('read',{bucket:b},c);if(!result.state||typeof result.state!=='object')throw Error('Attendance history unavailable.');summary=monthSummary(result.state)}
    if(summary){total+=summary.charges;paid+=summary.paid}
   }
   if(history!==h||scope!==start)return;h.count=months.length;h.average=h.count?Math.round(total/h.count):null;h.averagePaid=h.count?Math.round(paid/h.count):null;
  }catch(e){if(history===h)h.error=true}
  finally{if(history===h&&scope===start){h.loading=false;h.at=Date.now();drawPlanOverview(false)}}
 }
 function drawPlanOverview(fetchHistory=true){
  const sw=$a('planSwitch');if(!sw)return;
  const on=enabled();sw.hidden=!on;if(!on){planMode='membership';planCalc='daily'}
  const isAtt=on&&planMode==='attendance';$a('planMembership').setAttribute('aria-pressed',!isAtt);$a('planAttendance').setAttribute('aria-pressed',isAtt);
  $a('planMembershipView').hidden=isAtt;$a('planAttendanceView').hidden=!isAtt;
  if(!isAtt||tab!=='overview')return;
  const ym=today().slice(0,7),r=entry(ym),h=history.month===ym?history:null;
  const visible=drawAssignedPlans(r?r.state:null,openingCredit(ym));
  const summary=r?visible.rows.reduce((a,g)=>{a.charges+=g.charges;a.paid+=g.paid;a.balance+=g.balance;a.credit+=g.credit;a.opening+=g.opening;return a},{charges:0,paid:0,balance:0,credit:0,opening:0}):null;
  const dailySummary=$a('planTodayCharges');dailySummary.hidden=planCalc!=='daily';
  if(planCalc==='daily'){const total=currentDailySummary(today(),r?.state);dailySummary.textContent='Today’s checked charges: '+(total===null?'—':money(total.charges))}
  $a('planAttMonth').textContent='Current members · '+new Date(ym+'-01T00:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'UTC'});
  for(const [id,k] of [['planAttCharges','charges'],['planAttPaid','paid'],['planAttBalance','balance'],['planAttCredit','credit'],['planAttOpening','opening']])$a(id).textContent=summary&&(k==='charges'||k==='paid'||creditReady(ym))?money(summary[k]):'—';
  $a('planAttCreditRow').hidden=!summary||!summary.credit;$a('planAttOpeningRow').hidden=true;
  $a('planAttAverage').textContent=h?.average!=null?money(h.average):'—';
  $a('planAttAverageNote').textContent=h?.error?(h.average!=null?'Last loaded average; refresh when online.':'Could not load earlier months. Refresh when online.'):(!h||h.loading)?'Loading completed months…':h?.count?'Average of '+h.count+' completed calendar month'+(h.count===1?'':'s')+'; excludes this month. Average received per bill month: '+money(h.averagePaid)+'.':'No completed attendance months yet.';
  $a('planAttRefresh').disabled=!!h?.loading;

  const note=$a('planAttNote');note.textContent=!summary?'Connect Google Drive to load charges.':!creditReady(ym)?creditNotice(ym):r.queue?.length?'Pending sync':notice.startsWith('Attendance not synced:')?'Last saved records · sync needed':'';note.hidden=!note.textContent;
  if(fetchHistory&&!busy)loadPlanHistory();
 }
 function selectPlanMode(v){planMode=v==='attendance'&&enabled()?'attendance':'membership';drawPlanOverview(false);drawOverviewStats();if(planMode==='attendance')sync()}
 function dailyCost(b,id,r){if(!r?.sessions.length)return 0;const bill=getBill(b,id);return bill?.mode==='monthly'?0:bill?.mode==='day'?bill.rate:r.sessions.reduce((n,s)=>n+s.price,0)}
 // Live summaries count current attendance participants only. Archived records
 // stay in the journal and monthly bills; never delete them to reset a tile.
 function matchesBillingMode(id,state,mode){
  if(mode==='all')return true;
  const savedMode=state[billKey(id)]?.mode||assignment(id).mode;
  return mode==='monthly'?savedMode==='monthly':savedMode==='session'||savedMode==='day';
 }
 function currentDailySummary(date,state,mode='all'){
  const ids=new Set(members.filter(m=>eligible(m)&&!isDemo(m)&&matchesBillingMode(m.id,state||{},mode)).map(m=>String(m.id)));
  const totals={sessions:0,charges:0};
  if(!ids.size)return totals;
  if(!state)return null;
  for(const [k,row] of Object.entries(state)){
   if(!k.startsWith('d:')||!k.endsWith(':'+date)||!row.sessions?.length)continue;
   const id=k.split(':')[1];if(!ids.has(id))continue;
   totals.sessions+=row.sessions.length;
   const bill=state[billKey(id)];
   totals.charges+=bill?.mode==='monthly'?0:bill?.mode==='day'?bill.rate:row.sessions.reduce((n,s)=>n+s.price,0);
  }
  return totals;
 }

 const modeName=m=>({session:'Per Day',day:'Legacy fixed daily rate',monthly:'Fixed Monthly'}[m]||'Per Day');
 function newMemberUI(){
  const wrap=$a('attNewMember'),button=$a('add'),host=$a('attNewSessions');if(!wrap)return;
  const on=enabled(),billing=$a('newBillingType'),attendanceOnly=on&&billing?.value==='attendance';
  $a('newBillingWrap').hidden=!on;wrap.hidden=!attendanceOnly;$a('newTypeMembership').setAttribute('aria-pressed',!attendanceOnly);$a('newTypeAttendance').setAttribute('aria-pressed',attendanceOnly);
  for(const id of ['newBatchField','newPlanField','newFeeField'])$a(id).hidden=attendanceOnly;
  const target=$a(attendanceOnly?'attAddAction':'addOrdinaryAction');
  if(button&&target&&button.parentElement!==target&&typeof target.appendChild==='function')target.appendChild(button);
  if(!attendanceOnly)return;
  $a('attNewLabel').textContent='Assigned '+label();
  const sessions=active(),sig=JSON.stringify(sessions.map(s=>[s.id,s.name,s.price]));
  if(newSig!==sig||newMemberScope!==scope){
   const prior=newMemberScope===scope&&newSig?new Set([...host.querySelectorAll('input:checked')].map(e=>e.value)):null;
   const oldIds=newSig&&newMemberScope===scope?new Set(JSON.parse(newSig).map(s=>s[0])):new Set();
   host.innerHTML=sessions.map(s=>'<label class="att-check"><input type="checkbox" value="'+esc(s.id)+'" '+(!prior||prior.has(s.id)||!oldIds.has(s.id)?'checked':'')+'><span>'+esc(s.name)+' · '+money(s.price)+'</span></label>').join('');
   newSig=sig;newMemberScope=scope;
  }
  $a('attNewRateWrap').hidden=$a('attNewMode').value==='session';
 }
 function resetNewMember(){newSig='';$a('attNewMode').value='session';$a('attNewRate').value='0';$a('attNewCredit').value='';newMemberUI()}
 function prepareNewMember(id,kind='attendance'){
  if(!enabled()||kind==='membership')return true;
  const mode=$a('attNewMode').value||'session',raw=$a('attNewRate').value,rate=mode==='session'?0:Math.round(Number(raw)*100);
  if(!['session','monthly'].includes(mode)||mode!=='session'&&(!String(raw).trim()||!Number.isSafeInteger(rate)||rate<0||rate>100000000)){toast('Enter a valid attendance billing rate.');return false;}
  const sessions=[...$a('attNewSessions').querySelectorAll('input:checked')].map(e=>e.value).filter(id=>active().some(s=>s.id===id));
  if(!sessions.length&&mode==='session'){toast('Select at least one session.');return false;}
  const rawCredit=$a('attNewCredit').value,credit=String(rawCredit).trim()?Math.round(Number(rawCredit)*100):0;
  if(!Number.isSafeInteger(credit)||credit<0||credit>100000000){toast('Enter a valid Credit amount.');return false;}
  if(credit&&!creditReady(today().slice(0,7))){toast(creditNotice(today().slice(0,7)));sync();return false;}
  return mutate('settings',{['m:'+id]:{sessions,mode,rate}});
 }
 // Member save must succeed before storing money; never retry a successful deposit.
 function recordNewCredit(id,name){
  const raw=$a('attNewCredit').value,amount=String(raw).trim()?Math.round(Number(raw)*100):0;
  if(!amount)return true;
  const b=today().slice(0,7);
  if(!creditReady(b)||!Number.isSafeInteger(amount)||amount<0||amount>100000000)return false;
  const k='p:'+id+':initial_credit',prior=get(b,k);if(prior)return prior.amount===amount&&prior.name===name;
  return mutate(b,{[k]:{name,amount,date:today(),note:'Credit',payment_mode:$a('attNewCreditMode')?.value||'unspecified'}});

 }
 function settingUI(){
  const el=$a('attEnabled');if(!el)return;
  el.checked=enabled();el.disabled=!scope||!entry('settings')||!LIC.ok||loadBad;
  syncIndicator();
  const hasPending=!!scope&&pendingBuckets().length>0;
  $a('attPending').disabled=!hasPending||busy;$a('attDiscard').disabled=!hasPending||busy;
  $a('attDaily').textContent='Daily / '+label();$a('attFilterLabel').textContent='Attendance '+label();$a('attOptions').hidden=!enabled();$a('sessionPreview').innerHTML=enabled()?active().map(s=>'<span class="chip">'+esc(s.name)+' · '+money(s.price)+(s.time?' · '+esc(s.time):'')+'</span>').join(''):'';$a('attSettingsEditor').hidden=!settingsOpen||!enabled();
  newMemberUI();if(!settingsOpen||!enabled())return;
 }
 function editSettings(){
  settingsDraft=copy(cfgA());settingsOpen=true;
  $a('attZone').value=settingsDraft.timezone;$a('attTerminology').value=label();drawSettings();settingUI()
 }
 function drawSettings(){
  $a('attSessionEdit').innerHTML=settingsDraft.sessions.map((s,i)=>'<div class="att-session-edit"><label>Session name<input maxlength="60" data-att-setting="name" data-i="'+i+'" value="'+esc(s.name)+'"></label><label>Price (₹)<input type="number" min="0" max="1000000" step="0.01" data-att-setting="price" data-i="'+i+'" value="'+s.price/100+'"></label><label>Time (optional)<input maxlength="60" data-att-setting="time" data-i="'+i+'" value="'+esc(s.time)+'"></label><label class="att-check"><input type="checkbox" data-att-setting="active" data-i="'+i+'" '+(s.active?'checked':'')+'> Active</label></div>').join('');
 }
 function isMonthEnd(date){
  if(!dateOK(date))return false;
  const [year,m,d]=date.split('-').map(Number);
  return d===new Date(Date.UTC(year,m,0)).getUTCDate();
 }
 function drawMonthEndReminder(date=today()){
  const host=$a('attMonthEndReminder');if(!host)return;
  host.hidden=!enabled()||!isMonthEnd(date);
 }
 function openCurrentBills(){if(!enabled())return;month=today().slice(0,7);view='monthly';feeFilter='all';billingFilter='all';filter='all';search='';showTab('attendance')}
 function refresh(){
  drawMonthEndReminder();
  const picker=$a('memberAttPdfMonth');if(picker){picker.max=today().slice(0,7);if(!monthOK(picker.value)||picker.value>picker.max)picker.value=picker.max}
  settingUI();const t=$a('attTab');if(t)t.hidden=!enabled();
  if(tab==='attendance'&&!enabled())showTab('overview');
  if(tab==='attendance'&&enabled())draw();
  if(calendarMember&&$a('attCalendar').open)drawCalendar();
  drawPlanOverview();drawOverviewStats();drawReminders();
 }
 function viewState(){return {day,month,lastToday,view,search,filter,feeFilter,billingFilter,planMode,planCalc,reminderMode}}
 function restoreView(v){
  if(!enabled()||!v||typeof v!=='object')return;
  const t=today();
  if(dateOK(v.day)&&v.day<=t)day=v.day===v.lastToday?t:v.day;
  if(typeof v.month==='string'&&monthOK(v.month)&&v.month<=t.slice(0,7))month=typeof v.lastToday==='string'&&v.month===v.lastToday.slice(0,7)?t.slice(0,7):v.month;
  view=v.view==='monthly'?'monthly':'daily';search=typeof v.search==='string'?v.search.slice(0,200):'';
  filter=typeof v.filter==='string'?v.filter.slice(0,100):'all';feeFilter=['all','active','pending','inactive'].includes(v.feeFilter)?v.feeFilter:'all';
  billingFilter=['session','monthly'].includes(v.billingFilter)?v.billingFilter:'all';
  planMode=v.planMode==='attendance'?'attendance':'membership';planCalc=v.planCalc==='monthly'?'monthly':'daily';reminderMode=v.reminderMode==='attendance'?'attendance':'membership';
  lastToday=t;
 }
 function drawOverviewStats(){
  const on=enabled(),host=$a('overviewAttendance');if(!host)return;$a('overviewAttState').textContent='Attendance: '+(on?'On':'Off');const show=on&&planMode==='attendance';host.hidden=!show;$a('quickAttendance').hidden=!on;$a('tiles').hidden=show;$a('brief').hidden=show;$a('batchHeading').hidden=show;$a('sgrid').hidden=show;if(!show||tab!=='overview')return;
  const t=today(),b=t.slice(0,7),r=entry(b);$a('ovAttMembers').textContent=members.length;$a('ovAttLabel').textContent=label()+' today';
  const preview=previewState(b);const totals=currentDailySummary(t,r||preview.pending.size?preview.state:null);
  $a('ovAttSessions').textContent=totals?totals.sessions:'—';$a('ovAttCharges').textContent=totals?money(totals.charges):'—';
 }
 function reminderRows(b,state){
  const result=[],directory=new Map([...members,...(typeof removed!=='undefined'?removed:[])].map(m=>[String(m.id),m]));
  for(const [id,r] of monthIndex(state,openingCredit(b)))if(r.balance>0){const m=directory.get(id);result.push({name:r.bill?.name||m?.name||openingCredit(b)[id]?.name||'Member',phone:m?.phone||'',balance:r.balance,month:b})}
  return result.sort((a,b)=>b.balance-a.balance);
 }
 function drawReminders(){
  const sw=$a('reminderSwitch');if(!sw)return;const on=enabled();sw.hidden=!on;if(!on)reminderMode='membership';
  const att=on&&reminderMode==='attendance';$a('remMembership').setAttribute('aria-pressed',!att);$a('remAttendance').setAttribute('aria-pressed',att);
  $a('remMembershipView').hidden=att;$a('remAttendanceView').hidden=!att;if(!att||tab!=='reminders')return;
  const b=today().slice(0,7),r=entry(b),list=r&&creditReady(b)?reminderRows(b,r.state):[];$a('remAttMonth').textContent='Bill month: '+b;$a('remAttTotal').textContent=r&&!creditReady(b)?creditNotice(b):r?(notice.startsWith('Attendance not synced:')?'Last saved data · ':'')+'Outstanding balances: '+money(list.reduce((n,x)=>n+x.balance,0)):'Load this month from Google Drive.';
  $a('remAttList').innerHTML=list.length?list.map(x=>{
    const number=memberWhatsAppNumber(x.phone),msg='Hello '+x.name+', your '+(cfg.gym||'Management Dashboard')+' bill for '+b+' has an outstanding balance of '+money(x.balance)+'. Please arrange payment. Thank you.';
    return '<div><div><b>'+esc(x.name)+'</b><div class="note">'+money(x.balance)+'</div></div>'+(number?'<a class="btn sm pri" href="https://wa.me/'+number+'?text='+esc(encodeURIComponent(msg))+'" target="_blank" rel="noopener noreferrer">WhatsApp</a>':'<span class="note">Phone unavailable</span>')+'</div>';
  }).join(''):(r?'<p class="note">No outstanding attendance balances for this month.</p>':'');
 }
 
 function billStatus(m,period,currentIds){
  return !currentIds.has(String(m.id))?'inactive':(m.billingType==='attendance'?memberStatus(m,period):st(m)).k==='pending'?'pending':'active';
 }
 function summarizeVisibleBills(rows){
  return rows.reduce((a,{s,status})=>{a.charges+=s.charges;a.paid+=s.paid;a.balance+=s.balance;a.credit+=s.credit;a.opening+=s.opening;a[status]++;return a},{charges:0,paid:0,balance:0,credit:0,opening:0,active:0,pending:0,inactive:0});
 }
 let searchHome=null;
 function searchBox(){return $a('attSearch').parentElement}
 function restoreSearch(){
  const box=searchBox();if(!searchHome){return}
  if(box.parentNode!==searchHome.parent)searchHome.parent.insertBefore(box,searchHome.next);
 }
 function monthlyShell(){
  const body=$a('attBody'),box=searchBox();
  if(!searchHome)searchHome={parent:box.parentNode,next:box.nextSibling};
  if(!$a('attMonthlyShell')){
   body.innerHTML='<div id="attMonthlyShell"><div id="attMonthlyHead"></div><div id="attMonthlySearch" class="att-toolbar att-member-filters" style="grid-template-columns:1fr"></div><div id="attMonthlyRows"></div></div>';
   $a('attMonthlySearch').appendChild(box);
  }
  return {head:$a('attMonthlyHead'),rows:$a('attMonthlyRows')};
 }
 function skipLocked(id,sid,date){
  const d=window.OwnerSkipData;if(!d)return date===today();
  return (d.notices||[]).some(n=>String(n.legacy_id)===String(id)&&n.day===date&&JSON.parse(n.sessions_json).includes(sid))||(d.waits||[]).some(n=>String(n.legacy_id)===String(id)&&n.day===date&&n.session===sid&&n.until_at>Date.now()/1000);
 }
 function draw(){if($a('absenceMessages'))$a('absenceMessages').hidden=view!=='daily';

  dateInit();const b=day.slice(0,7),preview=previewState(b),state=preview.state,ready=!!entry(b);
  $a('attDate').value=day;$a('attDate').max=today();$a('attMonth').value=month;$a('attMonth').max=today().slice(0,7);
  $a('attDateWrap').hidden=view!=='daily';$a('attMonthWrap').hidden=view!=='monthly';
  $a('attDaily').setAttribute('aria-pressed',view==='daily');$a('attMonthly').setAttribute('aria-pressed',view==='monthly');
  $a('attSummary').hidden=view!=='daily';$a('attSaveWrap').hidden=view!=='daily';$a('attMonthlyPdfWrap').hidden=view!=='monthly'||!entry(month);monthlyPdfAvailable=false;$a('attMonthlyPdf').disabled=true;
  syncIndicator();$a('attDailyHint').hidden=view!=='daily';$a('attDailyHint').textContent=preview.pending.size?'New member marks are saved in the portal and syncing to Drive. Checked pending sessions are read-only until imported.':'Fixed monthly charges appear on the monthly bill, not in daily charges.';
  if($a('attSearch').value!==search)$a('attSearch').value=search;
  const periodState=view==='monthly'?current(month):state,all=[...active()];
  for(const [k,r] of Object.entries(periodState))if(k.startsWith('d:')&&(view==='monthly'||k.endsWith(':'+day))&&r.sessions)for(const s of r.sessions)if(!all.some(x=>x.id===s.id))all.push(s);
  $a('attFilterWrap').hidden=false;
  const options='<option value="all">All '+esc(label())+'</option>'+all.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>').join('');
  if($a('attFilter').dataset.options!==options){$a('attFilter').innerHTML=options;$a('attFilter').dataset.options=options}
  if(!all.some(s=>s.id===filter))filter='all';$a('attFilter').value=filter;
  const inactiveOption=$a('attInactiveOption');inactiveOption.hidden=view!=='monthly';inactiveOption.disabled=view!=='monthly';
  if(view==='daily'&&feeFilter==='inactive')feeFilter='all';
  $a('attFeeFilter').value=feeFilter;$a('attBillingFilter').value=billingFilter;
  const totals=currentDailySummary(day,ready||preview.pending.size?state:null,billingFilter);
  $a('attMemberCount').textContent=billingFilter==='all'?members.length:members.filter(m=>eligible(m)&&matchesBillingMode(m.id,state,billingFilter)).length;
  $a('attMealCount').nextElementSibling.textContent=day===today()?label()+' today':label();
  $a('attMealCount').textContent=totals?totals.sessions:'—';
  $a('attDailyCharge').textContent=totals?money(totals.charges):'—';
  const currentIds=new Set(members.map(m=>String(m.id))),historicalMatches=new Set();
  if(filter!=='all')for(const [k,r] of Object.entries(periodState))if(k.startsWith('d:')&&(view==='monthly'||k.endsWith(':'+day))&&r.sessions.some(x=>x.id===filter))historicalMatches.add(k.split(':')[1]);
  const found=m=>{
   const isCurrent=currentIds.has(String(m.id));
   if(!matchesBillingMode(m.id,periodState,billingFilter))return false;
   if(search&&!String(m.name||'').toLowerCase().includes(search.toLowerCase())&&!String(m.phone||'').includes(search))return false;
   if(feeFilter==='inactive'){if(isCurrent)return false;}else if(!isCurrent||(feeFilter!=='all'&&(m.billingType==='attendance'?memberStatus(m,view==='monthly'?month:b):st(m)).k!==feeFilter))return false;
   if(filter==='all')return true;
   if(isCurrent&&assignment(m.id).sessions.includes(filter))return true;
   return historicalMatches.has(String(m.id));
  };
  if(view==='daily'){
   if(!ready&&!preview.pending.size){restoreSearch();$a('attBody').innerHTML='<p class="note">Load this day online before recording attendance.</p>';return}
   const list=members.filter(m=>eligible(m)&&found(m)),dailyIndex=monthIndex(current(b),openingCredit(b));
   restoreSearch();$a('attBody').innerHTML=list.length?list.map(m=>{
    const a=assignment(m.id),r=state[rowKey(m.id,day)]||{sessions:[]},ss=all.filter(s=>(a.sessions.includes(s.id)&&s.active)||r.sessions.some(x=>x.id===s.id)).filter(s=>filter==='all'||s.id===filter);
    if(filter!=='all'&&!ss.length)return '';
    return '<div class="att-member"><div><b>'+esc(m.name)+'</b><div class="note">'+esc(m.phone)+' · '+esc(modeName(getBill(b,m.id)?.mode||a.mode))+'</div>'+(isDemo(m)?'':'<div class="note">'+(creditReady(b)?esc(creditText(dailyIndex.get(String(m.id))||emptyStats())):esc(creditNotice(b)))+'</div>')+'</div><div class="att-checks">'+(ss.length?ss.map(s=>{
     const checked=r.sessions.find(x=>x.id===s.id),provisional=preview.pending.has(rowKey(m.id,day)+'|'+s.id);return '<label class="att-check"><input type="checkbox" data-att-mark="'+esc(m.id)+'" data-session="'+esc(s.id)+'" '+(checked?'checked':'')+(isDemo(m)||loadBad||provisional||!ready||skipLocked(m.id,s.id,day)?' disabled':'')+'> <span>'+esc(checked?.name||s.name)+' <small>'+money(checked?.price??s.price)+(s.time?' · '+esc(s.time):'')+(provisional?' · saved, syncing':'')+'</small></span></label>';
    }).join(''):'<span class="note">No assigned sessions</span>')+'</div><div class="att-member-foot"><b>'+money(dailyCost(b,m.id,r))+'</b><button class="btn sm" data-att-assign="'+m.id+'">Assign</button><button class="btn sm" data-att-cal="'+m.id+'">Calendar</button></div></div>'
   }).join(''):'<p class="note">No members match.</p>';
  }else{
   if(!entry(month)){restoreSearch();$a('attBody').innerHTML='<p class="note">Load this month online to see bills.</p>';return}
   const monthRecords=current(month),people=new Map(members.filter(eligible).map(m=>[String(m.id),m]));
   for(const [k,v] of Object.entries(monthRecords))if(/^b:|^d:|^p:/.test(k)){const id=k.split(':')[1];if(!people.has(id))people.set(id,members.find(m=>String(m.id)===id)||(typeof removed!=='undefined'?removed:[]).find(m=>String(m.id)===id)||{id,name:v.name,phone:''})}
   for(const [id,v] of Object.entries(openingCredit(month)))if(!people.has(id))people.set(id,members.find(m=>String(m.id)===id)||(typeof removed!=='undefined'?removed:[]).find(m=>String(m.id)===id)||{id,name:v.name,phone:''});
   const list=[...people.values()].filter(found);
   const index=monthIndex(monthRecords,openingCredit(month)),rows=list.map(m=>({m,s:index.get(String(m.id))||emptyStats(),status:billStatus(m,month,currentIds)}));
   const reportMonth=month,reportPeople=rows.map(x=>x.m);monthlyPdfAvailable=rows.length>0&&creditReady(month);$a('attMonthlyPdf').disabled=reportBusy||!monthlyPdfAvailable;
   $a('attMonthlyPdf').onclick=()=>exportAttendanceList(reportMonth,reportPeople);
   const totalSummary=summarizeVisibleBills(rows),totals=[totalSummary.charges,totalSummary.paid,totalSummary.balance],verified=creditReady(month);
   // One accessible table: the mobile stylesheet presents each row as a compact card.
   const color=n=>n>0?'att-money-due':'att-money-clear';
   const total=(label,n,cls='')=>'<div class="att-total"><div class="note">'+label+'</div><strong class="'+cls+'">'+(n===null?'—':money(n))+'</strong></div>';
   const cell=(label,value,cls='')=>'<td role="cell" class="'+cls+'"><span aria-hidden="true" class="att-cell-label">'+label+'</span>'+value+'</td>';
   const statusCard=(key,title)=>'<button type="button" class="btn" data-att-status="'+key+'" aria-pressed="'+(feeFilter===key)+'"><span>'+title+'</span><strong>'+totalSummary[key]+'</strong></button>';
   const head='<div class="att-totals">'+total('Total charges',totals[0])+total('Received',totals[1],'att-money-clear')+total(verified?'Pending':'Pending (estimate)',totals[2],color(totals[2]))+total(verified?'Credit':'Credit (estimate)',totalSummary.credit,'att-money-clear')+'</div><div class="att-status-totals">'+statusCard('active','Active members')+statusCard('pending','Pending members')+'</div><p class="note">Totals and counts match the displayed members and their full bills for this month.'+(!verified?' Pending and Credit are estimates from saved records; balances may be missing or outdated. '+esc(creditNotice(month)):'')+''+(feeFilter==='inactive'?' Inactive members: '+totalSummary.inactive+'.':' Inactive history is available in the status filter.')+'</p>';
   const table='<div class="att-bills-scroll"><table class="att-bills" role="table" aria-label="Monthly attendance bills"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Member</th><th scope="col" role="columnheader">Days</th><th scope="col" role="columnheader">'+esc(label())+'</th><th scope="col" role="columnheader">Charges</th><th scope="col" role="columnheader">Received</th><th scope="col" role="columnheader">'+(verified?'Pending':'Pending (estimate)')+'</th><th scope="col" role="columnheader">'+(verified?'Credit':'Credit (estimate)')+'</th><th scope="col" role="columnheader">Actions</th></tr></thead><tbody role="rowgroup">'+rows.map(({m,s,status:memberState})=>{
    const id=esc(m.id),mode=esc(modeName(s.bill?.mode||assignment(m.id).mode)),status=memberState==='inactive'?'Inactive member':memberState==='pending'?'Pending fees':'Active';
    const canCredit=currentIds.has(String(m.id))&&eligible(m)&&!isDemo(m),hasRecord=!!s.bill||s.paid>0||s.opening!==0;
    const chat=verified?billChatUrl({phone:m.phone,name:s.bill?.name||m.name,businessName:cfg.gym,month,charges:s.charges,paid:s.paid,balance:s.balance,opening:s.opening,credit:s.credit}):'';
    const wa=chat?'<a class="btn sm" data-att-whatsapp="'+id+'" href="'+esc(chat)+'" target="_blank" rel="noopener noreferrer">WhatsApp</a>':'<button type="button" class="btn sm" data-att-whatsapp="'+id+'">WhatsApp</button>';
    const action='<div class="acts">'+(hasRecord?'<button type="button" class="btn sm pri" data-att-pay="'+id+'">Record payment</button><button type="button" class="btn sm" data-att-invoice="'+id+'">Download bill PDF</button>'+wa:'' )+(!s.bill&&canCredit?'<button type="button" class="btn sm" data-att-bill="'+id+'">Create bill</button>':'')+(canCredit&&month===today().slice(0,7)?'<button type="button" class="btn sm" data-att-credit="'+id+'">Add credit</button>':'')+'<button type="button" class="btn sm" data-att-cal="'+id+'">Calendar</button></div>';
    return '<tr role="row"><td class="att-bill-name" role="cell"><b>'+esc(m.name)+'</b><div class="note">'+mode+(m.phone?' · '+esc(m.phone):'')+ ' · '+status+'</div>'+'</td>'+cell('Days attended',s.days)+cell(esc(label()),s.sessions)+cell('Charges',money(s.charges))+cell('Received',money(s.paid),'att-money-clear')+cell(verified?'Pending':'Pending (estimate)',money(s.balance),'att-bill-balance '+color(s.balance))+cell(verified?'Credit':'Credit (estimate)',money(s.credit),'att-money-clear')+'<td class="att-bill-actions" role="cell">'+action+'</td></tr>';
   }).join('')+'</tbody></table></div>';
   const shell=monthlyShell();shell.head.innerHTML=head;shell.rows.innerHTML=rows.length?table:'<p class="note att-empty">No members match your search.</p>';
  }
 }
 function snapshot(m){const a=assignment(m.id);return {name:m.name,mode:a.mode,rate:a.rate}}
 async function mark(id,sid,checked){
  if(checked){try{const token=localStorage.getItem('management-owner-session')||sessionStorage.getItem('management-owner-session');const response=await fetch(MANAGEMENT_WORKER_URL+'/api/notices',{headers:{authorization:'Bearer '+token},cache:'no-store'});if(!response.ok)throw Error('Cannot verify skip status.');window.OwnerSkipData=await response.json();if(skipLocked(id,sid,day)){toast('Skip is locked or waiting. Owner must release it, then wait five minutes.');draw();return}}catch(e){toast(e.message);draw();return}}

  const m=members.find(x=>String(x.id)===id);if(!m||!eligible(m)||isDemo(m)||!dateOK(day)||day>today())return;
  const b=day.slice(0,7),key=rowKey(id,day),r=copy(get(b,key)||{name:m.name,sessions:[]});
  const session=active().find(s=>s.id===sid);
  if(checked){if(!session||!assignment(id).sessions.includes(sid)||r.sessions.some(s=>s.id===sid))return;r.sessions.push({id:sid,name:session.name,price:session.price});if(Array.isArray(r.portalRemoved))r.portalRemoved=r.portalRemoved.filter(x=>x!==sid);if(r.portalRemovedGen)delete r.portalRemovedGen[sid]}
  else {if(!r.sessions.some(s=>s.id===sid))return;if(!confirm('Remove this checked session from '+m.name+' on '+day+'?')){draw();return}try{await OwnerPortal.removeMark(id,day,sid,Number(r.portalGenerations?.[sid]||0))}catch(e){toast('Removal not saved: '+e.message);draw();return}r.sessions=r.sessions.filter(s=>s.id!==sid);if(day===today()){r.portalRemoved=[...new Set([...(r.portalRemoved||[]),sid])];r.portalRemovedGen={...(r.portalRemovedGen||{}),[sid]:r.portalGenerations?.[sid]||0};}}
  const values={};if(!getBill(b,id)&&r.sessions.length)values[billKey(id)]=snapshot(m);values[key]=r;
  if(!mutate(b,values))draw();
 }
 // Portal bridge: uses the existing mutation queue, snapshots and conflict checks.
 function portalProfile(m){
  if(!enabled()||!m||!eligible(m)||isDemo(m))return null;
  const a=assignment(m.id),sessions=active().filter(x=>a.sessions.includes(x.id));
  return {id:String(m.id),name:m.name,phone:memberWhatsAppNumber(m.phone).slice(2),
   sessions:sessions.map(x=>({id:x.id,name:x.name,price:x.price})),mode:a.mode,rate:a.rate,
   policy:sha256(JSON.stringify([cfgA().timezone,a.mode,a.rate,sessions.map(x=>[x.id,x.name,x.price])]))};
 }
 // Read-only snapshots computed from the same verified Drive buckets as owner bills.
 function portalReports(bundle,ids){
  if(!bundle?.attendance?.buckets||!enabled())throw Error('Attendance data unavailable.');
  const buckets=bundle.attendance.buckets,now=today().slice(0,7),months=[now];
  let [year,num]=now.split('-').map(Number);
  for(let i=1;i<12;i++){const d=new Date(Date.UTC(year,num-1-i,1));months.push(d.toISOString().slice(0,7));}
  const allowed=new Set(ids.map(String)),reports=new Map();
  for(const m of members){const id=String(m.id),p=portalProfile(m);if(allowed.has(id)&&p)reports.set(id,{id,phone:p.phone,since:dateOK(m.start)?m.start:'',bills:[],history:[],removedToday:[],removedGenerations:{},correctionDate:today()});}
  for(const b of months){
   const record=buckets[b],stats=monthIndex(record?.state||{},ledgerOpening(buckets,b));
   if(b===now)for(const [id,r] of reports){const row=record?.state?.[rowKey(id,today())];r.removedToday=(row?.portalRemoved||[]).filter(x=>!row.sessions.some(s=>s.id===x));r.removedGenerations=Object.fromEntries(r.removedToday.map(x=>[x,row.portalRemovedGen?.[x]||0]));}
   for(const [id,r] of reports){
    const v=stats.get(id)||emptyStats();
    const member=[...members,...(typeof removed!=='undefined'?removed:[])].find(m=>String(m.id)===id);
    const invoice={sessionLabel:label(),businessName:String(bundle.dashboard?.cfg?.gym||'Management Dashboard'),brand:bundle.dashboard?.cfg?.color||'#ff5a1f',generated:today(),name:v.bill?.name||member?.name||'Member',phone:member?.phone||r.phone||'',month:b,mode:modeName(v.bill?.mode),days:v.days,meals:v.sessions,charges:v.charges,paid:v.paid,balance:v.balance,opening:v.opening,credit:v.credit,
    daily:v.rows.map(([k,row])=>({date:k.split(':')[2],sessions:row.sessions.map(x=>x.name+' '+money(x.price)).join(', '),charge:v.bill?.mode==='monthly'?0:v.bill?.mode==='day'?v.bill.rate:row.sessions.reduce((n,x)=>n+x.price,0)})).sort((a,b)=>a.date.localeCompare(b.date)),
    payments:Object.entries(record?.state||{}).filter(([k])=>k.startsWith('p:'+id+':')).map(([,p])=>({date:p.date||'',amount:p.amount,credit:p.note==='Credit',payment_mode:p.payment_mode||'unspecified'})).sort((a,b)=>a.date.localeCompare(b.date))};
    r.bills.push({invoice,month:b,mode:v.bill?.mode||'none',rate:v.bill?.rate||0,charges:v.charges,paid:v.paid,opening:v.opening,balance:v.balance,credit:v.credit,days:v.days,sessions:v.sessions,paymentModes:v.paymentModes||{cash:0,online:0,unspecified:v.paid}});
    for(const [key,row] of v.rows)for(const x of row.sessions)r.history.push({date:key.split(':')[2],session:String(x.id),name:String(x.name),price:x.price});
   }
  }
  return [...reports.values()].map(r=>{
   const current=r.history.filter(x=>x.date.startsWith(now)),older=r.history.filter(x=>!x.date.startsWith(now)).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,120);
   const result={...r,completeCurrentMonth:now,history:[...current,...older]};
   while(result.history.length>current.length&&JSON.stringify(result).length>58000)result.history.pop();
   // Keep newest detailed invoices within the existing safe report limit.
   for(const bill of [...result.bills].sort((a,b)=>a.month.localeCompare(b.month))){if(JSON.stringify(result).length<=58000)break;delete bill.invoice}
   return result;
  });
 }
 async function portalImport(items){
  if(busy||reportBusy||loadBad||!enabled())throw Error('Attendance is busy or disabled. Retry when Drive is ready.');
  const conn=connection(),start=scope,acked=[],blocked=[];if(!conn)throw Error('Connect Drive first.');
  busy=true;
  try{
   await syncBucket('settings',conn,start);
   if(start!==scope||!enabled())throw Error('Attendance scope changed.');
   const groups=new Map();
   for(const e of items){if(!dateOK(e.date)||e.date>today()){blocked.push(e.key);continue;}const b=e.date.slice(0,7);if(!groups.has(b))groups.set(b,[]);groups.get(b).push(e)}
   for(const [b,events] of groups){
    if(start!==scope||!connection()||!LIC.ok)throw Error('Customer changed.');
    await syncBucket(b,conn,start);
    if(start!==scope)throw Error('Customer changed.');
    const changes={},verify=[];
    for(const e of events){
     const m=members.find(x=>String(x.id)===e.id),p=portalProfile(m),k=rowKey(e.id,e.date);
     const prior=changes[k]||get(b,k);
     const removed=prior?.portalRemoved?.includes(e.session),gen=Number(e.generation)||0;
     if(prior?.sessions.some(x=>x.id===e.session)){if(gen>(prior.portalGenerations?.[e.session]||0)){const row=copy(prior);row.portalGenerations={...(row.portalGenerations||{}),[e.session]:gen};changes[k]=row;}verify.push(e);continue;}
     if(removed&&(!e.reopened||gen<=(prior.portalRemovedGen?.[e.session]||0))){verify.push(e);continue;}
     const session=active().find(x=>x.id===e.session);
     if(!p||!session||!p.sessions.some(x=>x.id===session.id)||p.policy!==e.policy){blocked.push(e.key);continue;}
     const row=copy(prior||{name:m.name,sessions:[]});
     row.sessions.push({id:session.id,name:session.name,price:Number.isSafeInteger(e.amount)?e.amount:session.price});row.portalGenerations={...(row.portalGenerations||{}),[e.session]:gen};if(removed){row.portalRemoved=row.portalRemoved.filter(x=>x!==e.session);if(row.portalRemovedGen)delete row.portalRemovedGen[e.session];}changes[k]=row;
     if(!getBill(b,e.id)&&!changes[billKey(e.id)])changes[billKey(e.id)]=snapshot(m);
     verify.push(e);
    }
    if(Object.keys(changes).length&&!mutate(b,changes))throw Error('Local attendance save failed. Event remains pending.');
    await syncBucket(b,conn,start);
    if(start!==scope)throw Error('Customer changed.');
    if(read(b)?.queue.length)throw Error('Drive confirmation missing. Retry safely.');
    const remote=await call('read',{bucket:b},conn);
    if(start!==scope)throw Error('Customer changed.');
    for(const e of verify){if(remote.state?.[rowKey(e.id,e.date)]?.sessions.some(x=>x.id===e.session)||remote.state?.[rowKey(e.id,e.date)]?.portalRemoved?.includes(e.session))acked.push(e.key);else throw Error('Drive confirmation missing. Retry safely.')}
    if(!read(b)?.queue.length)write(b,{state:remote.state,queue:[],creditVersion:remote.creditVersion,openingCredit:remote.openingCredit||{}});
   }
   return {acked,blocked};
  }finally{busy=false;refresh();}
 }
 function openAssign(id){
  const m=members.find(x=>String(x.id)===id);if(!m||!eligible(m))return;
  assignMember=id;const a=assignment(id);$a('attAssignTitle').textContent='Attendance setup · '+m.name;
  $a('assignSessionLabel').textContent='Assigned '+label();$a('attAssignSessions').innerHTML=active().map(s=>'<label class="att-check"><input type="checkbox" value="'+esc(s.id)+'" '+(a.sessions.includes(s.id)?'checked':'')+'> '+esc(s.name)+'</label>').join('');
  $a('attMode').innerHTML='<option value="session">Per Day</option><option value="monthly">Fixed Monthly</option>'+(a.mode==='day'?'<option value="day">Keep existing legacy daily rate</option>':'');
  $a('attMode').value=a.mode;$a('attRate').value=a.rate/100;assignmentModeUI(false);$a('attAssign').showModal();
 }
 function assignmentModeUI(changed){
  const mode=$a('attMode').value,a=assignment(assignMember);
  $a('attAssignRateWrap').hidden=mode==='session';
  $a('attLegacyNote').hidden=a.mode!=='day';
  $a('attAssignRateLabel').textContent=mode==='day'?'Existing daily rate (₹)':'Monthly rate (₹)';
  $a('attRate').disabled=mode==='day';
  if(changed){if(mode==='day')$a('attRate').value=a.rate/100;else if(mode==='session')$a('attRate').value='0';else $a('attRate').value=a.mode==='monthly'?a.rate/100:'';}
 }
 function saveAssignment(){
  if(!assignMember||!members.some(m=>String(m.id)===String(assignMember)&&eligible(m)))return;
  const mode=$a('attMode').value,prior=assignment(assignMember),raw=$a('attRate').value;
  if(!['session','monthly'].includes(mode)&&!(mode==='day'&&prior.mode==='day')){toast('Choose Per Day or Fixed Monthly.');return;}
  const rate=mode==='session'?0:mode==='day'?prior.rate:Math.round(Number(raw)*100);
  if(mode==='monthly'&&(!String(raw).trim()||!Number.isSafeInteger(rate)||rate<0||rate>100000000)){toast('Enter a valid monthly rate.');return;}
  const v={sessions:[...$a('attAssignSessions').querySelectorAll('input:checked')].map(x=>x.value),mode,rate};
  if(mutate('settings',{['m:'+assignMember]:v}))$a('attAssign').close();
 }
 function openCalendar(id){
  calendarMember=id;calendarMonth=view==='monthly'&&tab==='attendance'?month:day.slice(0,7)||today().slice(0,7);calendarDay='';
  $a('attCalendar').showModal();drawCalendar();sync()
 }
 function drawCalendar(){
  if(!calendarMember)return;const id=calendarMember,b=calendarMonth,preview=previewState(b),st=preview.state,stats=monthIndex(st,openingCredit(b)).get(String(id))||emptyStats();
  const name=members.find(m=>String(m.id)===id)?.name||st[billKey(id)]?.name||'Member';
  $a('attCalTitle').textContent=name+' · Attendance calendar';$a('attCalMonth').value=b;$a('attCalMonth').max=today().slice(0,7);
  $a('attCalStats').innerHTML='<span>Attendance Days<strong>'+stats.days+'</strong></span><span>Total '+esc(label())+'<strong>'+stats.sessions+'</strong></span><span>Charges<strong>'+money(stats.charges)+'</strong></span>';
  if(!entry(b)&&!Object.keys(st).length){$a('attCalGrid').innerHTML='Load this month online.';return}
  const [y,m]=b.split('-').map(Number),start=new Date(Date.UTC(y,m-1,1)).getUTCDay(),n=new Date(Date.UTC(y,m,0)).getUTCDate();
  $a('attCalGrid').innerHTML=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=>'<span class="note">'+d+'</span>').join('')+'<span></span>'.repeat(start)+Array.from({length:n},(_,i)=>{
   const d=b+'-'+String(i+1).padStart(2,'0'),r=st[rowKey(id,d)],count=r?.sessions.length||0;
   return '<button type="button" class="att-cal-day" data-att-day="'+d+'" aria-label="'+d+', '+count+' sessions" '+(calendarDay===d?'aria-current="date"':'')+'>'+String(i+1)+'<span class="att-ticks">'+('✓'.repeat(Math.min(3,count)))+(count>3?'+'+(count-3):'')+'</span></button>'
  }).join('');
  const detail=calendarDay?st[rowKey(id,calendarDay)]:null;
  $a('attCalDetail').innerHTML=calendarDay?'<b>'+esc(calendarDay)+'</b>'+(!detail?.sessions.length?'<p class="note">No checked sessions.</p>':detail.sessions.map(s=>'<div>'+esc(s.name)+' · '+money(s.price)+(preview.pending.has(rowKey(id,calendarDay)+'|'+s.id)?' · saved, syncing':'')+'</div>').join('')+'<p><b>Billed that day: '+money(dailyCost(b,id,detail))+'</b></p>'+(stats.bill?.mode==='monthly'?'<p class="note">Included in fixed monthly bill.</p>':'')):'<p class="note">Select a date to see sessions and charges.</p>';
 }
 function pay(id,asCredit=false){
  if(!creditReady(month)){toast(creditNotice(month));sync();return}
  const bill=getBill(month,id),m=members.find(x=>String(x.id)===String(id)),opening=openingCredit(month)[id];
  if(asCredit&&(!m||!eligible(m)||isDemo(m)||month!==today().slice(0,7)))return;
  const name=bill?.name||m?.name||opening?.name||Object.entries(current(month)).find(([k])=>k.startsWith('p:'+id+':'))?.[1]?.name;if(!name)return;
  paymentTarget={id,month,scope,tx:uid(),name,asCredit};$a('attPaymentTitle').textContent=(asCredit?'Add credit':'Record payment')+' · '+name;
  $a('attPaymentSummary').textContent='Month: '+month+' · '+creditText(monthlyStats(month,id));
  $a('attPaymentAmount').value='';$a('attPaymentMode').value='cash';$a('attPaymentSave').disabled=false;$a('attPayment').showModal();
  if(typeof $a('attPaymentAmount').focus==='function')$a('attPaymentAmount').focus();
 }
 function savePayment(e){
  e?.preventDefault();const t=paymentTarget;if(!t||t.scope!==scope||!enabled())return;
  const raw=$a('attPaymentAmount').value,amount=Math.round(Number(raw)*100);
  if(!creditReady(t.month)||!String(raw).trim()||!Number.isSafeInteger(amount)||amount<=0||amount>100000000){toast('Enter a valid positive amount.');return}
  const btn=$a('attPaymentSave');btn.disabled=true;
  if(mutate(t.month,{['p:'+t.id+':'+t.tx]:{name:t.name,amount,date:today(),note:t.asCredit?'Credit':'',payment_mode:$a('attPaymentMode').value}})){
   paymentTarget=null;$a('attPayment').close();toast((t.asCredit?'Credit recorded: ':'Payment recorded: ')+money(amount));
  }else btn.disabled=false;
 }
 function invoiceData(id){
  const s=monthlyStats(month,id),b=s.bill;if(!b&&!s.paid&&!s.opening)return null;
  const m=[...members,...(typeof removed!=='undefined'?removed:[])].find(x=>String(x.id)===String(id));
  const daily=s.rows.map(([k,r])=>({date:k.split(':')[2],sessions:r.sessions.map(x=>x.name+' '+money(x.price)).join(', '),charge:dailyCost(month,id,r)})).sort((a,b)=>a.date.localeCompare(b.date));
  const payments=Object.entries(current(month)).filter(([k])=>k.startsWith('p:'+id+':')).map(([k,v])=>({date:v.date,amount:v.amount,credit:v.note==='Credit',payment_mode:v.payment_mode||'unspecified'})).sort((a,b)=>a.date.localeCompare(b.date));
  return {sessionLabel:label(),businessName:String(cfg.gym||'').trim()||'Management Dashboard',brand:/^#[0-9a-f]{6}$/i.test(cfg.color||'')?cfg.color:'#ff5a1f',generated:today(),name:b?.name||m?.name||openingCredit(month)[id]?.name||Object.entries(current(month)).find(([k])=>k.startsWith('p:'+id+':'))?.[1]?.name||'Member',phone:m?.phone||'',month,mode:b?modeName(b.mode):'Not billed',days:s.days,meals:s.sessions,charges:s.charges,paid:s.paid,balance:s.balance,opening:s.opening,credit:s.credit,daily,payments};
 }
 function billTitle(d){return (String(d.businessName||'').trim()||'Management Dashboard')+' Bill';}
 function billFileName(d){
  const safe=t=>String(t).trim().replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').replace(/\s+/g,' ').replace(/[. ]+$/,'').slice(0,80);
  return (safe(d.name)||'Member')+' - '+(safe(billTitle(d))||'Management Dashboard Bill')+' - '+d.month+'.pdf';
 }
 function invoicePDF(d){
  const W=1190,H=1684,M=64,BOTTOM=H-104,FONT='"Segoe UI",Roboto,Arial,"Noto Sans Devanagari",sans-serif',BRAND=d.brand||'#ff5a1f';
  const pages=[];let cv,c,y;
  function text(v,x,yy,size=26,weight=400,color='#172033',align='left'){c.font=weight+' '+size+'px '+FONT;c.fillStyle=color;c.textAlign=align;c.textBaseline='top';c.fillText(String(v),x,yy)}
  function wrap(v,width,size=25,weight=400){c.font=weight+' '+size+'px '+FONT;const out=[];let line='';for(let word of String(v||'—').split(/\s+/)){if(!word)continue;if(line&&c.measureText(line+' '+word).width>width){out.push(line);line=''}while(c.measureText(word).width>width){let n=1;while(n<word.length&&c.measureText(word.slice(0,n+1)).width<=width)n++;out.push(word.slice(0,n));word=word.slice(n)}line+=(line?' ':'')+word}if(line)out.push(line);return out.length?out:['—']}
  function header(){
   cv=document.createElement('canvas');cv.width=W;cv.height=H;c=cv.getContext('2d');if(!c)throw Error('PDF canvas unavailable');pages.push(cv);
   c.fillStyle='#fff';c.fillRect(0,0,W,H);c.fillStyle=BRAND;c.fillRect(0,0,W,16);
   text(d.businessName,M,54,38,800);text('MONTHLY ATTENDANCE INVOICE',M,104,22,700,'#64748b');
   text('Bill month',W-M,55,20,500,'#64748b','right');text(d.month,W-M,82,30,800,'#172033','right');
   c.fillStyle='#f4f6f9';c.fillRect(M,154,W-2*M,112);
   text('MEMBER',M+22,174,18,700,'#64748b');text(d.name,M+22,202,29,800);
   text('PHONE',M+430,174,18,700,'#64748b');text(d.phone||'—',M+430,204,25,600);
   text('BILLING MODE',M+760,174,18,700,'#64748b');text(d.mode,M+760,204,25,600);
   y=300;
  }
  function room(h){if(y+h>BOTTOM)header()}
  function heading(v){room(62);text(v,M,y,27,800);y+=42;c.fillStyle=BRAND;c.fillRect(M,y,W-2*M,3);y+=16}
  function cards(){
   const gap=14,w=(W-2*M-gap*3)/4,data=[['TOTAL BILL',money(d.charges),'#172033'],['RECEIVED',money(d.paid),'#13744a'],['PENDING',money(d.balance),d.balance?'#b32624':'#13744a'],['CREDIT',money(d.credit||0),'#13744a']];
   for(let i=0;i<data.length;i++){const x=M+i*(w+gap);c.fillStyle='#f4f6f9';c.fillRect(x,y,w,105);text(data[i][0],x+16,y+16,17,700,'#64748b');text(data[i][1],x+16,y+49,27,800,data[i][2])}y+=126;
   text('Attendance days: '+d.days,M,y,22,600,'#475569');text((d.sessionLabel||'Sessions')+': '+d.meals,M+330,y,22,600,'#475569');y+=50;
  }
  function tableHead(cols){c.fillStyle='#e9edf3';c.fillRect(M,y,W-2*M,48);let x=M;for(const [label,w,align] of cols){text(label,align==='right'?x+w-12:x+12,y+13,20,700,'#172033',align||'left');x+=w}y+=48}
  function tableRow(cols,values,index){const lineSets=values.map((v,i)=>wrap(v,cols[i][1]-24,22,i===0?600:400)),h=Math.max(52,Math.max(...lineSets.map(a=>a.length))*27+18);room(h+50);if(y<330)tableHead(cols);c.fillStyle=index%2?'#f8fafc':'#fff';c.fillRect(M,y,W-2*M,h);let x=M;for(let i=0;i<cols.length;i++){const align=cols[i][2]||'left';for(let j=0;j<lineSets[i].length;j++)text(lineSets[i][j],align==='right'?x+cols[i][1]-12:x+12,y+10+j*27,22,i===0?600:400,'#172033',align);x+=cols[i][1]}c.fillStyle='#dbe1e8';c.fillRect(M,y+h-1,W-2*M,1);y+=h}
  header();cards();
  heading('Attendance details');
  const activityCols=[['Date',190],['Sessions consumed',650],['Amount',222,'right']];tableHead(activityCols);
  if(!d.daily.length)tableRow(activityCols,['—','No checked sessions',money(0)],0);
  else d.daily.forEach((r,i)=>tableRow(activityCols,[r.date,r.sessions,d.mode==='Fixed Monthly'?'Included':money(r.charge)],i));
  y+=22;heading('Payment history');
  const paymentCols=[['Date',260],['Type',500],['Amount',302,'right']];tableHead(paymentCols);
  if(!d.payments.length)tableRow(paymentCols,['—','No payments recorded',money(0)],0);
  else d.payments.forEach((r,i)=>tableRow(paymentCols,[r.date,(r.credit?'Credit':'Payment')+' · '+(r.payment_mode==='cash'?'Cash':r.payment_mode==='online'?'Online':'Not recorded'),money(r.amount)],i));
  const bytes=pages.map((canvas,i)=>{const cc=canvas.getContext('2d');cc.fillStyle='#64748b';cc.font='20px '+FONT;cc.textBaseline='top';cc.textAlign='left';cc.fillText('Generated '+(d.generated||''),M,H-60);cc.textAlign='right';cc.fillText('Page '+(i+1)+' of '+pages.length,W-M,H-60);const binary=atob(canvas.toDataURL('image/jpeg',0.92).split(',')[1]);return Uint8Array.from(binary,ch=>ch.charCodeAt(0))});
  return pdfAssemble(bytes,W,H);
 }
 function attendanceListData(period,people,state,opening=openingCredit(period)){
  const index=monthIndex(state,opening),sessions=cfgA().sessions,activeSessions=active();
  return people.filter(m=>!isDemo(m)&&(eligible(m)||index.has(String(m.id)))).map(m=>{
   const stats=index.get(String(m.id))||emptyStats(),a=assignment(m.id);
   const historicalNames=[...new Set(stats.rows.flatMap(([,row])=>row.sessions.map(x=>x.name)))];
   const currentNames=activeSessions.filter(x=>a.sessions.includes(x.id)).map(x=>x.name);
   const selected=period===today().slice(0,7)?currentNames:historicalNames;
   const all=period===today().slice(0,7)&&activeSessions.length>1&&selected.length===activeSessions.length;
   const detail=all?'All '+label().toLowerCase():selected.join(', ');
   const mode=stats.bill?modeName(stats.bill.mode):period===today().slice(0,7)?modeName(a.mode)+' (unbilled)':'No bill';
   return {name:m.name,phone:m.phone||'—',mode:mode+(detail?' · '+detail:''),days:stats.days,sessions:stats.sessions,received:stats.paid,pending:stats.balance,opening:stats.opening,credit:stats.credit,charges:stats.charges};
  });
 }
 function attendanceListPDF(d){
  const W=1684,H=1190,M=56,BOTTOM=H-76,FONT='"Segoe UI",Roboto,Arial,"Noto Sans Devanagari",sans-serif',BRAND=d.brand||'#ff5a1f';
  const cols=[['Name',225],['Mobile',175],['Mode',250],['Attendance',205],['Credit',198],['Total bill',173],['Received',173],['Pending',173]];
  const totals=d.rows.reduce((a,r)=>{a.received+=r.received;a.pending+=r.pending;a.charges+=r.charges;return a},{received:0,pending:0,charges:0}),pages=[];let cv,c,y;
  function text(v,x,yy,size=25,weight=400,color='#172033',align='left'){c.font=weight+' '+size+'px '+FONT;c.fillStyle=color;c.textBaseline='top';c.textAlign=align;c.fillText(String(v),x,yy)}
  function wrap(v,w,size=24,weight=400){
   c.font=weight+' '+size+'px '+FONT;const out=[];let line='';
   for(let word of String(v).split(/\s+/)){if(!word)continue;if(line&&c.measureText(line+' '+word).width>w){out.push(line);line=''}while(c.measureText(word).width>w){let n=1;while(n<word.length&&c.measureText(word.slice(0,n+1)).width<=w)n++;out.push(word.slice(0,n));word=word.slice(n)}line+=(line?' ':'')+word}if(line)out.push(line);return out.length?out:['—'];
  }
  function page(){
   cv=document.createElement('canvas');cv.width=W;cv.height=H;c=cv.getContext('2d');if(!c)throw Error('PDF canvas unavailable');pages.push(cv);
   c.fillStyle='#fff';c.fillRect(0,0,W,H);c.fillStyle=BRAND;c.fillRect(0,0,W,12);
   let top=38;for(const l of wrap(d.business,W-2*M-330,36,700)){text(l,M,top,36,700);top+=42}
   text('MONTHLY ATTENDANCE REPORT',M,top+2,22,700,'#64748b');
   text('Bill month',W-M,42,18,500,'#64748b','right');text(d.month,W-M,68,29,800,'#172033','right');top+=45;
   const gap=12,w=(W-2*M-gap*3)/4,cards=[['MEMBERS',d.rows.length,'#172033'],['TOTAL BILL',money(totals.charges),'#172033'],['RECEIVED',money(totals.received),'#13744a'],['PENDING',money(totals.pending),totals.pending?'#b32624':'#13744a']];
   for(let i=0;i<cards.length;i++){const x=M+i*(w+gap);c.fillStyle='#f4f6f9';c.fillRect(x,top,w,76);text(cards[i][0],x+14,top+10,16,700,'#64748b');text(cards[i][1],x+14,top+35,24,800,cards[i][2])}top+=92;
   text(d.note||'Saved attendance records',M,top,18,400,'#64748b');top+=34;
   c.fillStyle='#edf1f6';c.fillRect(M,top,W-2*M,50);let x=M;for(let k=0;k<cols.length;k++){const [name,w]=cols[k];text(name,k>=4?x+w-12:x+12,top+13,23,700,'#172033',k>=4?'right':'left');x+=w}y=top+50;
  }
  function drawRow(values,bg,footer=false){
   const size=23,lines=values.map((v,k)=>(Array.isArray(v)?v:[v]).flatMap(part=>wrap(part,cols[k][1]-24,size,footer||k===0||k>=4?600:400)));
   const height=Math.max(56,Math.max(...lines.map(x=>x.length))*29+20);
   if(y+height>BOTTOM)page();
   c.fillStyle=bg;c.fillRect(M,y,W-2*M,height);let x=M;
   for(let k=0;k<cols.length;k++){
    const color=k===4||k===6?'#13744a':k===7?'#b32624':'#172033';
    for(let j=0;j<lines[k].length;j++)text(lines[k][j],k>=4?x+cols[k][1]-12:x+12,y+11+j*29,size,footer||k===0||k>=4?600:400,color,k>=4?'right':'left');
    x+=cols[k][1];if(k<cols.length-1){c.fillStyle='#e2e7ed';c.fillRect(x,y,1,height)}
   }
   c.fillStyle='#dbe1e8';c.fillRect(M,y+height-1,W-2*M,1);y+=height;
  }
  page();
  for(let i=0;i<d.rows.length;i++){
   const r=d.rows[i];
   drawRow([r.name,r.phone,r.mode,r.days+' days / '+r.sessions+' '+(d.label||'Sessions').toLowerCase(),money(r.credit||0),money(r.charges),money(r.received),money(r.pending)],i%2?'#f7f8fa':'#fff');
  }
  drawRow(['TOTAL','','','','',money(totals.charges),money(totals.received),money(totals.pending)],'#edf1f6',true);
  const bytes=pages.map((canvas,i)=>{const cc=canvas.getContext('2d');cc.font='20px '+FONT;cc.fillStyle='#64748b';cc.textBaseline='top';cc.textAlign='left';cc.fillText('Generated '+(d.generated||''),M,H-48);cc.textAlign='right';cc.fillText('Page '+(i+1)+' of '+pages.length,W-M,H-48);return Uint8Array.from(atob(canvas.toDataURL('image/jpeg',0.92).split(',')[1]),ch=>ch.charCodeAt(0))});
  return pdfAssemble(bytes,W,H);
 }
 async function exportAttendanceList(period,people){
  if(!enabled()||!monthOK(period)||period>today().slice(0,7)){toast('Choose a valid attendance report month.');return}
  const c=connection(),start=scope;if(!c)return toast('Connect Google Drive first.');
  if(reportBusy)return;reportBusy=true;
  const memberBtn=$a('memberAttPdf'),monthlyBtn=$a('attMonthlyPdf');memberBtn.disabled=monthlyBtn.disabled=true;
  try{
   const local=entry(period);let state=local?.state,opening=local?.openingCredit,version=local?.creditVersion;
   if(local?.creditStale&&local.queue?.length)throw Error('Sync past changes before downloading this bill.');
   if(!state||local?.creditStale||local?.creditVersion!==2){const result=await call('read',{bucket:period},c);if(!result.state||typeof result.state!=='object')throw Error('Attendance period not available.');state=result.state;opening=result.openingCredit;version=result.creditVersion}
   if(start!==scope||connection()?.mobile!==c.mobile||!enabled())throw Error('Customer changed; export cancelled.');
   if(version!==2||hasEarlierPending(period))throw Error('Sync earlier months first.');
   const rows=attendanceListData(period,people,state,opening||{});if(!rows.length)return toast('No attendance members match these filters.');
   const business=String(cfg.gym||'Management Dashboard'),safe=business.replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').trim().slice(0,80)||'Management Dashboard';
   const note=local?.queue?.length?'Includes pending local changes':local&&notice.startsWith('Attendance not synced:')?'Last saved local records':'Saved attendance records';
   const brand=/^#[0-9a-f]{6}$/i.test(cfg.color||'')?cfg.color:'#ff5a1f';
   saveBlob(safe+' - Attendance List - '+period+'.pdf',attendanceListPDF({business,brand,generated:today(),month:period,label:label(),note,rows}));toast('Attendance list PDF ready. Check your downloads.');
  }catch(e){toast('Could not export attendance list: '+(e.message||'Please retry.'))}finally{reportBusy=false;memberBtn.disabled=false;monthlyBtn.disabled=!monthlyPdfAvailable}
 }
 function saveBlob(name,blob){
  const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;a.style.display='none';
  try{document.body.appendChild(a);a.click()}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
 }
 function invoice(id){
  if(!creditReady(month))return toast(creditNotice(month));
  const d=invoiceData(id);if(!d)return;
  try{const {name,blob}=billDocument(d);saveBlob(name,blob);toast('Bill PDF ready. Check your downloads.')}catch(e){toast('Could not create PDF on this device.')}
 }
 function memberWhatsAppNumber(phone){
  let digits=String(phone||'').replace(/\D/g,'');
  if(digits.length===11&&digits[0]==='0')digits=digits.slice(1);
  if(digits.length===12&&digits.startsWith('91'))digits=digits.slice(2);
  return /^\d{10}$/.test(digits)?'91'+digits:'';
 }
 function billDocument(d){return {name:billFileName(d),blob:invoicePDF(d)}}
 function billChatUrl(d){
  const number=memberWhatsAppNumber(d.phone);if(!number)return '';
  const message=billTitle(d)+' · '+d.month+'\nMember: '+d.name+'\nTotal bill: '+money(d.charges)+'\nReceived: '+money(d.paid)+'\nPending: '+money(d.balance)+'\nCredit: '+money(d.credit||0);
  return 'https://wa.me/'+number+'?text='+encodeURIComponent(message);
 }
 function whatsapp(id,event,link){
  const stop=message=>{event?.preventDefault();if(message)toast(message)};
  if(!enabled()||localStorage.getItem('gymdesk-mobile')!==LIC.mobile)return stop('Customer changed. Reopen the bill.');
  if(!creditReady(month))return stop(creditNotice(month));
  const d=invoiceData(id);if(!d)return stop('Bill unavailable.');
  const url=billChatUrl(d);
  if(!url)return stop('Member phone number is missing or invalid. Update the member number first.');
  // Link taps keep native navigation; button taps open the chat through a temporary link in the same tap.
  let a=link;
  if(!a){a=document.createElement('a');a.target='_blank';a.rel='noopener noreferrer';a.style.display='none';document.body.appendChild(a)}
  a.href=url;
  try{const {name,blob}=billDocument(d);saveBlob(name,blob);toast('Bill PDF download started. Attach it as a Document in the member chat.')}
  catch(e){toast('Use Download bill PDF to get the document. The member chat will still open.')}
  if(!link){a.click();setTimeout(()=>a.remove(),1000)}
 }
 function download(name,content,type='application/json'){
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([content],{type}));a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000);
 }
 async function exportAll(){
  switchScope();const c=connection();if(!c){if(Object.keys(localStorage).some(k=>k.startsWith('gymdesk-att-v1:'+String(LIC.mobile)+':')))throw Error('Reconnect Google Drive to include attendance.');return null;}
  if(busy)throw Error('Attendance sync is in progress. Try again shortly.');
  await sync();if(pendingBuckets().length)throw Error('Attendance has unsynced changes. Retry before exporting the full backup.');
  const start=scope,bundle=await DriveSync.readBundle();
  if(scope!==start||connection()?.mobile!==c.mobile)throw Error('Customer changed.');
  const out={},legacyOpening={},transactions={};
  for(const [b,record] of Object.entries(bundle.attendance.buckets)){
   out[b]=copy(record.state||{});legacyOpening[b]=copy(record.openingCredit||{});transactions[b]=copy(record.appliedTransactions||{});
  }
  return {version:2,customer:sha256('gymdesk:'+c.mobile),buckets:out,legacyOpening,transactions};
 }
 async function restoreAll(a){
  if(!a)return;
  if(![1,2].includes(a.version)||!a.buckets||typeof a.buckets!=='object'||Array.isArray(a.buckets))throw Error('Invalid attendance backup.');
  const c=connection();if(!c)throw Error('Connect Google Drive first.');
  if(a.customer&&a.customer!==sha256('gymdesk:'+c.mobile))throw Error('Attendance backup belongs to another customer.');
  if(busy)throw Error('Attendance sync is in progress. Try again shortly.');
  await sync();if(pendingBuckets().length)throw Error('Finish pending attendance sync before restoring.');
  const start=scope;
  // All periods and their legacy seeds are merged together within one serialized
  // version-checked Drive write. A conflict leaves the original bundle unchanged.
  const result=await DriveSync.update(async bundle=>{
   const buckets=copy(bundle.attendance.buckets);
   for(const [b,state] of Object.entries(a.buckets)){
    if(b!=='settings'&&!monthOK(b)||!state||typeof state!=='object'||Array.isArray(state))throw Error('Invalid attendance backup period.');
    if(scope!==start||connection()?.mobile!==c.mobile)throw Error('Customer changed.');
    const rec=buckets[b]||{state:{},openingCredit:{}},merged={...rec,state:{...rec.state},openingCredit:{...(rec.openingCredit||{})},appliedTransactions:{...(rec.appliedTransactions||{})}};
    for(const [k,v] of Object.entries(state)){
     if(['__proto__','constructor','prototype'].includes(k))throw Error('Invalid backup key.');
     if(Object.hasOwn(merged.state,k)&&!same(merged.state[k],v))return {bundle,result:{conflict:true,key:b+' / '+k}};
     merged.state[k]=v;
    }
    for(const [id,seed] of Object.entries(a.legacyOpening?.[b]||{})){
     if(!/^[A-Za-z0-9_-]{1,80}$/.test(id)||!Number.isSafeInteger(seed?.amount))throw Error('Invalid saved credit.');
     if(Object.hasOwn(merged.openingCredit,id)&&!same(merged.openingCredit[id],seed))return {bundle,result:{conflict:true,key:b+' / credit '+id}};
     merged.openingCredit[id]=seed;
    }
    for(const tx of Object.keys(a.transactions?.[b]||{}))if(/^[a-f0-9]{32}$/i.test(tx))merged.appliedTransactions[tx]=1;
    buckets[b]=merged;
   }
   bundle.attendance.buckets=buckets;
   return {bundle,result:{ok:true}};
  });
  if(result.conflict)throw Error('Attendance restore conflict: '+result.key+'. Existing records were not overwritten.');
  await sync();
 }

 function pendingExport(){const out={};for(const b of pendingBuckets())out[b]=read(b);download('attendance-pending-review.json',JSON.stringify({version:1,pending:out},null,2))}
 async function refreshReports(){
  const c=connection();if(!c){toast('Connect Google Drive first.');return}
  if(busy){toast('Wait for attendance sync to finish.');return}
  const button=$a('attReports');button.disabled=true;
  try{await sync();toast(pendingBuckets().length?'Attendance changes waiting to sync.':'Synced with Google Drive.')}
  catch(e){toast('Sync failed: '+cloudErr(e))}
  finally{button.disabled=false}
 }
 function bind(){
  $a('memberAttPdf').onclick=()=>exportAttendanceList($a('memberAttPdfMonth').value,pdfMemberList());
  $a('newBillingType').onchange=newMemberUI;
  $a('newTypeMembership').onclick=()=>{$a('newBillingType').value='membership';newMemberUI()};
  $a('newTypeAttendance').onclick=()=>{if(enabled()){$a('newBillingType').value='attendance';newMemberUI()}};
  $a('quickAttendance').onclick=()=>{if(enabled()){day=today();view='daily';feeFilter='all';billingFilter='all';filter='all';search='';showTab('attendance')}};
  $a('remMembership').onclick=()=>{reminderMode='membership';drawReminders()};
  $a('remAttendance').onclick=()=>{if(enabled()){reminderMode='attendance';drawReminders();sync()}};
  $a('remAttRefresh').onclick=sync;
  $a('planMembership').onclick=()=>selectPlanMode('membership');
  $a('planAttendance').onclick=()=>selectPlanMode('attendance');
  $a('planPerDay').onclick=()=>{planCalc='daily';drawPlanOverview(false)};
  $a('planFixedMonthly').onclick=()=>{planCalc='monthly';drawPlanOverview(false)};
  $a('planAttRefresh').onclick=()=>{history.at=0;sync()};
  $a('planOpenBills').onclick=openCurrentBills;
  $a('attMonthEndOpen').onclick=openCurrentBills;
  $a('attEnabled').onchange=e=>{const c=copy(cfgA());c.enabled=e.target.checked;if(!mutate('settings',{config:c}))e.target.checked=enabled();if(!c.enabled&&tab==='attendance')showTab('overview');render()};
  $a('attEditSettings').onclick=editSettings;
  $a('attAddSession').onclick=()=>{if(settingsDraft.sessions.length>=12){toast('Maximum 12 session types. Deactivate old sessions instead of deleting them.');return}settingsDraft.sessions.push({id:uid(),name:'New session',price:0,time:'',active:true});drawSettings()};
  $a('attSessionEdit').oninput=e=>{let s=settingsDraft.sessions[+e.target.dataset.i],k=e.target.dataset.attSetting;if(!s||!k)return;s[k]=k==='active'?e.target.checked:k==='price'?Math.round(Number(e.target.value)*100):e.target.value};
  $a('attSaveSettings').onclick=()=>{
   const zone=$a('attZone').value.trim();try{new Intl.DateTimeFormat('en',{timeZone:zone})}catch(e){toast('Enter a valid timezone, e.g. Asia/Kolkata.');return}
   if(!settingsDraft.sessions.every(s=>s.name.trim()&&Number.isSafeInteger(s.price)&&s.price>=0&&s.price<=100000000)){toast('Enter valid session names and prices.');return}
   const term=$a('attTerminology').value.trim();if(!term||term.length>24){toast('Enter a label of up to 24 characters.');return}settingsDraft.label=term;settingsDraft.timezone=zone;if(mutate('settings',{config:settingsDraft})){settingsOpen=false;settingsDraft=null;refresh();render()}
  };
  $a('attCancelSettings').onclick=()=>{settingsOpen=false;settingsDraft=null;settingUI()};
  $a('attDaily').onclick=()=>{view='daily';draw();sync()};
  $a('attMonthly').onclick=()=>{view='monthly';draw();sync()};
  $a('attDate').onchange=e=>{if(dateOK(e.target.value)&&e.target.value<=today()){day=e.target.value;draw();sync()}};
  $a('attMonth').onchange=e=>{if(monthOK(e.target.value)&&e.target.value<=today().slice(0,7)){month=e.target.value;draw();sync()}};
  $a('attSearch').oninput=e=>{search=e.target.value;draw()};
  $a('attFilter').onchange=e=>{filter=e.target.value;draw()};
  $a('attBillingFilter').onchange=e=>{billingFilter=['session','monthly'].includes(e.target.value)?e.target.value:'all';draw()};
  $a('attFeeFilter').onchange=e=>{feeFilter=e.target.value;draw()};
  $a('attNewMode').onchange=newMemberUI;
  $a('attPaymentForm').onsubmit=savePayment;$a('attPaymentCancel').onclick=()=>{$a('attPayment').close();paymentTarget=null};
  $a('attPayment').addEventListener('close',()=>{paymentTarget=null});
  $a('attReports').onclick=refreshReports;
  $a('attSaveNow').onclick=sync;$a('attRetry').onclick=retrySync;$a('attPending').onclick=pendingExport;
  $a('attDiscard').onclick=()=>{if(busy)return toast('Wait for sync to finish.');if(!confirm('Discard ONLY unsynced attendance changes on this device? Export pending changes first. Saved Google Drive history will not be changed.'))return;for(const b of pendingBuckets()){localStorage.removeItem(key(b));delete cache[b]}sync()};
  $a('attMode').onchange=()=>assignmentModeUI(true);$a('attAssignSave').onclick=saveAssignment;
  $a('attCalMonth').onchange=e=>{if(monthOK(e.target.value)&&e.target.value<=today().slice(0,7)){calendarMonth=e.target.value;calendarDay='';drawCalendar();sync()}};
  $a('attCalendar').addEventListener('close',()=>{calendarMember=null;calendarDay=''});
  document.addEventListener('owner-skips-updated',()=>{if(tab==='attendance'&&view==='daily')draw()});
  document.addEventListener('change',e=>{if(e.target.matches('[data-att-mark]'))mark(e.target.dataset.attMark,e.target.dataset.session,e.target.checked)});
  document.addEventListener('click',e=>{
   const wa=e.target.closest('a[data-att-whatsapp]');if(wa){whatsapp(wa.dataset.attWhatsapp,e,wa);return}
   if(!enabled())return;const b=e.target.closest('button');if(!b)return;
   if(b.dataset.attStatus&&view==='monthly'){feeFilter=feeFilter===b.dataset.attStatus?'all':b.dataset.attStatus;draw();return}
   if(b.dataset.attCal)openCalendar(b.dataset.attCal);
   if(b.dataset.attAssign)openAssign(b.dataset.attAssign);
   if(b.dataset.attDay){calendarDay=b.dataset.attDay;drawCalendar()}
   if(b.dataset.attBill){const m=members.find(x=>String(x.id)===b.dataset.attBill);if(m&&eligible(m)&&confirm('Create the '+month+' bill using current billing settings? The monthly rate and mode will be locked.'))mutate(month,{[billKey(m.id)]:snapshot(m)})}
   if(b.dataset.attCredit)pay(b.dataset.attCredit,true);if(b.dataset.attPay)pay(b.dataset.attPay);if(b.dataset.attInvoice)invoice(b.dataset.attInvoice);if(b.dataset.attWhatsapp)whatsapp(b.dataset.attWhatsapp,e,null);
  });
  window.addEventListener('online',sync);
  window.addEventListener('storage',e=>{if(scope&&e.key?.startsWith(scope)){delete cache[e.key.slice(scope.length)];refresh()}});
  setInterval(()=>{if(!document.hidden){const old=lastToday;dateInit();if(lastToday!==old&&enabled()){refresh();sync()}}},15000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){dateInit();refresh();sync()}});
 }
 return {portalPreview,portalProfile,portalImport,portalReports,portalZone:()=>cfgA().timezone,portalReady:()=>enabled()&&!busy&&!pendingBuckets().length,portalSettingsMatch:remote=>same(current("settings"),remote||{}),portalConfigReady:()=>!!scope&&!!entry("settings")&&!busy&&!pendingBuckets().length,viewState,restoreView,syncBusy:()=>busy||reportBusy,bind,hook,refresh,sync,memberButton,exportAll,restoreAll,enabled,ensure:sync,prepareNewMember,recordNewCredit,resetNewMember,memberSessionsText,memberStatus};
})();
