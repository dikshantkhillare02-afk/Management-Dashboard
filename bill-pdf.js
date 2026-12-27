/* Render the bill in the browser so names and currency keep their Unicode glyphs. */
const BillPDF=(()=>{
 const money=n=>'₹'+(Number.isSafeInteger(n)?(n/100).toFixed(2):'--');
 function build({name,business,month,bill:b,reportAt,pending=0}){
  const canvas=document.createElement('canvas');canvas.width=1190;canvas.height=1684;
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('PDF rendering is unavailable in this browser');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#142033';ctx.textBaseline='top';
  let y=90;
  const line=(label,value,size=29)=>{
   ctx.font=`${size}px Arial, "Noto Sans", sans-serif`;
   const words=(String(label)+(value===undefined?'':String(value))).split(/\s+/);let row='';
   for(const word of words){const next=row?row+' '+word:word;
    if(row&&ctx.measureText(next).width>990){ctx.fillText(row,100,y);y+=size+15;row=word}else row=next;
   }
   ctx.fillText(row,100,y);y+=size+23;
  };
  ctx.fillStyle='#172554';ctx.fillRect(0,0,1190,40);ctx.fillStyle='#142033';line(String(business||'Business')+' • Monthly bill',undefined,42);ctx.fillStyle='#dbe4f0';ctx.fillRect(100,y,990,3);ctx.fillStyle='#142033';y+=25;
  line('Month: ',month);line('Member: ',name);line('Confirmed sessions: ',b.sessions);
  y+=25;line('Total bill: ',money(b.charges),36);line('Received: ',money(b.paid));
  line('Cash received: ',money(b.paymentModes?.cash||0));line('Online received: ',money(b.paymentModes?.online||0));line('Mode not recorded: ',money(b.paymentModes?.unspecified??b.paid));line('Credit: ',money(b.credit));
  ctx.fillStyle='#172554';line('Pending amount: ',money(b.balance),36);y+=25;
  line('Generated: ',reportAt?new Date(reportAt).toISOString().slice(0,16).replace('T',' ')+' UTC':'Unavailable',25);
  line('Pending portal marks not included: ',pending,25);
  line('Read-only statement from the business dashboard.',undefined,25);
  const jpg=atob(canvas.toDataURL('image/jpeg',.9).split(',')[1]);
  const objects=[
   '<< /Type /Catalog /Pages 2 0 R >>',
   '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
   '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>',
   '<< /Type /XObject /Subtype /Image /Width 1190 /Height 1684 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpg.length+' >>\nstream\n'+jpg+'\nendstream',
   '<< /Length 31 >>\nstream\nq 595 0 0 842 0 0 cm /Im1 Do Q\nendstream'
  ];
  let pdf='%PDF-1.4\n',offsets=[0];
  objects.forEach((obj,i)=>{offsets.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n'});
  const xref=pdf.length;
  pdf+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return Uint8Array.from(pdf,c=>c.charCodeAt(0));
 }
 function download(input){const blob=new Blob([build(input)],{type:'application/pdf'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='Attendance-Bill-'+input.month+'.pdf';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
 return {build,download};
})();
