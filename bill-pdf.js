const BillPDF=(()=>{
const money=n=>'₹'+((Number(n)||0)/100).toLocaleString('en-IN',{maximumFractionDigits:2});
function pdfAssemble(jpegs,w,h){
 const enc=new TextEncoder(),parts=[],offs=[];let len=0;
 const add=x=>{const b=typeof x==="string"?enc.encode(x):x;parts.push(b);len+=b.length};
 const n=jpegs.length,pw=w/2,ph=h/2,total=3+n*3;
 add("%PDF-1.4\n");
 offs[1]=len;add("1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n");
 offs[2]=len;add("2 0 obj\n<</Type/Pages/Kids["+jpegs.map((_,i)=>(3+i*3)+" 0 R").join(" ")+"]/Count "+n+">>\nendobj\n");
 jpegs.forEach((jpg,i)=>{const p=3+i*3,c=p+1,im=p+2,s="q "+pw+" 0 0 "+ph+" 0 0 cm /Im0 Do Q";
  offs[p]=len;add(p+" 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 "+pw+" "+ph+"]/Resources<</XObject<</Im0 "+im+" 0 R>>>>/Contents "+c+" 0 R>>\nendobj\n");
  offs[c]=len;add(c+" 0 obj\n<</Length "+s.length+">>\nstream\n"+s+"\nendstream\nendobj\n");
  offs[im]=len;add(im+" 0 obj\n<</Type/XObject/Subtype/Image/Width "+w+"/Height "+h+"/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length "+jpg.length+">>\nstream\n");add(jpg);add("\nendstream\nendobj\n")});
 const xr=len;let x="xref\n0 "+total+"\n0000000000 65535 f \n";
 for(let i=1;i<total;i++)x+=String(offs[i]).padStart(10,"0")+" 00000 n \n";
 add(x+"trailer\n<</Size "+total+"/Root 1 0 R>>\nstartxref\n"+xr+"\n%%EOF");
 return new Blob(parts,{type:"application/pdf"})}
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
function build(input){if(!input.invoice)throw Error('Detailed bill awaits owner sync.');return invoicePDF(input.invoice)}
function download(input){const blob=build(input),url=URL.createObjectURL(blob),a=document.createElement('a');const safe=x=>String(x||'').replace(/[\\/:*?"<>|]/g,'-');a.href=url;a.download=safe(input.invoice.name)+' - '+safe(input.invoice.businessName)+' Bill - '+input.invoice.month+'.pdf';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
return {build,download};
})();
