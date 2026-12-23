// Agreements: NDAs, introducer agreements and other papers, from sent to signed. Signing happens elsewhere; this shows what is still
// out, keeps the signed copy, and the database moves the firm along its board.
window.AGREEMENTS=(sb,b)=>{
const {$,esc,num,toast,fail,ask,who,dayOf}=b;
const ok=({data,error})=>{if(error)throw error;return data},guard=f=>async(...a)=>{try{return await f(...a)}catch(e){fail(e);return false}};
const KIND={nda:'NDA',introducer:'Introducer agreement',other:'Other'},WARN=30,COLS='*,firms(name,kind),contacts(name),products(name)';
let list=[],show='out';
const plus=n=>{const d=new Date(b.day()+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)},days=d=>Math.round((new Date(b.day())-new Date(d))/864e5);
const keep=l=>{l.forEach(a=>{const k=list.findIndex(x=>x.id===a.id);k<0?list.push(a):list[k]=a});return l},find=id=>list.find(a=>a.id===+id);
const name=a=>a.title||KIND[a.kind],mine=a=>a.owner===b.me().email;
const fetchAll=async firm=>{let q=sb.from('agreements').select(COLS).order('sent_on',{ascending:false}).limit(1000);if(firm)q=q.eq('firm_id',firm);return keep(ok(await q))};
const state=a=>a.state==='signed'?`Signed ${dayOf(a.signed_on)}${a.expires_on?a.expires_on<b.day()?` · <span class="late">ended ${dayOf(a.expires_on)}</span>`:` · ends ${dayOf(a.expires_on)}`:''}${a.signature_id?' online':a.path?'':' · no copy saved'}`:a.state==='declined'?'Not going ahead':`Sent ${dayOf(a.sent_on)}${days(a.sent_on)>=7?` · <span class="late">${num(days(a.sent_on))} days without a signature</span>`:', waiting for them to sign'}`;
const btn=(k,v,t,c='')=>`<button class="sbtn ${c}" data-ag="${k}:${v}">${t}</button>`;
const acts=a=>a.state==='sent'?btn('signed',a.id,'Mark signed','pri')+btn('edit',a.id,'Edit'):(a.signature_id?b.sign.viewBtn(a.signature_id):a.path?btn('file',a.id,'Download'):a.state==='signed'?btn('copy',a.id,'Add signed copy'):'')+btn('edit',a.id,'Edit');
const row=(a,x,firm=true)=>`<div class="row"><div class="tx" ${firm?`data-firm="${a.firm_id}"`:'style="cursor:default"'}><b>${esc(firm?a.firms?.name||'':name(a))}</b>${firm?', '+esc(name(a)):''}<div>${[a.contacts?.name&&esc(a.contacts.name),a.products?.name&&esc(a.products.name),state(a),mine(a)?'':who(a.owner)].filter(Boolean).join(' · ')}</div></div><div class="act">${x??acts(a)}</div></div>`;
const block=(t,sub,l)=>l.length?`<section class="block"><header><h2>${t}</h2><p>${sub}</p><span class="n">${num(l.length)}</span></header>${l.join('')}</section>`:'';

/* ---------- blocks for other pages ---------- */
const quiet=async(f,none)=>{try{return await f()}catch(e){console.error(e.message);return none}};
// An ending agreement stops being a worry once a newer one of the same kind is on record.
const ending=(l,all)=>l.filter(a=>a.state==='signed'&&a.expires_on&&a.expires_on<=plus(WARN)&&!all.some(x=>x.firm_id===a.firm_id&&x.kind===a.kind&&x.product_id===a.product_id&&x.state!=='declined'&&x.id>a.id));
const waiting=me=>quiet(async()=>{const all=await fetchAll(),l=all.filter(a=>!me||mine(a));return {chase:l.filter(a=>a.state==='sent'&&a.chase_on<=b.day()),end:ending(l,all)}},{chase:[],end:[]});
const todayHtml=t=>!t?'':block('Agreements not signed yet','A quick nudge often does it',t.chase.map(a=>row(a,(a.contact_id?btn('email',a.id,'Email','pri'):'')+btn('signed',a.id,'Mark signed')+btn('later',a.id,'Leave it a week'))))+block('Agreements ending','Renew them, or change the end date',t.end.map(a=>row(a,btn('renew',a.id,'Record a new one','pri')+btn('edit',a.id,'Edit'))));
const firmHtml=id=>quiet(async()=>{const l=await fetchAll(id);return `<div class="sec"><h3>Agreements</h3>${l.map(a=>row(a,undefined,false)).join('')}<div class="bar1" style="margin-top:6px"><button class="sbtn" data-ag="add:${id}">Record an agreement</button></div></div>`},'');

/* ---------- the list, under Documents ---------- */
const load=guard(async()=>{list=[];await fetchAll();draw()});
function draw(){const g={out:list.filter(a=>a.state==='sent'),signed:list.filter(a=>a.state==='signed'),no:list.filter(a=>a.state==='declined')},l=g[show];
 $('agBody').innerHTML=`<div class="bar1" style="margin:0 0 16px"><div class="segs" role="group" aria-label="Which agreements">${[['out','Waiting'],['signed','Signed'],['no','Not going ahead']].map(([k,t])=>`<button data-agshow="${k}" class="${show===k?'on':''}" aria-pressed="${show===k}">${t} ${num(g[k].length)}</button>`).join('')}</div></div>
 ${l.length?`<section class="block">${l.map(a=>row(a)).join('')}</section>`:`<div class="panel empty">${show==='out'?'Nothing is waiting for a signature. Open a firm and press Record an agreement when you send one.':'None yet.'}</div>`}`}
const done=()=>{if(!$('v-docs').classList.contains('hide')&&!$('agBody').classList.contains('hide'))load();b.reload()};

/* ---------- recording and changing ---------- */
const field=(id,l,h)=>`<div><label for="${id}">${l}</label>${h}</div>`,date=(id,l,v,o='')=>field(id,l,`<input type="date" id="${id}" value="${v||''}" ${o}>`);
const file=l=>field('agF',l,'<input type="file" id="agF" accept=".pdf,.docx,.doc,.png,.jpg,.jpeg">');
const upload=async f=>{if(!f)return null;const ext=(f.name.match(/\.(pdf|docx?|png|jpe?g)$/i)||[''])[0].toLowerCase();if(!ext)throw new Error('Use a PDF, Word file or picture');if(f.size>52428800)throw new Error('That file is over 50 MB');
 const path=`agreements/${crypto.randomUUID()}${ext}`;ok(await sb.storage.from('docs').upload(path,f,{contentType:f.type||'application/octet-stream'}));return path};
// Saves the file first, and takes it away again if the record can't be saved.
const withFile=async(f,save)=>{const path=await upload(f);try{return await save(path)}catch(e){if(path)await sb.storage.from('docs').remove([path]);throw e}};
const form=guard(async(firm,a,was)=>{const [f,ps,rs,prods]=await Promise.all([sb.from('firms').select('name,kind').eq('id',firm).single().then(ok),sb.from('contacts').select('id,name').eq('firm_id',firm).order('name').then(ok),sb.from('raise_firms').select('product_id').eq('firm_id',firm).then(ok),sb.from('products').select('id,name').order('created_at').then(ok)]);
 const v=a||was||{},kind=v.kind||(f.kind==='Introducer'?'introducer':'nda'),prod=v.product_id??(rs.length===1?rs[0].product_id:null),signed=a?.state==='signed',lock=signed&&!b.isAdmin();
 ask(a?name(a):'Record an agreement',`<p class="muted" style="margin:0">${a?esc(f.name):`For ${esc(f.name)}. Send it for signing the way you do now, then keep track of it here.`}</p>
  ${a?'':field('agK','What is it?',`<select id="agK">${Object.entries(KIND).map(([k,t])=>`<option value="${k}" ${k===kind?'selected':''}>${t}</option>`).join('')}</select>`)}
  <div id="agTB" class="${kind==='other'?'':'hide'}">${field('agT','Name',`<input id="agT" maxlength="160" value="${esc(v.title||'')}">`)}</div>
  <div id="agPB" class="${kind==='introducer'?'hide':''}">${field('agP','Which raise?',`<select id="agP"><option value="">Not for one raise</option>${prods.map(p=>`<option value="${p.id}" ${p.id===prod?'selected':''}>${esc(p.name)}</option>`).join('')}</select>`)}</div>
  ${field('agC','Who signs?',`<select id="agC"><option value="">Not sure yet</option>${ps.map(p=>`<option value="${p.id}" ${p.id===v.contact_id?'selected':''}>${esc(p.name)}</option>`).join('')}</select>`)}
  <div class="two">${date('agS','Sent on',a?a.sent_on:b.day(),`required max="${b.day()}"`)}${date('agE','Ends on, if it does',a?.expires_on)}</div>
  ${a?field('agO','Where is it?',`<select id="agO" ${lock?'disabled':''}>${[['sent','Waiting for them to sign'],['signed','Signed'],['declined','Not going ahead']].map(([k,t])=>`<option value="${k}" ${k===a.state?'selected':''}>${t}</option>`).join('')}</select>`):'<label class="ckl"><input type="checkbox" id="agY"><div>It\u2019s already signed</div></label>'}
  <div id="agDB" class="${signed?'':'hide'}">${date('agD','Signed on',a?.signed_on||b.day(),`max="${b.day()}" ${lock?'disabled':''}`)}${a?.path||a?.signature_id?'':file('Signed copy, if you have it')}</div>
  ${field('agN','Note',`<textarea id="agN" maxlength="500">${esc(a?.note||'')}</textarea>`)}${a&&(b.isAdmin()||(!signed&&mine(a)))?`<button type="button" class="sbtn" id="agX">Delete</button>`:''}`,'Save',guard(async()=>{
   const k=a?a.kind:$('agK').value,st=a?$('agO').value:$('agY').checked?'signed':'sent',title=k==='other'?$('agT').value.trim():null,ends=$('agE').value||null,sent=$('agS').value,on=st==='signed'?$('agD').value:null;
   if(k==='other'&&!title){toast('Give it a name');return false}if(st==='signed'&&!on){toast('Add the date it was signed');return false}if(on&&on<sent){toast('It can\u2019t be signed before it was sent');return false}if(ends&&ends<=sent){toast('The end date has to be after it was sent');return false}
   const u={title,contact_id:+$('agC').value||null,product_id:k==='introducer'?null:+$('agP').value||null,sent_on:sent,expires_on:ends,note:$('agN').value.trim()||null,state:st,signed_on:on};
   await withFile(st==='signed'?$('agF')?.files[0]:null,async p=>{if(p)u.path=p;ok(await(a?sb.from('agreements').update(u).eq('id',a.id):sb.from('agreements').insert({...u,kind:k,firm_id:firm})))});toast('Saved');done()}));
 const vis=()=>{const k=a?a.kind:$('agK').value;$('agTB').classList.toggle('hide',k!=='other');$('agPB').classList.toggle('hide',k==='introducer');$('agDB').classList.toggle('hide',!(a?$('agO').value==='signed':$('agY').checked))};
 ['agK','agO','agY'].forEach(i=>{if($(i))$(i).onchange=vis});vis();
 if($('agX'))$('agX').onclick=()=>ask('Delete this record?',`<p>${a.path?'The signed copy goes too. ':''}Use Not going ahead if you want to keep the history.</p>`,'Delete',guard(async()=>{const gone=ok(await sb.from('agreements').delete().eq('id',a.id).select('id'));if(!gone.length)throw new Error('Only an admin can delete this');if(a.path)await sb.storage.from('docs').remove([a.path]);list=list.filter(x=>x.id!==a.id);toast('Deleted');done()}))});
const signed=(a,late)=>ask(late?'Add the signed copy':'It\u2019s signed',`<p class="muted" style="margin:0">${esc(name(a))}, ${esc(a.firms?.name||'')}</p>${late?'':`<div class="two">${date('agD','Signed on',b.day(),`required min="${a.sent_on}" max="${b.day()}"`)}${date('agE','Ends on, if it does',a.expires_on)}</div>`}${file(late?'File':'Signed copy, if you have it')}`,'Save',guard(async()=>{const f=$('agF').files[0];if(late&&!f){toast('Choose the file');return false}
 await withFile(f,async p=>{ok(await sb.from('agreements').update({...(late?{}:{state:'signed',signed_on:$('agD').value,expires_on:$('agE').value||null}),...(p?{path:p}:{})}).eq('id',a.id))});toast(late?'Saved':a.kind==='introducer'?'Signed. They\u2019ve moved to Signed on the introducer board':'Marked as signed');done()}));
const H={add:id=>form(+id),edit:id=>form(find(id).firm_id,find(id)),renew:id=>form(find(id).firm_id,null,find(id)),signed:id=>signed(find(id)),copy:id=>signed(find(id),true),email:id=>b.compose([find(id).contact_id]),
 later:guard(async id=>{ok(await sb.from('agreements').update({chase_on:plus(7)}).eq('id',+id));toast('Back in a week');done()}),
 file:guard(async id=>{const a=find(id),ext=a.path.split('.').pop(),r=ok(await sb.storage.from('docs').createSignedUrl(a.path,60,{download:`${a.firms?.name||''} ${name(a)}.${ext}`.replace(/[^\w .-]/g,' ').trim()}));location.href=r.signedUrl})};
document.addEventListener('click',e=>{const x=e.target.closest('[data-ag]');if(x){e.stopPropagation();const [k,v]=x.dataset.ag.split(':');return H[k](v)}
 const s=e.target.closest('[data-agshow]');if(s){show=s.dataset.agshow;return draw()}
 const t=e.target.closest('[data-dctab]');if(t){const on=t.dataset.dctab==='ag';document.querySelectorAll('[data-dctab]').forEach(y=>{y.classList.toggle('on',y===t);y.setAttribute('aria-pressed',y===t)});$('dcBox').classList.toggle('hide',t.dataset.dctab!=='lib');$('agBody').classList.toggle('hide',!on);if(on)load()}});
return {waiting,todayHtml,firmHtml,load:()=>{if(!$('agBody').classList.contains('hide'))load()}}};
