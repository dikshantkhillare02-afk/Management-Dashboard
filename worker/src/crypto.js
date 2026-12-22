const encoder = new TextEncoder();
export const hex = bytes => Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
export const random = (size=32) => { const a=new Uint8Array(size);crypto.getRandomValues(a);return hex(a); };
export async function sha(value){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value))))}
export async function passwordHash(password,salt=random(16)){
 const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
 const hash=await crypto.subtle.deriveBits({name:'PBKDF2',salt:encoder.encode(salt),iterations:100000,hash:'SHA-256'},key,256);
 return salt+':'+hex(new Uint8Array(hash));
}
export async function passwordMatches(password,stored){
 if(!stored?.includes(':'))return false;
 const [salt,hash]=stored.split(':');const got=(await passwordHash(password,salt)).split(':')[1];
 if(!hash||got.length!==hash.length)return false;
 let diff=0;for(let i=0;i<hash.length;i++)diff|=hash.charCodeAt(i)^got.charCodeAt(i);
 return diff===0;
}
export async function codeHash(code,secret){
 const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(code))));
}
export async function encrypt(value,secret){
 const key=await aesKey(secret),iv=crypto.getRandomValues(new Uint8Array(12));
 const buffer=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,encoder.encode(value));
 return btoa(String.fromCharCode(...iv,...new Uint8Array(buffer)));
}
export async function decrypt(value,secret){
 const bytes=Uint8Array.from(atob(value),c=>c.charCodeAt(0));
 const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},await aesKey(secret),bytes.slice(12));
 return new TextDecoder().decode(data);
}
async function aesKey(secret){
 const bytes=Uint8Array.from(atob(secret),c=>c.charCodeAt(0));
 if(bytes.length!==32)throw Error('Encryption key must be 32 bytes');
 return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt']);
}
