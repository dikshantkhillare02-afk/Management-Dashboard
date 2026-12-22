const $=id=>document.getElementById(id);
const panels=['entry','ownerLogin','memberLogin','register','planRequest'];
const ownerKey='management-owner-session',memberKey='management-member-session';
const savedToken=key=>localStorage.getItem(key)||sessionStorage.getItem(key);
function remember(key,token,on){localStorage.removeItem(key);sessionStorage.removeItem(key);(on?localStorage:sessionStorage).setItem(key,token)}
const API_BASE='https://management-live.dikshantkhillare02.workers.dev';
let pending=null;
function view(id){panels.forEach(p=>$(p).hidden=p!==id);$('flash').textContent='';}
function message(text,error=false){$('flash').textContent=text;$('flash').classList.toggle('error',error)}
async function api(path,body,token){const r=await fetch(API_BASE+'/api/'+path,{method:body?'POST':'GET',headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},credentials:'omit',body:body?JSON.stringify(body):undefined});const x=await r.json();if(!r.ok){const e=Error(x.error||'Please retry');Object.assign(e,x);throw e}return x}
function route(role){location.replace(role==='owner'?'dashboard.html':'member.html')}
async function auto(){
 const params=new URLSearchParams(location.search),business=params.get('business');
 if(/^\d{10}$/.test(business||'')){
  $('memberForm').elements.business_mobile.value=business;
  const token=savedToken(memberKey);
  if(token)try{const x=await api('me',null,token);if(x.role==='member'&&x.business.mobile===business){route('member');return}}catch{}
  view('memberLogin');return;
 }
 const last=localStorage.getItem('management-last-role');
 for(const role of last?[last,last==='owner'?'member':'owner']:['owner','member']){
  const key=role==='owner'?ownerKey:memberKey,token=savedToken(key);
  if(!token)continue;
  try{const x=await api('me',null,token);if(x.role===role){localStorage.setItem('management-last-role',role);route(role);return}}catch{}
  localStorage.removeItem(key);sessionStorage.removeItem(key);
 }
 view('entry');
}
$('chooseOwner').onclick=()=>view('ownerLogin');$('chooseMember').onclick=()=>view('memberLogin');$('chooseRegister').onclick=()=>view('register');
document.querySelectorAll('.back').forEach(b=>b.onclick=()=>{pending=null;view('entry')});
$('ownerForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;const input=Object.fromEntries(new FormData(e.target));const save=!!input.remember;delete input.remember;
 try{const x=await api('login',input);remember(ownerKey,x.session_token,save);localStorage.setItem('management-last-role','owner');route('owner')}
 catch(err){if(err.account_state==='verification_required'){$('registerForm').elements.mobile.value=input.mobile;view('register');message('Enter the private account code from your Keygen seller to claim this mobile.',true)}else if(err.plan_required){pending=input;$('planMessage').textContent=err.account_state==='expired'?'Your Keygen plan has expired. Choose a plan to renew.':'Your Keygen plan is Off or not published yet. You may change the requested plan.';$('planForm').elements.plan.value=['1 Month','3 Months','1 Year'].includes(err.requested_plan)?err.requested_plan:'1 Month';view('planRequest')}else message(err.message,true)}
 finally{button.disabled=false}
};
$('memberForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;
 try{const input=Object.fromEntries(new FormData(e.target));const save=!!input.remember;delete input.remember;const x=await api('member/login',input);remember(memberKey,x.session_token,save);localStorage.setItem('management-last-role','member');route('member')}
 catch(err){message(err.message,true)}finally{button.disabled=false}
};
$('registerForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;
 try{const input=Object.fromEntries(new FormData(e.target));if(input.password!==input.confirm_password)throw Error('Passwords do not match');delete input.confirm_password;const x=await api('owner/register',input);e.target.reset();view('entry');message(x.message)}
 catch(err){message(err.message,true)}finally{button.disabled=false}
};
$('planForm').onsubmit=async e=>{e.preventDefault();if(!pending)return view('ownerLogin');const button=e.submitter;button.disabled=true;
 try{const x=await api('owner/plan-request',{...pending,plan:e.target.elements.plan.value});pending=null;$('ownerForm').elements.password.value='';view('entry');message(x.message)}
 catch(err){message(err.message,true)}finally{button.disabled=false}
};
view('entry');auto();
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).catch(()=>{});
