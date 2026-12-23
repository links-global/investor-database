// Duplicates: pairs of firms or people that may be the same. The database does the merge and keeps what it replaced, so it can be undone.
window.DUPLICATES=(sb,b)=>{
const {$,esc,num,toast,fail,ask,who,isAdmin}=b;
let D={pairs:[],merged:[]},shown=20;
const key=p=>[p.kind,p.keep.id,p.gone.id].join('-'),site=x=>String(x.info||'').split(' · ')[0];
async function load(){const {data,error}=await sb.rpc('find_duplicates');if(error)return fail(error);D=data||{pairs:[],merged:[]};draw()}
const facts=(x,k)=>[k==='firm'?`${num(x.people)} ${x.people===1?'person':'people'}`:'',x.history?`${num(x.history)} in contact history`:'no contact history',x.status&&!/^(new|Not contacted)$/.test(x.status)?esc(x.status):''].filter(Boolean).join(' · ');
const web=x=>/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(site(x))?`<a href="https://${esc(site(x))}" target="_blank" rel="noopener">${esc(site(x))}</a>${esc(x.info.slice(site(x).length))}`:esc(x.info);
const fuller=({keep:a,gone:g})=>a.history!==g.history||a.people!==g.people||/^no website/.test(g.info)!==/^no website/.test(a.info);
const side=(x,k,best)=>`<div class="dside"><button class="lnk" data-firm="${x.firm_id}">${esc(x.name)}</button>${best?' <span class="pill ok">Fuller record</span>':''}<div class="muted">${k==='firm'?web(x):esc(x.info)}</div><div class="muted">${facts(x,k)}</div></div>`;
function draw(){const l=D.pairs,adm=isAdmin();
  $('duBody').innerHTML=(l.length?`<section class="block"><header><h2>Might be the same</h2><p>${adm?'Check the websites, then merge or keep both':'An admin can merge these. You can mark pairs that are different.'}</p><span class="n">${num(l.length)}</span></header>${l.slice(0,shown).map(p=>`<div class="row dpair" data-k="${key(p)}">${side(p.keep,p.kind,fuller(p))}${side(p.gone,p.kind)}<div class="act">${adm?`<button class="sbtn pri" data-dm="${key(p)}">Merge</button>`:''}<button class="sbtn" data-dk="${key(p)}">Keep both</button></div></div>`).join('')}${l.length>shown?'<div class="row"><button class="sbtn" data-dmore="1">Show more</button></div>':''}</section>`:'<div class="panel empty" style="margin-bottom:18px">No duplicates to check.</div>')+
   (D.merged.length?`<section class="block"><header><h2>Merged</h2><p>The latest 50. Undo puts both records back as they were.</p></header>${D.merged.map(m=>`<div class="row"><div class="tx" style="cursor:default"><b>${esc(m.kept_name)}</b><div>${m.gone_name===m.kept_name?'Two records with this name':'Was also \u201c'+esc(m.gone_name)+'\u201d'} · by ${m.by_email==='Claude'?'Claude':who(m.by_email)} · ${new Date(m.at).toLocaleDateString('en-GB',{day:'numeric',month:'short'})}</div></div>${adm?`<div class="act"><button class="sbtn" data-du="${m.id}">Undo</button></div>`:''}</div>`).join('')}</section>`:'')}
const run=async(f,p,m)=>{const {error}=await sb.rpc(f,p);if(error){fail(error);return false}toast(m);await load()};
$('v-duplicates').addEventListener('click',e=>{const d=e.target.closest('button')?.dataset;if(!d)return;const p=D.pairs.find(x=>key(x)===(d.dm||d.dk));
  if(d.dmore){shown+=20;return draw()}
  if(d.du)return run('undo_merge',{p_id:+d.du},'Undone. Both records are back.');
  if(!p)return;
  if(d.dk)return run('keep_both',{p_kind:p.kind,p_a:p.keep.id,p_b:p.gone.id},'Kept both');
  const opt=(x,on)=>`<label class="ck"><input type="radio" name="duK" value="${x.id}" ${on?'checked':''}><span><b>${esc(x.name)}</b><br><span class="muted">${esc(x.info)}</span></span></label>`;
  ask('Which record do you want to keep?',`<div>${opt(p.keep,1)}${opt(p.gone)}</div><p style="margin:0">Everything from the other one moves across: people, contact history, deals and notes. You can undo this.</p>`,'Merge',()=>{const k=+$('mdBody').querySelector('[name=duK]:checked').value;return run('merge_records',{p_kind:p.kind,p_keep:k,p_gone:k===p.keep.id?p.gone.id:p.keep.id},'Merged')})});
return {load}};
