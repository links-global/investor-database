// Duplicates: pairs of firms or people that may be the same, side by side. The database does the merge and keeps what it
// replaced, so it can be undone.
window.DUPLICATES=(sb,b)=>{
const {$,esc,num,toast,fail,ask,who,isAdmin,safeUrl}=b;
let D={pairs:[],merged:[]},shown=10,others=false;const picks={};
const key=p=>[p.kind,p.keep.id,p.gone.id].join('-'),low=x=>String(x??'').trim().toLowerCase();
const li=x=>low(x.linkedin).replace(/[?#].*$/,'').replace(/\/+$/,'').replace(/^.*\/(company|in)\//,''),plural=(n,w,p)=>`${num(n)} ${n===1?w:p||w+'s'}`;
const when=d=>new Date(d).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
// What the two records say about each other. Two separate LinkedIn pages is the clearest sign of two separate firms.
function judge(p){const [t,l,w]=compare(p),a=low(p.keep.listed),g=low(p.gone.listed);
  return [t,l,t!=='other'&&a&&g&&a!==g?w+' One is listed as an investor and the other as an introducer, so keep the one that fits how you\u2019ll work with them.':w]}
function compare(p){const a=p.keep,g=p.gone;if(p.kind==='person')return ['same','Same person','They have the same name or LinkedIn profile, at the same firm.'];
  const la=li(a),lg=li(g),city=low(a.city)&&low(a.city)===low(g.city),webs=low(a.web)&&low(g.web);
  if(la&&la===lg)return ['same','Same firm','Both records link to the same LinkedIn page.'];
  if(la&&lg&&!city)return ['other','Looks like two firms','They share a name, but each has its own LinkedIn page.'];
  if(la&&lg)return ['check','Not sure',`Both are in ${esc(a.city)}, but each has its own LinkedIn page. Look at the websites.`];
  if(!webs)return ['likely','Probably the same firm','Same name and country, and nothing else disagrees. One record has no website.'];
  return ['check','Not sure','Same name and country, but the websites are different. Open both to compare.']}
const RANK={same:0,likely:1,check:2};
async function load(){const {data,error}=await sb.rpc('find_duplicates');if(error)return fail(error);D=data||{pairs:[],merged:[]};D.pairs.forEach(p=>p.j=judge(p));D.pairs.sort((x,y)=>(RANK[x.j[0]]??9)-(RANK[y.j[0]]??9));draw()}
const link=(u,t)=>{const s=safeUrl(u);return s?`<a href="${esc(s)}" target="_blank" rel="noopener">${esc(t)}</a>`:esc(t)};
const web=x=>/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(x.web||'')?link('https://'+x.web,x.web):esc(x.web||'');
const contact=x=>x.history?`${plural(x.history,'entry','entries')}${x.last_on?', last '+when(x.last_on):''}`:'';
const ROWS={firm:[['Listed as',x=>esc([x.listed,x.type].filter(Boolean).join(': '))],['Website',web],['LinkedIn',x=>x.linkedin?link(x.linkedin,decodeURIComponent(li(x).replace(/%(?![0-9a-f]{2})/gi,'%25'))):''],['Based in',x=>esc([x.city,x.country].filter(Boolean).join(', '))],['Staff',x=>x.staff?num(x.staff):''],
   ['People',x=>x.people?(x.names||[]).map(esc).join('<br>')+(x.people>(x.names||[]).length?`<br>and ${num(x.people-(x.names||[]).length)} more`:''):''],['Deals found',x=>x.deals?num(x.deals):''],['Contact history',contact],['Notes',x=>esc(x.about||'')],['Came from',x=>esc(x.source||'')]],
  person:[['Job',x=>esc(x.title||'')],['Firm',x=>esc(x.firm||'')],['Email',x=>esc(x.email||'')],['Phone',x=>esc(x.phone||'')],['LinkedIn',x=>x.linkedin?link(x.linkedin,'Profile'):''],['Based in',x=>esc([x.city,x.country].filter(Boolean).join(', '))],['Contact history',contact],['Came from',x=>esc(x.source||'')]]};
const kept=p=>picks[key(p)]===p.gone.id?[p.gone,p.keep]:[p.keep,p.gone];
// Said in words, so nobody has to guess what the button does.
function result(p){const [k,g]=kept(p),n=k.people+g.people,h=k.history+g.history,f=p.kind==='firm',gains=f?[!k.web&&g.web&&'website',!k.linkedin&&g.linkedin&&'LinkedIn page',!k.staff&&g.staff&&'staff size'].filter(Boolean):[!k.email&&g.email&&'email',!k.phone&&g.phone&&'phone number',!k.linkedin&&g.linkedin&&'LinkedIn profile'].filter(Boolean);
  return `<b>If you merge:</b> one record called ${esc(k.name)}${f&&(k.listed||k.type)?`, listed as ${esc([k.listed,k.type].filter(Boolean).join(': '))}`:''}${f?`, with ${n?plural(n,'person','people'):'no people yet'} and ${h?plural(h,'contact history entry','contact history entries'):'no contact history'}`:h?`, with ${plural(h,'contact history entry','contact history entries')}`:''}.${gains.length?` It takes the ${gains.join(' and ')} from the other one.`:''}${f&&low(k.listed)!==low(g.listed)&&k.listed&&g.listed?` It will no longer be listed as an ${esc(low(g.listed))}.`:''} You can undo it.`}
function card(p){const adm=isAdmin(),k=key(p),a=p.keep,g=p.gone,[kp]=kept(p),tone={same:'ok',likely:'ok',check:'warnp',other:''}[p.j[0]];
  const rows=ROWS[p.kind].map(([l,f])=>[l,f(a),f(g)]).filter(r=>r[1]||r[2]),none='<span class="muted">Nothing recorded</span>';
  const head=(x,n)=>`<th scope="col"><button class="lnk" data-firm="${x.firm_id}" aria-label="Open record ${n}: ${esc(x.name)}">${esc(x.name)}</button><span>Record ${n}</span>${adm?`<label class="ck"><input type="radio" name="k-${k}" data-keep="${k}" value="${x.id}" ${x.id===kp.id?'checked':''}>Keep this one</label>`:''}</th>`;
  return `<section class="block dpair" data-k="${k}"><header><h2>${esc(a.name)}</h2><span class="pill ${tone}">${p.j[1]}</span></header><p class="dwhy">${p.j[2]}</p>
   <div class="dtab"><table><thead><tr><td></td>${head(a,1)}${head(g,2)}</tr></thead><tbody>${rows.map(([l,x,y])=>`<tr class="${x===y?'eq':''}"><th scope="row">${l}</th><td>${x||none}</td><td>${y||none}</td></tr>`).join('')}</tbody></table></div>
   <div class="dend">${adm?`<p data-res="${k}">${result(p)}</p>`:'<p>An admin can merge these. You can mark them as two different records.</p>'}<div class="bar1">${adm?`<button class="btn ${p.j[0]==='other'||p.j[0]==='check'?'':'pri'}" data-dm="${k}">Merge into one</button>`:''}<button class="btn" data-dk="${k}">${p.kind==='firm'?'They\u2019re different firms':'They\u2019re different people'}</button></div></div></section>`}
function draw(){const adm=isAdmin(),l=D.pairs.filter(p=>p.j[0]!=='other'),o=D.pairs.filter(p=>p.j[0]==='other');
  $('duBody').innerHTML=(l.length?`<h2 class="dh">${plural(l.length,'pair')} to decide</h2>${l.slice(0,shown).map(card).join('')}${l.length>shown?`<p><button class="btn" data-dmore="1">Show ${num(Math.min(10,l.length-shown))} more</button></p>`:''}`:'<div class="panel empty" style="margin-bottom:18px">Nothing to decide.</div>')+
   (o.length?`<section class="block"><header><h2>Same name, different firms</h2><span class="n">${num(o.length)}</span></header><div class="row"><div class="tx" style="cursor:default"><div>Each of these has its own LinkedIn page, so they look like separate firms. You don\u2019t need to do anything.</div></div><button class="sbtn" data-dother="1" aria-expanded="${others}">${others?'Hide':'Show them'}</button></div>${others?o.map(p=>`<div class="row"><div class="tx" style="cursor:default"><b>${esc(p.keep.name)}</b><div>${[p.keep,p.gone].map(x=>[web(x),esc(x.city||x.country||'')].filter(Boolean).join(', ')).join(' &nbsp;and&nbsp; ')}</div></div><div class="act"><button class="sbtn" data-dopen="${key(p)}">Compare</button></div></div>`).join(''):''}</section>`:'')+
   (D.merged.length?`<section class="block"><header><h2>Merged</h2><p>The latest 50. Undo puts both records back as they were.</p></header>${D.merged.map(m=>`<div class="row"><div class="tx" style="cursor:default"><b>${esc(m.kept_name)}</b><div>${m.gone_name===m.kept_name?'Two records with this name':'Was also \u201c'+esc(m.gone_name)+'\u201d'} · by ${m.by_email==='Claude'?'Claude':who(m.by_email)} · ${new Date(m.at).toLocaleDateString('en-GB',{day:'numeric',month:'short'})}</div></div>${adm?`<div class="act"><button class="sbtn" data-du="${m.id}">Undo</button></div>`:''}</div>`).join('')}</section>`:'')}
const run=async(f,p,m)=>{const {error}=await sb.rpc(f,p);if(error){fail(error);return false}toast(m);await load()};
const find=k=>D.pairs.find(x=>key(x)===k);
$('v-duplicates').addEventListener('change',e=>{const r=e.target.closest('[data-keep]');if(!r)return;const p=find(r.dataset.keep);picks[key(p)]=+r.value;$('v-duplicates').querySelector(`[data-res="${key(p)}"]`).innerHTML=result(p)});
$('v-duplicates').addEventListener('click',async e=>{const t=e.target.closest('button'),d=t?.dataset;if(!d)return;
  if(d.dmore){shown+=10;return draw()}
  if(d.dother){others=!others;return draw()}
  if(d.dopen){const p=find(d.dopen);return t.closest('.row').outerHTML=card(p)}
  if(d.du)return run('undo_merge',{p_id:+d.du},'Undone. Both records are back.');
  const p=find(d.dm||d.dk);if(!p)return;
  if(d.dk){t.disabled=true;await run('keep_both',{p_kind:p.kind,p_a:p.keep.id,p_b:p.gone.id},'Kept as two records');t.disabled=false;return}
  const [k,g]=kept(p),go=()=>run('merge_records',{p_kind:p.kind,p_keep:k.id,p_gone:g.id},'Merged. You can undo it at the bottom of this page.');
  if(['same','likely'].includes(p.j[0])){t.disabled=true;await go();t.disabled=false;return}
  ask('Are you sure they\u2019re the same firm?',`<p style="margin:0">${p.j[2]}</p><p style="margin:0">${result(p)}</p>`,'Merge',go)});
return {load}};
