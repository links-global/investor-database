// Shows an NDA or an investor statement, and a copy of what somebody signed. Shared by the investor's page and the app, and built from
// text nodes only, so nothing anyone types can run.
window.SIGNDOC=(()=>{
const el=(t,text,c)=>{const e=document.createElement(t);if(text)e.textContent=text;if(c)e.className=c;return e};
// **x** is bold. The Order's statements have to show the same words in bold.
const rich=(t,s)=>{const e=el(t);String(s).split('**').forEach((x,i)=>{if(x)e.append(i%2?el('b',x):x)});return e};
const text=s=>{const d=el('div',0,'sdoc');String(s).split(/\n+/).map(x=>x.trim()).filter(Boolean).forEach(x=>d.append(/^\d+\.\s+[A-Z][A-Z ,&/-]+$/.test(x)?el('h4',x):el('p',x)));return d};
const when=s=>new Date(s).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'})+' (UK time)';
const amount=(o,v)=>o.unit?o.unit+Number(v).toLocaleString('en-GB'):v;
const means=f=>{const o=el('ol',0,'means');o.type='a';f.means.forEach(x=>o.append(rich('li',x)));return o};
const promise=f=>[rich('p',f.declare),el('p','I understand that this means:'),means(f),rich('p',f.aware),rich('p',f.accept)];
const copy=q=>{const d=el('div',0,'sdoc'),x=q.doc;
  if(q.what==='nda')d.append(el('h3',x.title),...text(x.body).childNodes);
  else{const f=x.form;d.append(el('h3',f.title),rich('p',f.intro),el('p',f.lead));f.options.forEach(o=>{const v=x.answers[o.k];d.append(rich('p',`${o.k}) ${o.text}`),el('p',v==null?'No':'Yes. '+amount(o,v),'ans'))});d.append(...promise(f))}
  const s=el('div',0,'sigs'),a=el('div');a.append(el('b','Signed by '+q.name),el('p',[q.title,q.company&&'for '+q.company,q.address].filter(Boolean).join(', ')),el('p',when(q.at||q.signed_at)));s.append(a);
  if(q.what==='nda'){const o=el('div');o.append(el('b','Signed by '+x.signer),el('p',`${x.role}, for ${x.party}`),el('p',when(q.at||q.signed_at)));s.append(o)}
  d.append(s);return d};
// Prints one document on its own, which is also how to save it as a PDF.
const print=q=>{document.getElementById('sprint')?.remove();const d=copy(q);d.id='sprint';document.body.append(d);document.body.classList.add('sprinting');const off=()=>{document.body.classList.remove('sprinting');d.remove()};addEventListener('afterprint',off,{once:true});window.print()};
document.head.append(el('style',`.sdoc h3{font-size:18px;margin:0 0 12px}.sdoc h4{font-size:15px;margin:18px 0 6px}.sdoc p{margin:0 0 9px;overflow-wrap:anywhere}.sdoc .ans{font-weight:600;padding-left:20px}.means{padding-left:26px;margin:0 0 10px}.means li{display:list-item;border:0;padding:3px 0;min-height:0}.means li b{display:inline}.sigs{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px;border-top:1px solid #aab6c6;margin-top:18px;padding-top:14px}.sigs p{margin:2px 0}#sprint{display:none}@media print{body.sprinting>*:not(#sprint){display:none!important}body.sprinting{background:#fff}body.sprinting>#sprint{display:block;font:12pt/1.45 Georgia,serif;color:#000}}`));
return {el,rich,text,copy,print,promise,when}})();
