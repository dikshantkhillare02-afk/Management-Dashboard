const $=id=>document.getElementById(id);
const KEY='management-member-session';let me=null,last=null;
const savedToken=()=>localStorage.getItem(KEY)||sessionStorage.getItem(KEY);
function forget(){localStorage.removeItem(KEY);sessionStorage.removeItem(KEY)}
const API_BASE='https://management-live.dikshantkhillare02.workers.dev';
const money=n=>'₹'+((Number(n)||0)/100).toFixed(2);
const month=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return `${p.year}-${p.month}`};
function message(value,error=false){$('flash').textContent=value;$('flash').className=error?'error':'small'}
async function api(path,method='GET',body){
 const token=savedToken();
 const r=await fetch(API_BASE+'/api/'+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined,credentials:'omit'});
 const x=await r.json();if(!r.ok)throw Error(x.error||'Request failed');return x;
}
function node(tag,content,cls){const e=document.createElement(tag);if(content!==undefined)e.textContent=content;if(cls)e.className=cls;return e}
function show(on){$('login').hidden=on;$('app').hidden=!on;$('headerActions').hidden=!on;$('nav').hidden=!on}
function page(name){for(const p of ['today','activity','bill'])$(p+'Page').hidden=p!==name;document.querySelectorAll('#nav [data-page]').forEach(b=>b.setAttribute('aria-current',b.dataset.page===name?'page':'false'))}
async function refresh(){
 try{
  const x=await api('me');if(x.role!=='member')throw Error('Member login required');me=x;show(true);
  $('memberName').textContent=x.member.name;$('businessName').textContent=x.business.name;
  $('status').textContent='Status updated '+new Date().toLocaleTimeString();
  const selected=$('month').value||month();const [data,bridge]=await Promise.all([api('attendance?month='+selected),api('member/report')]);last={x,data,bridge};
  const today=$('todayButtons');today.replaceChildren();
  const offered=bridge.profile?.sessions||['morning','lunch','night'].map(id=>({id,name:id[0].toUpperCase()+id.slice(1),price:x.member['fee_'+id]}));
  for(const configured of offered){const sess=configured.id;
   const marked=data.rows.some(a=>a.day===data.today&&a.session===sess)||bridge.report?.history?.some(a=>a.date===data.today&&a.session===sess);
   const row=node('div',undefined,'row session'),info=node('div',undefined,'details');
   info.append(node('b',configured.name),node('span',' · '+money(configured.price),'small'));
   const b=node('button',marked?'✓ Marked':'Mark today',marked?'marked':'');b.type='button';b.disabled=marked;
   b.onclick=async()=>{b.disabled=true;try{await api('attendance','POST',{session:sess,day:data.today});message('Attendance saved.');await refresh()}catch(e){message(e.message,true);await refresh()}};
   row.append(info,b);today.append(row);
  }
  const confirmed=bridge.report?.history?.filter(a=>a.date.startsWith(selected))||[];
  $('count').textContent=bridge.profile?confirmed.length:data.rows.length;
  $('activeSince').textContent=bridge.report?.since?'Active since '+bridge.report.since:'';
  $('rates').textContent=offered.map(s=>s.name+' '+money(s.price)).join(' · ');
  const history=$('history');history.replaceChildren();const days=new Map();
  for(const mark of bridge.profile?confirmed:data.rows){const date=mark.date||mark.day;if(!days.has(date))days.set(date,[]);days.get(date).push(mark)}
  for(const [day,items] of days){const line=node('div',undefined,'line history-day');line.append(node('b',day+': '));line.append(node('span',items.map(a=>(a.name||a.session[0].toUpperCase()+a.session.slice(1))+' ('+money(a.price??a.amount)+')').join(', ')));history.append(line)}
  if(!days.size)history.append(node('p','No attendance in this month.','empty'));
  const saved=bridge.report?.bills?.find(b=>b.month===selected);
  const awaiting=!!bridge.profile&&!saved;
  $('billNote').textContent=awaiting?'Awaiting owner sync. Pending marks are not included in the bill yet.':bridge.profile?'Confirmed by your business dashboard.':'Saved in the portal.';
  $('downloadBill').disabled=awaiting;
  const charge=awaiting?0:saved?.charges??data.rows.reduce((sum,a)=>sum+(a.amount||0),0),paid=awaiting?0:saved?.paid??data.payments.reduce((sum,a)=>sum+a.amount,0),credit=awaiting?0:saved?.opening??(data.opening_credit||0),balance=awaiting?0:saved?.balance??Math.max(0,charge-paid-credit);
  $('billMonthLabel').textContent='Bill month · '+selected;$('totalBill').textContent=money(charge);
  const bill=$('bill');bill.replaceChildren();for(const [label,value,cls] of [['Received',money(paid),'green'],['Opening credit',money(credit),''],['Available credit',money(saved?.credit??Math.max(0,credit+paid-charge)),'green'],['Pending',money(balance),'orange']]){const row=node('div');row.append(node('span',label),node('strong',value,cls));bill.append(row)}
 }catch(e){if(e.message==='Login required'||e.message==='Member login required'){forget();me=null;show(false);message('Please log in again to check current status.',true)}else message(e.message,true)}
}
const b=new URLSearchParams(location.search).get('business');if(/^\d{10}$/.test(b||''))$('businessMobile').value=b;
$('month').value=month();$('billMonth').value=$('month').value;
$('month').onchange=()=>{$('billMonth').value=$('month').value;refresh()};
$('billMonth').onchange=()=>{$('month').value=$('billMonth').value;refresh()};
$('refresh').onclick=$('billRefresh').onclick=refresh;
$('loginForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;try{const result=await api('member/login','POST',Object.fromEntries(new FormData(e.target)));forget();($('memberRemember').checked?localStorage:sessionStorage).setItem(KEY,result.session_token);message('');await refresh()}catch(x){message(x.message,true)}finally{button.disabled=false}};
$('logout').onclick=async()=>{try{await api('logout','POST')}finally{forget();me=null;location.assign('./')}};
$('downloadBill').onclick=()=>{if(!last)return;const {x,data,bridge}=last,saved=bridge.report?.bills?.find(b=>b.month===data.month);
 const charge=saved?.charges??data.rows.reduce((sum,a)=>sum+(a.amount||0),0),paid=saved?.paid??data.payments.reduce((sum,a)=>sum+a.amount,0),credit=saved?.opening??(data.opening_credit||0);
 BillPDF.download({name:x.member.name,business:x.business.name,month:data.month,bill:{sessions:saved?.sessions??data.rows.length,charges:charge,paid,opening:credit,credit:saved?.credit??Math.max(0,credit+paid-charge),balance:saved?.balance??Math.max(0,charge-paid-credit)},reportAt:new Date().toISOString()});};
document.querySelectorAll('#nav [data-page]').forEach(button=>button.onclick=()=>page(button.dataset.page));
let start=0;window.addEventListener('touchstart',e=>{if(window.scrollY===0)start=e.touches[0].clientY},{passive:true});window.addEventListener('touchend',e=>{if(start&&window.scrollY===0&&e.changedTouches[0].clientY-start>90)refresh();start=0},{passive:true});
page('today');if(savedToken())refresh();else show(false);
// The shared GitHub Pages service worker caches both dashboard and member assets.
