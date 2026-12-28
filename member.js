const $=id=>document.getElementById(id);
const KEY='management-member-session';let me=null,last=null,refreshId=0,saving=false;
const savedToken=()=>localStorage.getItem(KEY)||sessionStorage.getItem(KEY);
function forget(){localStorage.removeItem(KEY);sessionStorage.removeItem(KEY)}
const API_BASE='https://management-live.dikshantkhillare02.workers.dev';
const money=n=>'₹'+((Number(n)||0)/100).toFixed(2);
const month=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return `${p.year}-${p.month}`};
function message(value,error=false){$('flash').textContent=value;$('flash').className=error?'error':'small'}
async function api(path,method='GET',body){
 const token=savedToken();
 const r=await fetch(API_BASE+'/api/'+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined,credentials:'omit',cache:'no-store'});
 const x=await r.json();if(!r.ok)throw Error(x.error||'Request failed');return x;
}
function node(tag,content,cls){const e=document.createElement(tag);if(content!==undefined)e.textContent=content;if(cls)e.className=cls;return e}
function show(on){$('login').hidden=on;$('app').hidden=!on;$('headerActions').hidden=!on;$('nav').hidden=!on}
function page(name){for(const p of ['today','activity','bill'])$(p+'Page').hidden=p!==name;document.querySelectorAll('#nav [data-page]').forEach(b=>b.setAttribute('aria-current',b.dataset.page===name?'page':'false'))}
async function refresh(){
 if(saving)return;
 const request=++refreshId;
 try{
  const x=await api('me');if(x.role!=='member')throw Error('Member login required');if(request!==refreshId)return;me=x;show(true);
  $('memberName').textContent=x.member.name;$('businessName').textContent=x.business.name;
  $('status').textContent='Status updated '+new Date().toLocaleTimeString();
  const selected=$('month').value||month();const [data,bridge]=await Promise.all([api('attendance?month='+selected),api('member/report')]);if(request!==refreshId)return;
  render(x,data,bridge);
 }catch(e){if(request!==refreshId)return;if(e.message==='Login required'||e.message==='Member login required'){forget();me=null;last=null;show(false);message('Please log in again to check current status.',true)}else message(e.message,true)}
}
const attendanceKey=a=>(a.date||a.day)+'|'+a.session;
function activeRemoval(data,a){
 const day=a.date||a.day;
 const tomb=(data.removals||[]).find(r=>r.day===day&&r.session===a.session);
 if(!tomb)return false;
 return !(data.today_rows||[]).concat(data.rows||[]).some(r=>r.day===day&&r.session===a.session&&Number(r.generation||0)>Number(tomb.generation));
}
function liveReport(data,bridge){
 const selected=data.month,profile=bridge.profile,report=bridge.report;
 const known=(report?.history||[]).filter(a=>a.date.startsWith(selected)&&!activeRemoval(data,a));
 const history=new Map(known.map(a=>[attendanceKey(a),a]));
 const extra=[];
 const offered=profile?.sessions||[];
 for(const row of data.rows){
  const k=attendanceKey(row);
  if(history.has(k))continue;
  const mark={...row,date:row.day,name:offered.find(s=>s.id===row.session)?.name||row.session,price:row.amount,provisional:!!profile};
  history.set(k,mark);extra.push(mark);
 }
 const saved=report?.bills?.find(b=>b.month===selected);
 if(!profile){
  const charges=data.rows.reduce((n,a)=>n+(a.amount||0),0),paid=data.payments.reduce((n,a)=>n+a.amount,0),opening=data.opening_credit||0;
  return {history:[...history.values()],bill:{charges,paid,opening,balance:Math.max(0,charges-paid-opening),credit:Math.max(0,opening+paid-charges),sessions:data.rows.length,paymentModes:data.payments.reduce((a,p)=>{a[p.payment_mode==='cash'?'cash':p.payment_mode==='online'?'online':'unspecified']+=p.amount;return a},{cash:0,online:0,unspecified:0})},provisional:false,unknown:false};
 }
 const removedHistory=(report?.history||[]).some(a=>a.date.startsWith(selected)&&activeRemoval(data,a));
 const provisional=!saved||extra.length>0||removedHistory;
 const mode=saved?.mode&&saved.mode!=='none'?saved.mode:profile.mode;
 const rate=saved?.mode&&saved.mode!=='none'?saved.rate:profile.rate;
 let charges=saved?.charges||0;
 // A full report's totals are authoritative; never count a mark already in its history twice.
 // Older capped reports may omit history, so do not invent a precise total in that case.
 const capped=(report?.history?.length||0)>=120&&report?.completeCurrentMonth!==selected;
 let unknown=removedHistory||!saved||(extra.length>0&&(capped||!mode));
 if(extra.length){
  if(mode==='session')charges+=extra.reduce((n,a)=>n+a.price,0);
  else if(mode==='monthly'){if(!saved||saved.mode==='none'){if(Number.isFinite(rate))charges=rate;else unknown=true}}
  else if(mode==='day'){
   const days=new Set(known.map(a=>a.date));const additional=new Set(extra.map(a=>a.date).filter(d=>!days.has(d)));
   if(Number.isFinite(rate))charges+=additional.size*rate;else unknown=true;
  } else unknown=true;
 }
 const paid=saved?.paid||0,opening=saved?.opening||0;
 return {estimatedCharges:!saved&&!!mode&&!capped&&(mode==='session'||Number.isFinite(rate)),history:[...history.values()].sort((a,b)=>(b.date||b.day).localeCompare(a.date||a.day)),bill:{charges,paid,opening,balance:Math.max(0,charges-paid-opening),credit:Math.max(0,opening+paid-charges),paymentModes:saved?.paymentModes||{cash:0,online:0,unspecified:paid},sessions:Math.max(history.size,(saved?.sessions||0)+(capped?extra.filter(a=>!a.acknowledged).length:extra.length))},provisional,unknown};
}
function render(x,data,bridge){
 last={x,data,bridge};
 const selected=data.month,live=liveReport(data,bridge);
 const today=$('todayButtons');today.replaceChildren();
  const offered=bridge.profile?.sessions||['morning','lunch','night'].map(id=>({id,name:id[0].toUpperCase()+id.slice(1),price:x.member['fee_'+id]}));
  for(const configured of offered){const sess=configured.id;
   const marked=(data.today_rows||data.rows).some(a=>a.day===data.today&&a.session===sess)||bridge.report?.history?.some(a=>a.date===data.today&&a.session===sess&&!activeRemoval(data,a));
   const row=node('div',undefined,'row session'),info=node('div',undefined,'details');
   info.append(node('b',configured.name),node('span',' · '+money(configured.price),'small'));
   const b=node('button',marked?'✓ Marked':'Mark today',marked?'marked':'');b.type='button';b.dataset.markSession=sess;b.dataset.marked=String(!!marked);b.dataset.removalUntil=String(((data.removals||[]).find(r=>r.day===data.today&&r.session===sess)?.removed_at||0)+300);b.disabled=true;
   b.onclick=async()=>{
    if(saving)return;if(b.dataset.skipped==="true")return;saving=true;++refreshId;for(const btn of today.querySelectorAll('button'))btn.disabled=true;
    try{
     const result=await api('attendance','POST',{session:sess,day:data.today});
     const mark=result.mark;
     message('Attendance saved.');saving=false;
     if(mark&&last&&me){
      const current=last.data,append=rows=>[...rows.filter(a=>attendanceKey(a)!==attendanceKey(mark)),mark];
      render(last.x,{...current,rows:current.month===mark.day.slice(0,7)?append(current.rows):current.rows,today_rows:append(current.today_rows||current.rows.filter(a=>a.day===current.today))},last.bridge);
     }
    }catch(e){message(e.message,true)}
    finally{saving=false;await refresh()}
   };
   const actions=node('div',undefined,'session-actions'),skip=node('button','Skip '+configured.name,'secondary skip-session');skip.type='button';skip.dataset.skipSession=sess;skip.dataset.sessionName=configured.name;skip.disabled=marked||saving;skip.onclick=()=>SkipNotice.open(sess,configured.name);actions.append(b,skip);row.append(info,actions);today.append(row);
  }
  window.dispatchEvent(new Event('skip-render'));
  $('count').textContent=live.bill.sessions;
  $('activeSince').textContent=bridge.report?.since?'Active since '+bridge.report.since:'';
  $('rates').textContent=offered.map(s=>s.name+' '+money(s.price)).join(' · ');
  const history=$('history');history.replaceChildren();const days=new Map();
  for(const mark of live.history){const date=mark.date||mark.day;if(!days.has(date))days.set(date,[]);days.get(date).push(mark)}
  for(const [day,items] of days){const line=node('div',undefined,'line history-day');line.append(node('b',day+': '));line.append(node('span',items.map(a=>(a.name||a.session[0].toUpperCase()+a.session.slice(1))+' ('+money(a.price??a.amount)+')'+(a.provisional?' · saved, syncing':'')).join(', ')));history.append(line)}
  if(!days.size)history.append(node('p','No attendance in this month.','empty'));
  const {charges:charge,paid,opening:credit,balance,credit:available}=live.bill;
  $('billNote').textContent=live.provisional?(live.unknown?'Attendance saved. Final bill and credit await owner sync.':'Provisional bill · attendance saved, awaiting owner Drive confirmation.'):bridge.profile?'Confirmed by your business dashboard.':'Saved in the portal.';
  const detailed=bridge.report?.bills?.find(b=>b.month===selected)?.invoice;
  $('downloadBill').disabled=live.provisional||live.unknown||!detailed;if(!detailed)$('billNote').textContent+=' Detailed PDF awaits owner sync.';
  $('billMonthLabel').textContent='Bill month · '+selected;$('totalBill').textContent=live.unknown&&!live.estimatedCharges?'—':money(charge);
  $('invoiceBusiness').textContent=x.business.name+' • Monthly bill';$('invoiceMember').textContent=x.member.name+' · '+selected;const modes=live.bill.paymentModes||{};const bill=$('bill');bill.replaceChildren();for(const [label,value,cls] of [['Confirmed sessions',String(live.bill.sessions),''],['Received',money(paid),'green'],['Cash received',money(modes.cash),''],['Online received',money(modes.online),''],['Mode not recorded',money(modes.unspecified),''],['Credit',money(available),'green'],['Pending',money(balance),'orange']]){const row=node('div');row.append(node('span',label),node('strong',live.unknown?'—':value,cls));bill.append(row)}
}

