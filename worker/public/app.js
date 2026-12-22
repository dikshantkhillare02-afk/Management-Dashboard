const $=id=>document.getElementById(id);let me=null,members=[],marks=[];
const SESSION_KEY='management-owner-session';
const money=n=>'₹'+((Number(n)||0)/100).toFixed(2);
const fee=x=>{const n=Number(x);if(!Number.isFinite(n)||n<0)return null;return Math.round(n*100)};
const month=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return `${p.year}-${p.month}`};
function message(m,error=false){$('flash').textContent=m;$('flash').classList.toggle('error',error)}
async function api(path,method='GET',value){
 const token=localStorage.getItem(SESSION_KEY);
 const r=await fetch('/api/'+path,{method,headers:{...(value?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:value?JSON.stringify(value):undefined,credentials:'same-origin'});
 const x=await r.json();if(!r.ok)throw Error(x.error||'Request failed');return x;
}
function node(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e}
function button(text,fn,cls='secondary'){const b=node('button',text,cls);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){message(e.message,true)}finally{b.disabled=false}};return b}
function show(logged){$('login').hidden=logged;$('app').hidden=!logged;$('logout').hidden=!logged}
async function load(){
 try{const x=await api('me');if(x.role!=='owner')throw Error('Owner login required');me=x.business;show(true);
  $('businessName').textContent=me.name;$('businessInfo').textContent=`${me.mobile} · ${me.plan} · active until ${me.expires_at}`;
  $('portalToggle').textContent=me.portal_enabled?'Disable member portal':'Enable member portal';
  $('members').replaceChildren();members=(await api('members')).members;renderMembers();await loadAttendance();await backupStatus();
  if(new URLSearchParams(location.search).get('drive')==='connected'){message('Google Drive connected. Backup started.');history.replaceState({},'',location.pathname)}
  if(new URLSearchParams(location.search).get('drive')==='failed'){message('Google Drive connection failed. Try again.',true);history.replaceState({},'',location.pathname)}
 }catch(e){show(false);if(e.message==='Login required'||e.message==='Owner login required'){localStorage.removeItem(SESSION_KEY);location.replace('/');return}message(e.message,true)}
}
function renderMembers(){
 const root=$('members');root.replaceChildren();if(!members.length)root.append(node('p','No members yet. Add your first member above.','muted'));
 for(const m of members){const card=node('div',undefined,'member'),title=node('strong',m.name+' · '+m.mobile),status=node('span',m.enabled?'Portal on':'Portal off','pill'+(m.enabled?' on':''));
  card.append(title,status,node('p',`Morning ${money(m.fee_morning)} · Lunch ${money(m.fee_lunch)} · Night ${money(m.fee_night)} · Credit ${money(m.credit)}`,'muted'));
  const actions=node('div',undefined,'row');actions.append(button(m.enabled?'Reissue access code':'Grant portal access',async()=>{
   if(m.enabled&&!confirm('Issue a new code? Their current code and login will stop working.'))return;
   const x=await api('members/'+m.id+'/access','POST',{enabled:true});
   const url=new URL('/',location.href);url.searchParams.set('business',me.mobile);
   const text=`Your ${me.name} attendance portal: ${url.href}\nBusiness number: ${me.mobile}\nYour number: ${m.mobile}\nYour access code: ${x.code}`;
   message('New access code: '+x.code+' — copy or send it now. It will not be shown again.');
   if(confirm('Open WhatsApp to send the portal link and code to this member?'))window.open('https://wa.me/91'+m.mobile+'?text='+encodeURIComponent(text),'_blank','noopener');
   await load();message('Access code: '+x.code+' — send it to the member now.');
  }));
  if(m.enabled)actions.append(button('Revoke access',async()=>{if(!confirm('Revoke this member’s portal access?'))return;await api('members/'+m.id+'/access','POST',{enabled:false});await load();message('Member access revoked.')}));
  actions.append(button('Record payment',async()=>{
   const value=prompt('Payment received in ₹');if(value===null)return;const amount=fee(value);
   if(!amount)throw Error('Enter a payment greater than zero');
   await api('payments','POST',{member_id:m.id,amount,month:month()});message('Payment recorded for '+m.name+'.');
  }));
  actions.append(button('Edit fees',async()=>{
   const name=prompt('Member name',m.name);if(name===null)return;const mobile=prompt('Mobile',m.mobile);if(mobile===null)return;
   const price={};for(const key of ['morning','lunch','night']){const value=prompt(key+' fee in ₹',String((m['fee_'+key]||0)/100));if(value===null)return;price['fee_'+key]=fee(value)}
   const credit=prompt('Credit in ₹',String((m.credit||0)/100));if(credit===null)return;price.credit=fee(credit);
   if(Object.values(price).some(v=>v===null))throw Error('Fees must be positive numbers');
   await api('members/'+m.id,'PATCH',{name,mobile,...price});await load();message('Member saved.');
  }));
  card.append(actions);root.append(card);
 }
}
async function loadAttendance(){
 if(!me)return;const x=await api('attendance?month='+month());marks=x.rows;const today=x.today,root=$('attendance');root.replaceChildren();
 if(!members.length)root.append(node('p','Add a member to begin.','muted'));
 for(const m of members){const wrap=node('div',undefined,'member');wrap.append(node('h3',m.name));
  for(const sess of ['morning','lunch','night']){
   const mark=marks.find(a=>a.member_id===m.id&&a.day===today&&a.session===sess);
   wrap.append(button((mark?'✓ ':'+ ')+sess[0].toUpperCase()+sess.slice(1),async()=>{
    if(mark){if(!confirm('Remove this attendance mark?'))return;await api('attendance/'+mark.id,'DELETE')}
    else await api('attendance','POST',{member_id:m.id,day:today,session:sess});
    await loadAttendance();message(mark?'Mark removed.':'Attendance saved.');
   },mark?'secondary':''));wrap.append(' ');
  }
  root.append(wrap);
 }
}
async function backupStatus(){if(!me)return;const x=await api('backup/status');$('driveStatus').textContent=x.connected?`${x.email||'Google Drive connected'} · ${x.backed_up_revision===x.revision?'All changes backed up':'Backup pending; retrying automatically'}`:'Google Drive is not connected yet.'}
$('loginForm').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{const form=Object.fromEntries(new FormData(e.target));const login=await api('login','POST',form);localStorage.setItem(SESSION_KEY,login.session_token);e.target.reset();message('');await load()}catch(err){message(err.message,true)}finally{b.disabled=false}};
$('addForm').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{const f=Object.fromEntries(new FormData(e.target));const data={name:f.name,mobile:f.mobile,fee_morning:fee(f.morning),fee_lunch:fee(f.lunch),fee_night:fee(f.night),credit:fee(f.credit)};if(Object.values(data).some(v=>v===null))throw Error('Invalid fee');await api('members','POST',data);e.target.reset();await load();message('Member added.')}catch(err){message(err.message,true)}finally{b.disabled=false}};
$('logout').onclick=async()=>{try{await api('logout','POST')}finally{localStorage.removeItem(SESSION_KEY);me=null;location.assign('/')}};
$('portalToggle').onclick=async()=>{try{await api('portal','PATCH',{enabled:!me.portal_enabled});await load();message('Portal setting saved.')}catch(e){message(e.message,true)}};
$('connectDrive').onclick=async()=>{try{const x=await api('google/start');location.assign(x.url)}catch(e){message(e.message,true)}};
$('syncBtn').onclick=async()=>{try{const x=await api('backup/sync','POST');await backupStatus();message(x.pending?'Backup is in progress. Tap again shortly.':'Backup complete.')}catch(e){message(e.message,true)}};
$('restoreBtn').onclick=async()=>{if(!confirm('Download dataset first. Restore from Google Drive replaces current members and attendance. Continue?'))return;const x=prompt('Type RESTORE to confirm');if(x!=='RESTORE')return;try{const result=await api('backup/restore','POST',{confirm:x});await load();message('Restored '+result.restored_members+' members from Google Drive.')}catch(e){message(e.message,true)}};
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-tab]').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.section').forEach(x=>x.hidden=x.id!=='tab-'+b.dataset.tab);if(b.dataset.tab==='backup')backupStatus();if(b.dataset.tab==='attendance')loadAttendance()});
load();setInterval(()=>{if(me&&!document.hidden){loadAttendance();backupStatus()}},30000);
