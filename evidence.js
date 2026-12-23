// Proof of investor status: what was checked, who checked it and when it runs out. For firms on a raise and for the people introducers bring.
window.EVIDENCE=(sb,b)=>{
const {$,esc,num,toast,fail,ask,who,dayOf}=b;
const ok=({data,error})=>{if(error)throw error;return data},guard=f=>async(...a)=>{try{return await f(...a)}catch(e){fail(e);return false}};
const WARN=30,OUT=['Passed','Not going ahead'],btn=(k,v,t,c='')=>`<button type="button" class="sbtn ${c}" data-ev="${k}:${v}">${t}</button>`;
const BASIS={Professional:['On the FCA register','On another regulator\u2019s register','Large company or fund, from its accounts','Signed professional client statement'],'High net worth':['Signed high net worth statement','Letter from their accountant or adviser'],Sophisticated:['Signed sophisticated investor statement','Certificate from an authorised firm']};
const add=(d,m)=>{const x=new Date(d+'T12:00:00Z'),day=x.getUTCDate();x.setUTCMonth(x.getUTCMonth()+m);if(x.getUTCDate()<day)x.setUTCDate(0);return x.toISOString().slice(0,10)},soon=()=>{const x=new Date(b.day()+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+WARN);return x.toISOString().slice(0,10)};
let seen=[];const keep=l=>{seen=[...seen.filter(x=>!l.some(y=>y.id===x.id)),...l];return l},find=id=>seen.find(x=>x.id===+id);
const latest=l=>l.reduce((a,x)=>!a||x.expires_on>a.expires_on?x:a,null);
const ends=e=>e.expires_on<b.day()?`<span class="late">ran out ${dayOf(e.expires_on)}</span>`:e.expires_on<=soon()?`<span class="late">runs out ${dayOf(e.expires_on)}</span>`:`good until ${dayOf(e.expires_on)}`;
const row=e=>`<div class="row"><div class="tx" style="cursor:default"><b>${esc(e.status)}</b>, ${esc(e.basis)}<div>Checked by ${who(e.checked_by)==='You'?'you':who(e.checked_by)} on ${dayOf(e.created_at)} · ${ends(e)}${e.note?' · '+esc(e.note):''}</div></div><div class="act">${btn('open',e.id,'Open proof')}${b.isAdmin()?btn('del',e.id,'Delete'):''}</div></div>`;
const list=l=>keep(l).sort((x,y)=>y.expires_on.localeCompare(x.expires_on)||y.id-x.id).map(row).join('');

/* ---------- on a firm's record ---------- */
const firmHtml=async id=>{try{const [l,r]=await Promise.all([sb.from('investor_evidence').select('*').eq('firm_id',id).then(ok),sb.from('raise_firms').select('stage,checks').eq('firm_id',id).then(ok)]);if(!l.length&&!r.length)return '';
 return `<div class="sec"><h3>Proof of investor status</h3>${list(l)||`<p class="muted" style="margin:0 0 8px;font-size:14px">${r.some(x=>x.checks?.investor==='yes')?'<span class="late">Marked as a professional investor, but no proof is saved.</span>':'None saved yet.'}</p>`}<div class="bar1" style="margin-top:6px">${btn('firm',id,l.length?'Add newer proof':'Add proof')}</div></div>`}catch(e){console.error(e.message);return ''}};

/* ---------- on Today: proof that is missing, ending or has run out, for anyone still in play ---------- */
const waiting=async me=>{try{const mine=x=>!me||x.owner===b.me().email;const [e,r,i]=await Promise.all([sb.from('investor_evidence').select('id,firm_id,introduced_id,expires_on').order('expires_on',{ascending:false}).limit(1000).then(ok),
  sb.from('raise_firms').select('firm_id,stage,owner,firms(name)').eq('checks->>investor','yes').neq('stage','Passed').limit(1000).then(ok),sb.from('introduced_investors').select('id,name,stage,status,owner,firm_id,introducer_firms(firms(name))').neq('status','Not confirmed').neq('stage','Not going ahead').limit(1000).then(ok)]);
  const last=(k,id)=>latest(e.filter(x=>x[k]===id)),need=x=>!x.last||x.last.expires_on<=soon(),once=new Set();
  return [...r.filter(mine).filter(x=>!OUT.includes(x.stage)&&!once.has(x.firm_id)&&once.add(x.firm_id)).map(x=>({k:'firm',id:x.firm_id,firm_id:x.firm_id,name:x.firms?.name||'',last:last('firm_id',x.firm_id)})),
   ...i.filter(mine).map(x=>({k:'person',id:x.id,firm_id:x.firm_id,name:x.name,from:x.introducer_firms?.firms?.name,last:last('introduced_id',x.id)}))].filter(need).sort((x,y)=>(x.last?.expires_on||'0').localeCompare(y.last?.expires_on||'0'))}catch(e){console.error(e.message);return []}};
const todayHtml=l=>!l?.length?'':`<section class="block"><header><h2>Investor proof to sort</h2><p>Marked as a suitable investor, with no current proof saved</p><span class="n">${num(l.length)}</span></header>${l.slice(0,8).map(x=>`<div class="row"><div class="tx" data-firm="${x.firm_id}"><b>${esc(x.name)}</b>${x.from?`, from ${esc(x.from)}`:''}<div>${x.last?'Proof '+ends(x.last):'<span class="late">No proof saved</span>'}</div></div><div class="act">${btn(x.k,x.id,'Add proof','pri')}</div></div>`).join('')}${l.length>8?`<div class="row"><div class="tx" style="cursor:default"><div>And ${num(l.length-8)} more. They show here as you clear these.</div></div></div>`:''}</section>`;

/* ---------- adding and opening ---------- */
const field=(id,l,h)=>`<div><label for="${id}">${l}</label>${h}</div>`;
const form=(name,key,id,status,had='')=>{const firm=key==='firm_id',kinds=firm?['Professional']:Object.keys(BASIS);
 ask(`Proof for ${name}`,`${had}${firm?'<p class="muted" style="margin:0">Shows they are a professional or institutional investor. Saving it answers that question on every raise they are on.</p>':field('evS','What does it show?',`<select id="evS">${kinds.map(k=>`<option ${k===status?'selected':''}>${k}</option>`).join('')}</select>`)}
  ${field('evB','What did you check?','<input id="evB" list="evL" required maxlength="200" placeholder="Pick one or type your own"><datalist id="evL"></datalist>')}
  ${field('evU','Link to it, such as their page on the FCA register','<input id="evU" type="url" pattern="https://.*" maxlength="500" placeholder="https://register.fca.org.uk/…">')}
  ${field('evF','Or the file','<input type="file" id="evF" accept=".pdf,.docx,.doc,.png,.jpg,.jpeg">')}
  <div class="two">${field('evD','Date on it, or date you checked',`<input type="date" id="evD" required value="${b.day()}" max="${b.day()}">`)}${field('evE','Good until','<input type="date" id="evE" required>')}</div><p class="muted" id="evH" style="margin:0;font-size:13.5px"></p>
  ${field('evN','Note','<textarea id="evN" maxlength="500"></textarea>')}`,'Save proof',guard(async()=>{const f=$('evF').files[0],url=$('evU').value.trim()||null;if(!url&&!f){toast('Add a link or a file, so anyone can see what you checked');return false}
   if($('evE').value<=b.day()){toast('That has already run out. Ask them for a newer one');return false}
   let path=null;if(f){const ext=(f.name.match(/\.(pdf|docx?|png|jpe?g)$/i)||[''])[0].toLowerCase();if(!ext)throw new Error('Use a PDF, Word file or picture');if(f.size>52428800)throw new Error('That file is over 50 MB');path=`evidence/${crypto.randomUUID()}${ext}`;ok(await sb.storage.from('docs').upload(path,f,{contentType:f.type||'application/octet-stream'}))}
   try{ok(await sb.from('investor_evidence').insert({[key]:id,status:kind(),basis:$('evB').value.trim(),url,path,note:$('evN').value.trim()||null,dated_on:$('evD').value,expires_on:$('evE').value}))}catch(e){if(path)await sb.storage.from('docs').remove([path]);throw e}
   toast(firm?'Saved. They are confirmed as a professional investor':`Saved. Their status is ${kind()}`);b.reload()}));
 const kind=()=>$('evS')?.value||'Professional',set=()=>{const k=kind(),d=$('evD').value||b.day();$('evL').innerHTML=BASIS[k].map(x=>`<option value="${x}">`).join('');$('evE').max=add(d,k==='Professional'?60:12);$('evE').value=add(d,12);$('evH').textContent=k==='Professional'?'Set to a year, so someone looks again. Change it if you need to.':'A signed statement only counts for twelve months from its date.'};
 if($('evS'))$('evS').onchange=set;$('evD').onchange=set;set()};
const H={firm:guard(async id=>{const f=ok(await sb.from('firms').select('name').eq('id',+id).single());form(f.name,'firm_id',+id)}),
 person:guard(async id=>{const [p,l]=await Promise.all([sb.from('introduced_investors').select('name,status').eq('id',+id).single().then(ok),sb.from('investor_evidence').select('*').eq('introduced_id',+id).then(ok)]);form(p.name,'introduced_id',+id,p.status,l.length?`<div>${list(l)}</div>`:'')}),
 open:guard(async id=>{const e=find(id);if(!e.path)return window.open(e.url,'_blank','noopener');const r=ok(await sb.storage.from('docs').createSignedUrl(e.path,60,{download:`${e.status} proof ${e.dated_on}.${e.path.split('.').pop()}`}));location.href=r.signedUrl}),
 del:id=>{const e=find(id);ask('Delete this proof?','<p>Only do this if it was saved by mistake. Old proof is worth keeping as a record. Their investor status stays as it is, so change that too if it is wrong.</p>','Delete',guard(async()=>{const gone=ok(await sb.from('investor_evidence').delete().eq('id',e.id).select('id'));if(!gone.length)throw new Error('Only an admin can delete this');if(e.path)await sb.storage.from('docs').remove([e.path]);seen=seen.filter(x=>x.id!==e.id);toast('Deleted');b.reload()}))}};
document.addEventListener('click',e=>{const x=e.target.closest('[data-ev]');if(x){e.stopPropagation();const [k,v]=x.dataset.ev.split(':');return H[k](v)}});
return {firmHtml,waiting,todayHtml,button:id=>id?btn('person',id,'Proof of their status'):''}};