const b=new URLSearchParams(location.search).get('business');if(/^\d{10}$/.test(b||''))$('businessMobile').value=b;
$('month').value=month();$('billMonth').value=$('month').value;
$('month').onchange=()=>{$('billMonth').value=$('month').value;refresh()};
$('billMonth').onchange=()=>{$('month').value=$('billMonth').value;refresh()};
$('refresh').onclick=$('billRefresh').onclick=refresh;
$('loginForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;try{const result=await api('member/login','POST',Object.fromEntries(new FormData(e.target)));forget();($('memberRemember').checked?localStorage:sessionStorage).setItem(KEY,result.session_token);message('');await refresh()}catch(x){message(x.message,true)}finally{button.disabled=false}};
$('logout').onclick=async()=>{try{await api('logout','POST')}finally{forget();me=null;last=null;++refreshId;location.assign('./')}};
$('downloadBill').onclick=()=>{if(!last)return;const {x,data,bridge}=last,live=liveReport(data,bridge);if(live.provisional||live.unknown)return;
 const invoice=bridge.report?.bills?.find(b=>b.month===data.month)?.invoice;if(!invoice){message('Detailed invoice awaits owner sync.',true);return}try{BillPDF.download({invoice})}catch(e){message(e.message,true)}};
document.querySelectorAll('#nav [data-page]').forEach(button=>button.onclick=()=>{page(button.dataset.page);if(me&&!saving)refresh()});
let start=0;window.addEventListener('touchstart',e=>{if(window.scrollY===0)start=e.touches[0].clientY},{passive:true});window.addEventListener('touchend',e=>{if(start&&window.scrollY===0&&e.changedTouches[0].clientY-start>90)refresh();start=0},{passive:true});
page('today');if(savedToken())refresh();else show(false);
// Shared GitHub Pages service worker is registered by the existing page.
