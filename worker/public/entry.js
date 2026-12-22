const $=id=>document.getElementById(id);
const panels=['entry','ownerLogin','memberLogin','register','planRequest'];
const ownerKey='management-owner-session',memberKey='management-member-session';
let pending=null;
function view(id){panels.forEach(p=>$(p).hidden=p!==id);$('flash').textContent='';}
function message(text,error=false){$('flash').textContent=text;$('flash').classList.toggle('error',error)}
async function api(path,body,token){const r=await fetch('/api/'+path,{method:body?'POST':'GET',headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},credentials:'same-origin',body:body?JSON.stringify(body):undefined});const x=await r.json();if(!r.ok){const e=Error(x.error||'Please retry');Object.assign(e,x);throw e}return x}
function route(role){const drive=new URLSearchParams(location.search).get('drive');location.replace(role==='owner'?'/owner.html'+(drive?'?drive='+encodeURIComponent(drive):''):'/member.html')}
async function auto(){
 const params=new URLSearchParams(location.search),business=params.get('business');
 if(/^\d{10}$/.test(business||'')){
  $('memberForm').elements.business_mobile.value=business;
  const token=localStorage.getItem(memberKey);
  if(token)try{const x=await api('me',null,token);if(x.role==='member'&&x.business.mobile===business){route('member');return}}catch{}
  view('memberLogin');return;
 }
 const last=localStorage.getItem('management-last-role');
 for(const role of last?[last,last==='owner'?'member':'owner']:['owner','member']){
  const key=role==='owner'?ownerKey:memberKey,token=localStorage.getItem(key);
  if(!token)continue;
  try{const x=await api('me',null,token);if(x.role===role){localStorage.setItem('management-last-role',role);route(role);return}}catch{}
  localStorage.removeItem(key);
 }
 try{const x=await api('me');if(x.role==='owner'||x.role==='member'){route(x.role);return}}catch{}
 view('entry');
}
$('chooseOwner').onclick=()=>view('ownerLogin');$('chooseMember').onclick=()=>view('memberLogin');$('chooseRegister').onclick=()=>view('register');
document.querySelectorAll('.back').forEach(b=>b.onclick=()=>{pending=null;view('entry')});
$('ownerForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;const input=Object.fromEntries(new FormData(e.target));
 try{const x=await api('login',input);localStorage.setItem(ownerKey,x.session_token);localStorage.setItem('management-last-role','owner');route('owner')}
 catch(err){if(err.plan_required){pending=input;$('planMessage').textContent=err.account_state==='expired'?'Your plan has expired. Choose a plan to renew.':'Your account is waiting for plan activation. You may change the requested plan.';$('planForm').elements.plan.value=['1 Month','3 Months','1 Year'].includes(err.requested_plan)?err.requested_plan:'1 Month';view('planRequest')}else message(err.message,true)}
 finally{button.disabled=false}
};
$('memberForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;
 try{const x=await api('member/login',Object.fromEntries(new FormData(e.target)));localStorage.setItem(memberKey,x.session_token);localStorage.setItem('management-last-role','member');route('member')}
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
