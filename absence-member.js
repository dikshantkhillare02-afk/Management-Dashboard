const SkipNotice=(()=>{
const dialog=document.createElement('dialog');dialog.className='skip-dialog';dialog.innerHTML='<form id="skipForm"><h2 id="skipTitle"></h2><label for="skipReason">Reason (optional)</label><textarea id="skipReason" maxlength="200" rows="3" placeholder="Tell the owner why you cannot attend"></textarea><p id="skipError" role="status"></p><div class="skip-actions"><button type="submit" id="skipSend">Send</button><button type="button" class="secondary" id="skipUndo" hidden>Cancel skip</button><button type="button" class="secondary" id="skipClose">Close</button></div></form>';document.body.append(dialog);
const el=id=>document.getElementById(id);let current=null,busy=false;
async function open(id,name){if(busy||dialog.open)return;busy=true;try{const x=await api('notices');current={id,name,day:x.day,notice:x.notice};el('skipTitle').textContent='Skip '+name;el('skipReason').value=x.notice?.reason||'';el('skipError').textContent='';el('skipUndo').hidden=!(x.notice?.active&&JSON.parse(x.notice.sessions_json).includes(id));dialog.showModal();el('skipReason').focus()}catch(e){message(e.message,true)}finally{busy=false}}
async function save(remove){if(!current||busy)return;busy=true;for(const b of dialog.querySelectorAll('button'))b.disabled=true;try{
const fresh=await api('notices');if(fresh.day!==current.day)throw Error('Date changed. Close and reopen this session.');
const sessions=new Set(fresh.notice?.active?JSON.parse(fresh.notice.sessions_json):[]);if(remove)sessions.delete(current.id);else sessions.add(current.id);
await api('notices','POST',{day:current.day,sessions:[...sessions],active:sessions.size>0,reason:el('skipReason').value});
dialog.close();message(remove?'Skip cancelled. Owner updated.':'Skip notice sent to owner.');
}catch(e){el('skipError').textContent=e.message}finally{busy=false;for(const b of dialog.querySelectorAll('button'))b.disabled=false}}
el('skipForm').onsubmit=e=>{e.preventDefault();save(false)};el('skipUndo').onclick=()=>save(true);el('skipClose').onclick=()=>dialog.close();dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});return {open};
})();
