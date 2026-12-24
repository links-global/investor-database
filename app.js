// The main app: sign-in, search, matching, firm and person panels, campaigns and imports. The CRM screens are in crm.js.
{
const SB_URL='https://mufmcxwekkpwwhbnlqgo.supabase.co', SB_KEY='sb_publishable_C_peVCxN8lEcohdvde52iQ_KD8RUyEJ', DOMAIN='@linksglobalpartners.com';
const sb=supabase.createClient(SB_URL,SB_KEY,{auth:{persistSession:true,detectSessionInUrl:true}});
// Sign-in emails always come back through this address, the one the sign-in service knows. GitHub passes it on to Links' own address.
const HOME='https://links-global.github.io/investor-database/';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const STATUSES=['Not contacted','Emailed','In progress','Meeting booked','Data room','Passed','Existing relationship','Competitor'];
const BOARD=['Emailed','In progress','Meeting booked','Data room','Existing relationship','Passed'];
const PAGE=50; let stats=null,me=null;
const toast=t=>{const e=$('toast');e.textContent=t;e.classList.remove('hide');clearTimeout(e._t);e._t=setTimeout(()=>e.classList.add('hide'),2600)};
const num=n=>n==null?'':Number(n).toLocaleString('en-GB');
const money=c=>({GBP:'£',USD:'$',EUR:'€'})[c||'GBP']||(c+' ');
const pill=s=>`<span class="pill s-${esc(s)}">${esc(s)}</span>`;
const debounce=(f,ms=250)=>{let t;return(...a)=>{clearTimeout(t);t=setTimeout(()=>f(...a),ms)}};
// Database messages people may run into, in plain words.
const PLAIN=[[/professional_before_data_room/,'Confirm they are a professional investor first'],[/status_before_review/,'Confirm the investor\u2019s status first, or move them back to Suitability check'],[/statement timeout/,'That search took too long. Try it with fewer filters.'],[/row-level security|permission denied/,'You don\u2019t have access to do that']];
const fail=e=>{console.error(e);const m=e?.message||'';toast(PLAIN.find(([r])=>r.test(m))?.[1]||m||'Something went wrong')};

/* ---------- auth ---------- */
const lmsg=(t,err)=>{const m=$('lMsg');m.textContent=t;m.className='msg'+(err?' err':'');};
const okEmail=e=>e.toLowerCase().endsWith(DOMAIN);
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();const email=$('lEmail').value.trim(),password=$('lPass').value;
  if(!okEmail(email))return lmsg('Please use your'+DOMAIN+' email.',1);
  if(!password)return lmsg('Enter your password, or use the sign-in link.',1);
  const {error}=await sb.auth.signInWithPassword({email,password}); if(error)lmsg(error.message.includes('confirmed')?'Please confirm your email first: check your inbox for the link from Supabase.':error.message,1)});
$('lUp').onclick=async()=>{const email=$('lEmail').value.trim(),password=$('lPass').value;
  if(!okEmail(email))return lmsg('Please use your'+DOMAIN+' email.',1);
  if(password.length<8)return lmsg('Choose a password of at least 8 characters.',1);
  const {data,error}=await sb.auth.signUp({email,password,options:{emailRedirectTo:HOME}});
  if(error)return lmsg(error.message,1);
  lmsg(data.session?'Account created.':'Check your inbox and click the confirmation link, then come back here and sign in.')};
$('lLink').onclick=async()=>{const email=$('lEmail').value.trim();if(!okEmail(email))return lmsg('Please use your'+DOMAIN+' email.',1);
  const {error}=await sb.auth.signInWithOtp({email,options:{emailRedirectTo:HOME}});
  lmsg(error?error.message:'Sign-in link sent. Open it on this device.',!!error)};
$('signOut').onclick=()=>sb.auth.signOut();
// Supabase can't be called from inside this callback, so the check runs just after it.
sb.auth.onAuthStateChange((_e,s)=>setTimeout(()=>show(s),0));
let booted=false;
let turn=0;
async function show(s){const n=++turn,same=s&&me&&s.user.id===me.id&&!$('app').classList.contains('hide');me=s?.user||null;let ok=me&&okEmail(me.email||'');
  if(me&&!ok){lmsg('This app is for Links Global Partners staff only.',1);return sb.auth.signOut()}
  if(!ok)sec.signedOut();else if(!same){ok=await sec.gate(s);if(n!==turn)return}
  $('login').classList.toggle('hide',!!ok);$('app').classList.toggle('hide',!ok);
  if(ok){$('whoami').textContent=me.email;shell.start(me);if(!booted){booted=true;boot()}}}

/* ---------- routing ---------- */
const views=['today','linkedin','security','emails','docs','team','firms','match','people','warm','backers','lists','pipeline','deals','import','duplicates','meetings','investments','outreach','menu'];
function route(){const h=location.hash.slice(1)==='contacts'?'people':location.hash.slice(1),intro=h==='introducers',v=intro?'firms':views.includes(h)?h:'today';
  if(v==='firms'){const st=FIND.firms.state,k=String(st.kinds||'');if(intro&&k!=='Introducer'){FIND.firms.state={kinds:['Introducer']};$('firms-q').value='';buildFilters('firms')}else if(!intro&&k==='Introducer'){delete st.kinds;buildFilters('firms')}
    $('firmsH').textContent=intro?'Introducers':'Find investors';$('raiseSel').textContent=intro?'Add to introducer pipeline':'Add to raise';$('regTabs').classList.toggle('hide',!intro);regTabs();$('firmsP').textContent=intro?'Wealth managers, IFAs, placement agents and introducers who can bring their clients to our deals. They are kept out of deal matching.':'Search family offices, private equity, lenders and real estate investors worldwide.'}
  if(firmPage){firmPage=0;$('drawer').classList.add('hide')}
  views.forEach(x=>$('v-'+x).classList.toggle('hide',x!==v));
  document.querySelectorAll('nav.side a').forEach(a=>{const on=a.dataset.v===(intro?'introducers':v);a.classList.toggle('on',on);on?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current')});scrollTo(0,0);
  ({firms:loadFirms,people:loadPeople,lists:loadLists,backers:loadRequests,warm:loadGmail,pipeline:()=>{loadBoard();crm.load('pipeline')},deals:loadDeals,security:()=>sec.load(),linkedin:()=>li.load(),duplicates:()=>dup.load(),meetings:()=>meet.load(),investments:()=>bridge.inv.load(),outreach:()=>bridge.out.load(),menu:()=>shell.load()})[v]?.();if(crm.views.includes(v))crm.load(v);else crm.badge()}
addEventListener('hashchange',route);
// Choosing the page you are already on closes the firm that is open over it.
document.querySelector('nav.side').addEventListener('click',e=>{const a=e.target.closest('a');if(a&&a.hash===(location.hash||'#today')&&firmPage)closePanel(true)});

async function boot(){
  await Promise.all([loadStats(),loadLists(),loadSaved(),loadAssets(),loadPitches()]);buildFilters('firms');buildFilters('people');route();gmailReturn();askBox.start();if(history.state?.firm)openFirm(history.state.firm);}

async function loadStats(retry){const {data,error}=await sb.rpc('db_stats');if(error||!data){if(!retry){await new Promise(z=>setTimeout(z,1500));return loadStats(1)}return fail(error||{message:'Could not load the filter lists. Refresh to try again.'})}stats=data;
  $('stats').innerHTML=[['Firms',num(data.firms)],['Introducers',num(data.introducers||0)],['People',num(data.contacts)],['With email',num(data.with_email)],['Countries',num(data.countries)]].map(([k,v])=>`<div class="stat"><b>${v}</b><span>${k}</span></div>`).join('');
}

/* ---------- firm and people search ---------- */
const safeUrl=u=>{try{const x=new URL(u);return /^https?:$/.test(x.protocol)?x.href:'#'}catch(_){return '#'}};
const newF=()=>({state:{},page:0,sel:new Set(),total:0,seq:0});
const FIND={firms:newF(),people:newF()};
let lists=[],saved=[],dealAssets=[];
async function loadAssets(){const {data,error}=await sb.from('deals').select('asset_class').limit(5000);if(error)return fail(error);dealAssets=[...new Set(data.map(d=>d.asset_class).filter(Boolean))].sort()}
const INTRO_RE=/(wealth manag|introducer|placement agent|financial advis|financial planner|\bIFA\b|capital advisor|corporate finance|private bank)/i;
const CATEGORIES=['Introducer','Wealth manager','Fund manager','Family office','Private equity / VC','Real estate investor','Lender / private credit','Institution','Other investor'];
const OFFERS=['Alternative investments','Loan notes & bonds','Whisky & wine','Real estate','EIS / SEIS & private equity','Renewables & green energy','Carbon credits','Storage & parking','Land & forestry','Precious metals','Crypto & digital assets','Art & collectibles','Private credit','Private equity','UK residential'];
const TYPE_SUGGEST=['Family office','Private equity / VC','Real estate investor','Specialist lender','Private credit','Wealth manager','IFA','Investment introducer','Property investment introducer','Alternative investment introducer','Fund manager','Placement agent','Private bank'];
document.body.insertAdjacentHTML('beforeend',`<datalist id="typeList">${TYPE_SUGGEST.map(t=>`<option value="${t}">`).join('')}</datalist>`);
const SENIOR=[['founder','Founder'],['partner','Partner'],['c-suite','C-suite'],['vice president','Vice president'],['director','Director']];
const FACETS=k=>{const types=Object.keys(stats?.by_type||{}).filter(t=>t!=='Other'),same=a=>a.map(x=>[x,x]);return k==='firms'?[
  ['proven','Deal history','flag',[['proven','Has a recorded deal'],['has_people','Has people listed'],['has_email','Has a contact email'],['warm','We know someone there'],['offer_proven','What they offer is checked, with a source']]],
  ['instruments','Has provided','multi',same(['Senior debt','Mezzanine','Equity','Funding line to lenders','Guarantee'])],['assets','Has backed','multi',same(dealAssets)],['deal','Deal size and year','deal'],
  ['categories','Category','multi',same(CATEGORIES)],['offers','What they offer or introduce','multi',same(OFFERS)],['kinds','Investors or introducers','multi',same(['Investor','Introducer'])],['regs','Regulated or unregulated','multi',same(['Regulated','Unregulated','Not checked'])],['types','Type','multi',same(types)],['countries','Country','multi',same(stats?.country_list||[]),1],['city','City','text','e.g. London'],['staff','Staff','range'],
  ['scales','Scale','multi',same(['Large institution','Specialist / mid-size'])],['segments','Source list','multi',same(stats?.segments||[])],['list','Our lists','list'],['statuses','Status','multi',same(STATUSES)]]:[
  ['proven','Firm and email','flag',[['proven','At a firm with a recorded deal'],['has_email','Has an email'],['warm','Already a LinkedIn connection']]],
  ['title','Job title','text','e.g. real estate, investment'],['seniority','Seniority','multi',SENIOR],['firm','Firm name','text','e.g. Maslow'],
  ['categories','Category','multi',same(CATEGORIES)],['offers','What they offer or introduce','multi',same(OFFERS)],['kinds','Investors or introducers','multi',same(['Investor','Introducer'])],['regs','Regulated or unregulated','multi',same(['Regulated','Unregulated','Not checked'])],['types','Firm type','multi',same(types)],['countries','Country','multi',same(stats?.country_list||[]),1],['city','City','text','e.g. London'],['staff','Firm staff','range'],
  ['instruments','Has provided','multi',same(['Senior debt','Mezzanine','Equity','Funding line to lenders','Guarantee'])],['assets','Has backed','multi',same(dealAssets)],['deal','Deal size and year','deal'],
  ['list','Our lists','list'],['statuses','Status','multi',same(STATUSES)]]};
function buildFilters(k){const st=FIND[k].state,open=new Set([...$(k+'-filters').querySelectorAll('details[open]')].map(d=>d.dataset.f));if(!open.size)['proven','categories','offers','kinds','regs','types','title','seniority',...(k==='firms'?['instruments','deal']:[])].forEach(x=>open.add(x));
  $(k+'-filters').innerHTML=FACETS(k).map(([f,label,kind,o,find])=>{const cur=st[f];let n=0,body='';
    if(kind==='flag'){n=o.filter(([x])=>st[x]==='1').length;body=o.map(([x,l])=>`<label class="ck"><input type="checkbox" data-flag="${x}" ${st[x]==='1'?'checked':''}>${esc(l)}</label>`).join('')}
    if(kind==='multi'){n=(cur||[]).length;const on=new Set(cur||[]);const ordered=[...o.filter(x=>on.has(x[0])),...o.filter(x=>!on.has(x[0]))];body=(f==='countries'?`<div class="two" role="group" aria-label="Include or exclude these countries"><button type="button" class="btn ${st.countries_mode==='exclude'?'':'pri'}" data-cmode="include" aria-pressed="${st.countries_mode!=='exclude'}">Only these</button><button type="button" class="btn ${st.countries_mode==='exclude'?'pri':''}" data-cmode="exclude" aria-pressed="${st.countries_mode==='exclude'}">Leave these out</button></div>`:'')+(find?`<input type="search" data-find aria-label="Find ${esc(label.toLowerCase())}" placeholder="Find" style="margin-top:8px">`:'')+`<div class="opts${o.length>20?' long':''}">${ordered.map(([v,l])=>`<label class="ck"><input type="checkbox" data-multi="${f}" value="${esc(v)}" ${on.has(v)?'checked':''}>${esc(l)}</label>`).join('')}</div>`}
    if(kind==='text'){n=cur?1:0;body=`<input data-text="${f}" aria-label="${esc(label)}" value="${esc(cur||'')}" placeholder="${esc(o)}" style="margin-top:8px">`}
    if(kind==='range'){n=st.staff_min||st.staff_max?1:0;body=`<div class="two"><input type="number" min="0" data-text="staff_min" aria-label="Minimum staff" placeholder="Min" value="${esc(st.staff_min||'')}"><input type="number" min="0" data-text="staff_max" aria-label="Maximum staff" placeholder="Max" value="${esc(st.staff_max||'')}"></div>`}
    if(kind==='deal'){n=st.deal_min||st.deal_max||st.deal_since?1:0;body=`<div class="two"><input type="number" min="0" data-text="deal_min" aria-label="Smallest deal, £m" placeholder="Min £m" value="${esc(st.deal_min||'')}"><input type="number" min="0" data-text="deal_max" aria-label="Largest deal, £m" placeholder="Max £m" value="${esc(st.deal_max||'')}"></div><input type="number" min="2000" max="2100" data-text="deal_since" aria-label="Deals since year" placeholder="Since year, e.g. 2024" value="${esc(st.deal_since||'')}" style="margin-top:8px">`}
    if(kind==='list'){n=cur?1:0;body=`<select data-text="list" aria-label="Our lists" style="margin-top:8px"><option value="">Any list</option>${lists.map(l=>`<option value="${l.id}" ${String(l.id)===String(cur)?'selected':''}>${esc(l.name)}</option>`).join('')}</select>`}
    return `<details data-f="${f}" ${open.has(f)||n?'open':''}><summary>${esc(label)}${f==='countries'&&st.countries_mode==='exclude'?' <span class="muted" style="font-weight:400">(leaving out)</span>':''}${n?`<span class="n">${n}</span>`:''}</summary>${body}</details>`}).join('')+`<button class="btn" data-clear style="width:100%;margin-top:12px">Clear filters</button>`;}
const LABEL={offer_proven:'Offer checked',proven:'Recorded deal',has_people:'Has people',has_email:'Has email',warm:'We know them',deal_min:'Deal from £m',deal_max:'Deal to £m',deal_since:'Since',city:'City',title:'Title',firm:'Firm',staff_min:'Staff from',staff_max:'Staff to',list:'List'};
function chips(k){const st=FIND[k].state;$(k+'-active').innerHTML=Object.entries(st).filter(([f])=>f!=='q'&&f!=='countries_mode').flatMap(([f,v])=>Array.isArray(v)?v.map(x=>[f,x,f==='countries'&&st.countries_mode==='exclude'?'Not '+x:(SENIOR.find(z=>z[0]===x)||[])[1]||x]):[[f,v,['proven','has_people','has_email','warm','offer_proven'].includes(f)?LABEL[f]:`${LABEL[f]||f}: ${f==='list'?(lists.find(l=>String(l.id)===String(v))?.name||v):v}`]]).map(([f,v,l])=>`<span class="chip on">${esc(l)}<button data-drop="${f}" data-v="${esc(v)}" aria-label="Remove ${esc(l)}">×</button></span>`).join('')}
const setF=(k,f,v)=>{const st=FIND[k].state;if(v==null||v===''||(Array.isArray(v)&&!v.length))delete st[f];else st[f]=v};
const rerun=k=>{FIND[k].page=0;FIND[k].sel.clear();run(k)};
async function run(k){const F=FIND[k],seq=++F.seq;chips(k);selUi(k);$(k+'-count').textContent='Searching…';
  const {data,error}=await sb.rpc('search_'+k,{p:F.state,p_limit:PAGE,p_offset:F.page*PAGE});if(seq!==F.seq)return;
  if(error){$(k+'-count').textContent='Search failed. Try again.';return fail(error)}
  F.total=data.total;const r=data.rows;F.rows=r;
  $(k+'-rows').innerHTML=r.map(k==='firms'?firmRow:personRow).join('')||`<tr><td colspan="7" class="muted">Nothing matches. Try removing a filter.</td></tr>`;
  $(k+'-count').textContent=r.length?`${num(F.page*PAGE+1)}–${num(F.page*PAGE+r.length)} of ${num(F.total)}`:'0 results';
  const b=document.querySelectorAll(`[data-k="${k}"][data-pg]`);b[0].disabled=F.page===0;b[1].disabled=(F.page+1)*PAGE>=F.total;selUi(k);k==='firms'?teamContact(r.map(x=>x.id),[]):teamContact([],r.map(x=>x.id))}
const REG_TABS=[['','All introducers'],['Regulated','Regulated'],['Unregulated','Unregulated']];
function regTabs(){const cur=(FIND.firms.state.regs||[]).length===1?FIND.firms.state.regs[0]:'';$('regTabs').innerHTML=REG_TABS.map(([v,l])=>`<button class="btn ${v===cur?'pri':''}" data-reg="${v}" aria-pressed="${v===cur}">${l}</button>`).join('')}
$('regTabs').onclick=e=>{const b=e.target.closest('[data-reg]');if(!b)return;setF('firms','regs',b.dataset.reg?[b.dataset.reg]:null);buildFilters('firms');regTabs();rerun('firms')};
const loadFirms=()=>run('firms'),loadPeople=()=>run('people');
const ckCell=(k,x)=>`<td><input type="checkbox" data-sel="${x.id}" ${FIND[k].sel.has(x.id)?'checked':''} aria-label="Select ${esc(x.name)}"></td>`;
const firmRow=f=>`<tr data-firm="${f.id}">${ckCell('firms',f)}<td><button class="lnk nm">${esc(f.name)}</button>${f.deals?` <span class="pill ok">${f.deals} deal${f.deals>1?'s':''}</span>`:''}${f.warm?` <span class="pill warm">${f.warm} known</span>`:''}${f.priority?` <span class="pill">${esc(f.priority)}</span>`:''}${f.kind==='Introducer'?` <span class="pill">${f.regulated?esc(f.regulated)+' introducer':'Introducer'}</span>`:''}<div class="sub">${esc(f.domain||'')}${f.kind==='Introducer'&&(f.offers||[]).length?' · '+esc(f.offers.join(', '))+(f.offers_checked?' ✓':''):''}</div><span data-tcf="${f.id}"></span></td><td>${esc(f.firm_type||'')}</td><td>${esc([f.city,f.country].filter(Boolean).join(', '))}</td><td class="opt">${f.employees?num(f.employees)+' staff':''}</td><td>${f.people?num(f.people):'<span class="muted">None</span>'}</td><td>${pill(f.status)}</td></tr>`;
const personRow=c=>`<tr data-firm="${c.firm_id??''}" data-person="${c.id}">${ckCell('people',c)}<td><div class="nm">${esc(c.name)}${c.linkedin?` <a href="${esc(safeUrl(c.linkedin))}" target="_blank" rel="noopener" style="font-weight:500;font-size:13px">LinkedIn</a>`:''}${c.warm?' <span class="pill warm">Connected</span>':''}</div><div class="sub">${esc(c.title||'')}</div><span data-tcp="${c.id}"></span></td><td><button class="lnk" data-openfirm="${c.firm_id??''}">${esc(c.firm||'')}</button>${c.proven?' <span class="pill ok">Proven</span>':''}<div class="sub">${esc(c.firm_type||'')}</div></td><td class="opt">${esc([c.city,c.country].filter(Boolean).join(', '))}</td><td><div>${c.email?`${esc(c.email)} <button class="copy" data-copy="${esc(c.email)}" data-cid="${c.id}">Copy</button>`:`<button class="copy" data-reveal="email" data-rid="${c.id}">Get email</button>`}</div><div style="margin-top:4px">${c.phone?`${esc(c.phone)} <button class="copy" data-copy="${esc(c.phone)}" data-cid="${c.id}" data-what="Phone number">Copy</button>`:`<button class="copy" data-reveal="phone" data-rid="${c.id}">Get phone</button>`}</div></td><td>${pill(c.status)}</td></tr>`;
function selUi(k){const n=FIND[k].sel.size,b=document.querySelector(`[data-tolist="${k}"]`);b.disabled=!n;$(k==='people'?'mailSel':'raiseSel').disabled=!n;if(k==='people')$('liSel').disabled=$('outSel').disabled=!n;$(k+'-sel').textContent=n?`${num(n)} selected`:'';const a=document.querySelector(`[data-all="${k}"]`),r=FIND[k].rows||[];a.checked=!!r.length&&r.every(x=>FIND[k].sel.has(x.id))}
['firms','people'].forEach(k=>{const F=FIND[k],box=$(k+'-filters'),go=debounce(()=>rerun(k),300);
  $(k+'-q').addEventListener('input',e=>{setF(k,'q',e.target.value.trim());go()});
  box.addEventListener('change',e=>{const t=e.target;if(t.dataset.flag)setF(k,t.dataset.flag,t.checked?'1':null);else if(t.dataset.multi){const a=new Set(F.state[t.dataset.multi]||[]);t.checked?a.add(t.value):a.delete(t.value);setF(k,t.dataset.multi,[...a])}else if(t.tagName==='SELECT')setF(k,'list',t.value);else return;rerun(k)});
  box.addEventListener('input',e=>{const t=e.target;if('find' in t.dataset){const q=t.value.toLowerCase();t.parentElement.querySelectorAll('.ck').forEach(l=>l.classList.toggle('hide',!l.textContent.toLowerCase().includes(q)))}else if(t.dataset.text&&t.tagName==='INPUT'){setF(k,t.dataset.text,t.value.trim());go()}});
  box.addEventListener('click',e=>{const cm=e.target.closest('[data-cmode]');if(cm){setF(k,'countries_mode',cm.dataset.cmode==='exclude'?'exclude':null);buildFilters(k);if((F.state.countries||[]).length)rerun(k);else chips(k);return}if(e.target.closest('[data-clear]')){F.state={};$(k+'-q').value='';$(k+'-saved').value='';buildFilters(k);rerun(k)}});
  $(k+'-active').addEventListener('click',e=>{const b=e.target.closest('[data-drop]');if(!b)return;const f=b.dataset.drop,v=F.state[f];setF(k,f,Array.isArray(v)?v.filter(x=>x!==b.dataset.v):null);buildFilters(k);rerun(k)});
  $(k+'-rows').addEventListener('click',e=>{const s=e.target.closest('[data-sel]');if(s){s.checked?F.sel.add(+s.dataset.sel):F.sel.delete(+s.dataset.sel);return selUi(k)}if(e.target.closest('a'))return;const c=e.target.closest('[data-copy]');if(c)return copyEmail(c);const rv=e.target.closest('[data-reveal]');if(rv)return reveal(rv);if(e.target.closest('td')?.querySelector('[data-sel]'))return;const of=e.target.closest('[data-openfirm]');if(of){if(of.dataset.openfirm)openFirm(+of.dataset.openfirm);return}const r=e.target.closest('tr[data-firm]');if(!r)return;if(r.dataset.person)return openPerson(+r.dataset.person);if(r.dataset.firm)openFirm(+r.dataset.firm)});
  document.querySelector(`[data-all="${k}"]`).onchange=e=>{(F.rows||[]).forEach(x=>e.target.checked?F.sel.add(x.id):F.sel.delete(x.id));$(k+'-rows').querySelectorAll('[data-sel]').forEach(c=>c.checked=e.target.checked);selUi(k)};
  document.querySelector(`[data-filt="${k}"]`).onclick=()=>box.classList.toggle('open');
  document.querySelectorAll(`[data-k="${k}"][data-pg]`).forEach(b=>b.onclick=()=>{F.page+=+b.dataset.pg;run(k)});
  document.querySelector(`[data-tolist="${k}"]`).onclick=()=>addToList(k,[...F.sel]);
  document.querySelector(`[data-save="${k}"]`).onclick=()=>saveSearch(k);
  $(k+'-saved').onchange=async e=>{const v=e.target.value;if(!v)return;const s=saved.find(x=>String(x.id)===v);if(s)applySearch(k,s.filters)};
  document.querySelector(`[data-export="${k}"]`).onclick=()=>exportRows(k)});
$('mailSel').onclick=()=>FIND.people.sel.size>25?toast('Choose up to 25 people at a time'):crm.compose([...FIND.people.sel]);
$('liSel').onclick=()=>FIND.people.sel.size>100?toast('Choose up to 100 people at a time'):li.start([...FIND.people.sel]);
$('outSel').onclick=()=>FIND.people.sel.size>100?toast('Choose up to 100 people at a time'):bridge.out.add([...FIND.people.sel]);
$('raiseSel').onclick=()=>{const ids=[...FIND.firms.sel];location.hash==='#introducers'?crm.addIntro(ids):crm.addToRaise(ids)};
function applySearch(k,filters){FIND[k].state=JSON.parse(JSON.stringify(filters||{}));$(k+'-q').value=filters?.q||'';buildFilters(k);rerun(k)}
async function exportRows(k){toast('Preparing export…');const out=[],cap=sec.exportCap();for(let p=0;p<60&&out.length<cap;p++){const {data,error}=await sb.rpc('search_'+k,{p:FIND[k].state,p_limit:1000,p_offset:p*1000});if(error)return fail(error);out.push(...data.rows.map(x=>k==='firms'?{...x,segment:arrStr(x.segment)}:{name:x.name,title:x.title,seniority:x.seniority,firm:x.firm,website:x.firm_domain,firm_type:x.firm_type,city:x.city,country:x.country,email:x.email,confidence:x.email_confidence,status:x.status,linkedin:x.linkedin}));if(data.rows.length<1000)break}
  if(out.length>cap){out.length=cap;toast('Exported the first '+num(cap)+'. An admin can export everything.')}sec.log('export',{what:k,rows:out.length});
  download(k+'.csv',out.map(r=>Object.fromEntries(Object.entries(r).map(([a,b])=>[a,typeof b==='string'&&/^[=+\-@\t\r]/.test(b)?"'"+b:b]))))}

/* ---------- dialog ---------- */
let mdDone=null;function closeModal(){$('modal').classList.add('hide');mdDone=null}
function ask(title,body,yes,done){$('mdTitle').textContent=title;$('mdBody').innerHTML=body;$('mdYes').textContent=yes;mdDone=done;$('modal').classList.remove('hide');$('mdBody').querySelector('input,select')?.focus()}
$('mdNo').onclick=closeModal;$('modal').addEventListener('click',e=>{if(e.target.id==='modal')closeModal()});
$('mdForm').addEventListener('submit',async e=>{e.preventDefault();const d=mdDone;if(!d)return;$('mdYes').disabled=true;try{if(await d()!==false)closeModal()}finally{$('mdYes').disabled=false}});

/* ---------- lists and saved searches ---------- */
async function loadLists(){const {data,error}=await sb.from('lists').select('id,name,created_by,firms:list_items(count),people:list_items(count)').not('firms.firm_id','is',null).not('people.contact_id','is',null).order('name');if(error)return fail(error);
  lists=data.map(l=>({...l,f:l.firms?.[0]?.count||0,p:l.people?.[0]?.count||0}));
  $('listCards').innerHTML=lists.map(l=>`<div class="panel"><h2 style="font-size:17px">${esc(l.name)}</h2><p class="muted" style="margin:4px 0 12px;font-size:13.5px">${num(l.f)} firm${l.f===1?'':'s'} · ${num(l.p)} ${l.p===1?'person':'people'}</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-ol="firms" data-id="${l.id}" ${l.f?'':'disabled'}>Firms</button><button class="btn" data-ol="people" data-id="${l.id}" ${l.p?'':'disabled'}>People</button><button class="btn ghost" data-dl="${l.id}">Delete</button></div></div>`).join('')||'<p class="muted">No lists yet. Make one here, or select firms or people and choose Add to list.</p>'}
$('listCards').addEventListener('click',e=>{const o=e.target.closest('[data-ol]'),d=e.target.closest('[data-dl]');if(o){const k=o.dataset.ol;FIND[k].state={list:o.dataset.id};$(k+'-q').value='';buildFilters(k);FIND[k].page=0;FIND[k].sel.clear();location.hash=k}
  if(d){const l=lists.find(x=>String(x.id)===d.dataset.dl);ask('Delete list',`<p>Delete “${esc(l.name)}”? The firms and people in it stay in the database.</p>`,'Delete',async()=>{const {error}=await sb.from('lists').delete().eq('id',l.id);if(error){fail(error);return false}await loadLists();['firms','people'].forEach(k=>{if(String(FIND[k].state.list)===String(l.id))delete FIND[k].state.list;buildFilters(k)});toast('List deleted')})}});
async function makeList(name){const {data,error}=await sb.from('lists').insert({name}).select('id').single();if(error){toast(error.code==='23505'?'There is already a list with that name':error.message);return null}return data.id}
$('newList').onclick=()=>ask('New list','<div><label for="mdName">Name</label><input id="mdName" required maxlength="80" placeholder="e.g. Housebuilder lenders"></div>','Create list',async()=>{const id=await makeList($('mdName').value.trim());if(!id)return false;await loadLists();['firms','people'].forEach(buildFilters);toast('List created')});
function addToList(k,ids){if(!ids.length)return;ask(`Add ${num(ids.length)} ${k==='firms'?(ids.length===1?'firm':'firms'):(ids.length===1?'person':'people')} to a list`,`<div><label for="mdList">List</label><select id="mdList">${lists.map(l=>`<option value="${l.id}">${esc(l.name)}</option>`).join('')}<option value="">New list</option></select></div><div id="mdNewBox" class="${lists.length?'hide':''}"><label for="mdName">New list name</label><input id="mdName" maxlength="80"></div>`,'Add',async()=>{let id=$('mdList').value;if(!id){const n=$('mdName').value.trim();if(!n){toast('Name the list');return false}id=await makeList(n);if(!id)return false}
    const col=k==='firms'?'firm_id':'contact_id';const {error}=await sb.from('list_items').upsert(ids.map(x=>({list_id:+id,[col]:x})),{onConflict:'list_id,firm_id,contact_id',ignoreDuplicates:true});if(error){fail(error);return false}
    FIND[k].sel.clear();$(k+'-rows').querySelectorAll('[data-sel]').forEach(c=>c.checked=false);selUi(k);await loadLists();['firms','people'].forEach(buildFilters);toast('Added to list')});
  $('mdList').onchange=e=>$('mdNewBox').classList.toggle('hide',!!e.target.value)}
async function loadSaved(){const {data,error}=await sb.from('saved_searches').select('*').order('name');if(error)return fail(error);saved=data;
  ['firms','people'].forEach(k=>$(k+'-saved').innerHTML=`<option value="">Saved searches</option>${saved.filter(s=>s.kind===k).map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('')}`);
  $('savedCards').innerHTML=saved.map(s=>`<div class="panel" style="padding:10px 14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b style="flex:1">${esc(s.name)}</b><span class="muted">${s.kind==='firms'?'Firms':'People'}</span><button class="btn" data-os="${s.id}">Open</button><button class="btn ghost" data-ds="${s.id}">Delete</button></div>`).join('')||'<p class="muted">No saved searches yet.</p>'}
$('savedCards').addEventListener('click',async e=>{const o=e.target.closest('[data-os]'),d=e.target.closest('[data-ds]');if(o){const s=saved.find(x=>String(x.id)===o.dataset.os);FIND[s.kind].state=JSON.parse(JSON.stringify(s.filters));FIND[s.kind].page=0;$(s.kind+'-q').value=s.filters.q||'';buildFilters(s.kind);location.hash=s.kind}
  if(d){const {error}=await sb.from('saved_searches').delete().eq('id',d.dataset.ds);if(error)return fail(error);await loadSaved();toast('Saved search deleted')}});
function saveSearch(k){if(!Object.keys(FIND[k].state).length)return toast('Add a filter or search first');ask('Save this search','<div><label for="mdName">Name</label><input id="mdName" required maxlength="80" placeholder="e.g. UK property lenders"></div>','Save search',async()=>{const {error}=await sb.from('saved_searches').insert({name:$('mdName').value.trim(),kind:k,filters:FIND[k].state});if(error){fail(error);return false}await loadSaved();toast('Search saved')})}

/* ---------- who on the team has contacted them ---------- */
const TC={};
const who=e=>e===me?.email?'You':esc((e||'').split('@')[0].split(/[._]/).map(w=>w[0]?.toUpperCase()+w.slice(1)).join(' '));
const dayOf=d=>new Date(d).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
const tcText=(t,firm)=>{const w=who(t.by),p=firm&&t.person?' '+esc(t.person):'',n=dayOf(t.on);return t.ch==='Claimed'?`${w} plan${w==='You'?'':'s'} to contact${p} (${n})`:`${w} ${({Email:'emailed',Call:'called',Meeting:'met',LinkedIn:'messaged',Intro:'was introduced to',WhatsApp:'messaged on WhatsApp',Letter:'wrote to'})[t.ch]||'contacted'}${p} on ${n}`};
async function teamContact(firms,people,root=document){if(!firms.length&&!people.length)return;const {data,error}=await sb.rpc('team_contact',{p_firms:firms,p_people:people});if(error)return console.error(error);
  people.forEach(i=>delete TC[i]);Object.assign(TC,data.people);const put=(a,m,f)=>root.querySelectorAll(`[${a}]`).forEach(x=>{const t=m[x.getAttribute(a)];x.className=t?'tc'+(t.by===me.email?' me':''):'';x.innerHTML=t?tcText(t,f):''});
  if(firms.length)put('data-tcf',data.firms,1);if(people.length)put('data-tcp',data.people)}
// Get email / Get phone: one Lusha lookup for one person (email 1 credit, phone 5)
async function reveal(b){const id=+b.dataset.rid,what=b.dataset.reveal,go=async()=>{b.disabled=true;b.textContent='Looking…';
  const {data,error}=await sb.functions.invoke('reveal-contact',{body:{contact_id:id,what}});
  if(error||data?.error){b.disabled=false;b.textContent=what==='email'?'Get email':'Get phone';return toast(data?.error||'Lusha lookup is not available right now.')}
  if(data.waiting){b.textContent='Requested';return toast('Saved as a request. The app isn\'t linked to Lusha yet, so it will be filled in shortly.')}
  const v=what==='email'?data.email:data.phone,cell=b.closest('td'),pp=b.closest('[data-pp]');
  if(pp)openPerson(id);
  else if(cell){b.parentElement.innerHTML=`${esc(v)} <button class="copy" data-copy="${esc(v)}" data-cid="${id}"${what==='phone'?' data-what="Phone number"':''}>Copy</button>`}
  else{const n=document.createElement('button');n.className='copy';n.dataset.copy=v;n.dataset.cid=id;if(what==='phone')n.dataset.what='Phone number';n.textContent=what==='email'?'Copy email':'Copy phone';b.replaceWith(n);
    const box=n.closest('.person')?.firstElementChild;if(box){const d=document.createElement('div');d.style.fontSize='14px';d.innerHTML=what==='phone'?`<a href="tel:${esc(v.replace(/[^+\d]/g,''))}">${esc(v)}</a>${data.phone_type?` <span class="muted">(${esc(data.phone_type)})</span>`:''}${data.do_not_call?' <span class="muted">· on a do-not-call list</span>':''}`:esc(v);box.appendChild(d)}}
  navigator.clipboard?.writeText(v).catch(()=>{});toast(`${what==='email'?'Email':'Phone number'} found and copied${data.credits!=null?` (${data.credits} credit${data.credits==1?'':'s'})`:''}`)};
  if(what==='phone')return ask('Get phone number','<p>Looks up this person\'s phone number in Lusha. A phone number costs <b>5 credits</b> (an email costs 1).</p>','Get phone',go);go()}
function copyEmail(b){const go=()=>navigator.clipboard.writeText(b.dataset.copy).then(()=>toast((b.dataset.what||'Email')+' copied'),()=>toast(b.dataset.copy)),t=TC[b.dataset.cid];
  if(t&&t.by!==me.email)return ask('Already contacted',`<p><b>${tcText(t)}.</b> Check with them first so you don't both get in touch.</p>`,'Copy anyway',go);go()}
document.addEventListener('click',e=>{const x=e.target.closest('[data-dnc]');if(!x)return;const on=x.dataset.to==='1',id=+x.dataset.dnc;ask(on?'Do not contact this person?':'Allow contact again?',`<p>${on?'Any campaign or follow-ups running for them will stop now. Nobody at Links will be able to email them or start a campaign for them from the app.':'The team will be able to email them from the app again. Campaigns that were stopped stay stopped.'}</p>`,on?'Do not contact':'Allow',async()=>{const {error}=await sb.from('contacts').update({do_not_contact:on}).eq('id',id);if(error)return fail(error);openPerson(id)})});
async function claim(id,firm,force=false){const {data,error}=await sb.rpc('claim_person',{p_contact:id,p_force:force});if(error)return fail(error);
  if(!data.ok)return ask('A teammate got there first',`<p><b>${tcText(data)}.</b></p>`,'Reserve anyway',()=>claim(id,firm,true));
  toast('Reserved for you for 14 days');openFirm(firm)}

/* ---------- CRM screens (crm.js) ---------- */
const bridge={day:()=>today(),closePanel:a=>closePanel(a),fold:x=>foldAll(x),drag:(...a)=>shell.drag(...a),$,esc,num,toast,fail,ask,close:()=>closeModal(),who,dayOf,openFirm,openPerson,findIntroducers:()=>{location.hash='introducers';toast('Tick the firms you want, then Add to introducer pipeline')},gmailUrl:(...a)=>gmailUrl(...a),opener:(...a)=>opener(...a),myName:()=>myName(),me:()=>me,base:location.href};
const shell=SHELL(sb,bridge);
bridge.data=CRM_DATA(sb,bridge);
bridge.calls=CALLS(sb,{...bridge,safeUrl:u=>safeUrl(u),reload:f=>{if(!$('v-meetings').classList.contains('hide'))meet.load();crm.refresh(f)}});
const meet=bridge.meet=MEETINGS(sb,{...bridge,safeUrl:u=>safeUrl(u),lint:t=>crm.lint(t),copy:(...a)=>crm.copy(...a),refresh:()=>crm.refresh()});bridge.seq=SEQUENCES(sb,{...bridge,compose:(...a)=>crm.compose(...a),checkMail:()=>bridge.data.checkMail(),reload:()=>crm.reload()});bridge.out=OUTREACH(sb,{...bridge,safeUrl:u=>safeUrl(u),isAdmin:()=>sec.isAdmin(),lint:t=>crm.lint(t),bookingLink:()=>meet.bookingLink(),checkMail:()=>bridge.data.checkMail(),compose:(...a)=>crm.compose(...a),outList:(...a)=>crm.outList(...a),reload:()=>crm.refresh()});bridge.sign=SIGNING(sb,{...bridge,isAdmin:()=>sec.isAdmin(),compose:(...a)=>crm.compose(...a),copy:(...a)=>crm.copy(...a)});bridge.agr=AGREEMENTS(sb,{...bridge,isAdmin:()=>sec.isAdmin(),compose:(...a)=>crm.compose(...a),reload:()=>crm.refresh()});bridge.rooms=ROOMS(sb,{...bridge,isAdmin:()=>sec.isAdmin(),compose:(...a)=>crm.compose(...a),copy:(...a)=>crm.copy(...a),reload:()=>crm.refresh()});bridge.ev=EVIDENCE(sb,{...bridge,isAdmin:()=>sec.isAdmin(),reload:()=>crm.reload()});bridge.res=RESULTS(sb,bridge);bridge.wa=WHATSAPP(sb,{...bridge,isAdmin:()=>sec.isAdmin(),lint:t=>crm.lint(t),reload:()=>crm.refresh()});bridge.morn=MORNING(sb,bridge);bridge.inv=INVEST(sb,{...bridge,isAdmin:()=>sec.isAdmin(),closeFirm:()=>closePanel(true),reload:()=>crm.reload()});const crm=CRM(bridge);
const li=LINKEDIN(sb,{...bridge,safeUrl:u=>safeUrl(u),texts:(...a)=>texts(...a),pitchOf:c=>pitchOf(c),get pitches(){return PITCHES}});
const sec=SECURITY(sb,{...bridge,say:(t,bad)=>lmsg(t,bad),retry:async()=>{const {data}=await sb.auth.getSession();show(data.session)}});
const askBox=ASK(sb,{...bridge,isAdmin:()=>sec.isAdmin()});
const dup=DUPLICATES(sb,{...bridge,safeUrl:u=>safeUrl(u),isAdmin:()=>sec.isAdmin()});

/* ---------- firm drawer ---------- */
const arrStr=a=>(a||[]).join(', '),strArr=s=>s.split(',').map(x=>x.trim()).filter(Boolean);
// Person panel: one person's details with Get email / Get phone
async function openPerson(id){const {data:c,error}=await sb.from('contacts').select('*,firms(id,name,firm_type,domain)').eq('id',id).single();if(error)return fail(error);const f=c.firms||{};
  const row=(label,val,btn)=>`<div style="padding:10px 0;border-bottom:1px solid #eef1f5;display:flex;justify-content:space-between;gap:10px;align-items:center"><div><div class="muted" style="font-size:12.5px">${label}</div><div style="font-size:15px">${val}</div></div><div>${btn}</div></div>`;
  $('drawerIn').innerHTML=`<div data-pp="${id}"><div style="display:flex;justify-content:space-between;gap:10px"><div><h2>${esc(c.name)}</h2><p class="muted" style="margin:4px 0 0">${esc(c.title||'')}</p></div><button class="btn ghost" data-close aria-label="Close">✕</button></div>
  <p style="margin:10px 0 4px">${f.id?`<button class="lnk" data-openfirm="${f.id}">${esc(f.name)}</button>${f.firm_type?` <span class="muted">· ${esc(f.firm_type)}</span>`:''}`:''}${[c.city,c.country].filter(Boolean).length?` <span class="muted">· ${esc([c.city,c.country].filter(Boolean).join(', '))}</span>`:''}</p><span data-tcp="${c.id}"></span>
  <div class="sec">${row('Email',c.email?esc(c.email)+(c.email_confidence?` <span class="muted">(${esc(c.email_confidence)})</span>`:''):'<span class="muted">Not fetched yet</span>',c.email?`<button class="copy" data-copy="${esc(c.email)}" data-cid="${c.id}">Copy</button>`:`<button class="btn pri" data-reveal="email" data-rid="${c.id}">Get email from Lusha</button>`)}
  ${row('Phone',c.phone?`<a href="tel:${esc(c.phone.replace(/[^+\d]/g,''))}">${esc(c.phone)}</a>${c.phone_type?` <span class="muted">(${esc(c.phone_type)})</span>`:''}`:'<span class="muted">Not fetched yet</span>',c.phone?`<button class="copy" data-copy="${esc(c.phone)}" data-cid="${c.id}" data-what="Phone number">Copy</button>`:`<button class="btn pri" data-reveal="phone" data-rid="${c.id}">Get phone from Lusha</button>`)}
  ${row('LinkedIn',c.linkedin?`<a href="${esc(safeUrl(c.linkedin))}" target="_blank" rel="noopener">Open profile</a>`:'<span class="muted">None</span>','')}
  ${row('Status',pill(c.status),'')}</div>
  <p class="muted" style="font-size:13px;margin:10px 0">An email costs 1 Lusha credit, a phone number 5.</p>
  ${c.do_not_contact?'<p class="warnbox">Marked do not contact. The app will not write emails or start campaigns for this person.</p>':''}<div style="display:flex;gap:6px;flex-wrap:wrap">${c.email&&!c.do_not_contact?`<button class="btn pri" data-mail="${c.id}" style="min-height:0;padding:4px 10px;font-size:12.5px">Write email</button>`:''}${f.id&&!c.do_not_contact?`<button class="btn" data-campaign="${f.id}" data-cid="${c.id}" style="min-height:0;padding:4px 10px;font-size:12.5px">Outreach campaign</button><button class="copy" data-claim="${c.id}" data-f="${f.id}">I'll contact</button>${c.email?`<button class="copy" data-sqstart="${c.id}">Follow-up sequence</button>`:''}`:''}<button class="copy" data-plist="${c.id}">Add to list</button><button class="copy" data-dnc="${c.id}" data-to="${c.do_not_contact?0:1}">${c.do_not_contact?'Allow contact again':'Do not contact'}</button>${f.id?`<button class="copy" data-openfirm="${f.id}">Open firm</button>`:''}</div></div>`;
  $('drawer').classList.remove('hide');teamContact([],[c.id],$('drawerIn'));const h=await bridge.sign.personHtml(c.id);$('drawerIn').querySelector(`[data-pp="${c.id}"]`)?.insertAdjacentHTML('beforeend',h)}
// Pages open over the CRM in one panel. A firm fills the screen and has its own place in the browser's Back button; a person or an
// email opened from it slides over the top, and closing that goes back to the firm.
let firmPage=0;
function closePanel(all){const firm=!!$('drawerIn').querySelector('.fpage');if(!firm&&firmPage&&!all)return openFirm(firmPage);
  $('drawer').classList.add('hide');if(!firmPage)return;firmPage=0;if(history.state?.firm)all?history.replaceState(null,''):history.back()}
addEventListener('popstate',e=>{if(e.state?.firm)openFirm(e.state.firm);else if(firmPage){firmPage=0;$('drawer').classList.add('hide')}});
// Long sections fold up under their heading, and each one stays the way the person left it.
const shutKey=h=>[...h.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent.trim()).join(' ').replace(/ \u00b7.*/,'');
const openSecs=()=>{try{return JSON.parse(localStorage.getItem('secs'))||{}}catch{return {}}};
function foldAll(root){const was=openSecs();root.querySelectorAll('.sec').forEach(x=>{const h=x.querySelector('h3');if(!h||h.hasAttribute('aria-expanded'))return;const on=was[shutKey(h)]??x.hasAttribute('data-camp'),n=x.querySelectorAll('.row,.log').length;x.classList.toggle('shut',!on);h.setAttribute('role','button');h.tabIndex=0;h.setAttribute('aria-expanded',on);if(n)h.insertAdjacentHTML('beforeend',`<i class="cnt2">${n}</i>`)})}
const flip=e=>{const h=e.target.closest('.fpage .sec>h3[aria-expanded]');if(!h||e.target.closest('button,a,select,input'))return false;const on=h.parentElement.classList.contains('shut');h.parentElement.classList.toggle('shut',!on);h.setAttribute('aria-expanded',on);try{localStorage.setItem('secs',JSON.stringify({...openSecs(),[shutKey(h)]:on}))}catch{}return true};
$('drawerIn').addEventListener('click',flip);$('drawerIn').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&flip(e))e.preventDefault()});
// One line of history: who did what, when, and anything written about it.
const histRow=l=>{const p=l.contacts?.name,w=l.by_email?who(l.by_email):'Someone',to=esc(p||'them'),t=({Email:`${w} emailed ${to}`,Reply:`${esc(p||'They')} replied`,Call:p?`Call with ${esc(p)}`:'Call',Meeting:p?`Meeting with ${esc(p)}`:'Meeting',LinkedIn:`${w} messaged ${to} on LinkedIn`,WhatsApp:`${w} messaged ${to} on WhatsApp`,Letter:`${w} wrote to ${to}`,Claimed:`${w} plan${w==='You'?'':'s'} to contact ${to}`,Intro:`Introduction${p?' to '+esc(p):''}`})[l.channel]||esc(l.channel||'Note');
  return `<div class="hrow" data-hk="${/Email|Reply/.test(l.channel)?'mail':/Call|Meeting/.test(l.channel)?'call':''}"><div><b>${t}</b><time>${dayOf(l.happened_on)}</time></div>${l.notes||l.products||['Call','Meeting'].includes(l.channel)&&l.by_email?`<p>${[l.products&&esc(l.products.name),esc(l.notes||''),['Call','Meeting','Intro'].includes(l.channel)&&l.by_email&&'Logged by '+w.replace('You','you')].filter(Boolean).join('. ')}</p>`:''}</div>`};
const fic=d=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
async function openFirm(id){
  const [{data:f,error},{data:cs},{data:logs},{data:prods},{data:dls},{data:ofs},{data:camps}]=await Promise.all([sb.from('firms').select('*').eq('id',id).single(),sb.from('contacts').select('*').eq('firm_id',id).order('email',{nullsFirst:false}),sb.from('outreach').select('*,contacts(name),products(name)').eq('firm_id',id).order('happened_on',{ascending:false}),sb.from('products').select('id,name'),sb.from('deals').select('*').eq('firm_id',id).order('year',{ascending:false,nullsFirst:false}),sb.from('offerings').select('*').eq('firm_id',id).order('checked_on',{ascending:false}),sb.from('campaigns').select('*').eq('firm_id',id).eq('status','active').order('created_at',{ascending:false})]);
  if(error)return fail(error);
  const opt=(arr,v)=>arr.map(s=>`<option ${s===v?'selected':''}>${esc(s)}</option>`).join('');
  const tk=f.ticket_min_m||f.ticket_max_m?`Usual ticket ${f.ticket_min_m&&f.ticket_max_m?`£${num(f.ticket_min_m)}m to £${num(f.ticket_max_m)}m`:f.ticket_min_m?`from £${num(f.ticket_min_m)}m`:`up to £${num(f.ticket_max_m)}m`}`:'';
  const few=(l,n,what)=>l.length>n?`<div class="hide">${l.slice(n).join('')}</div><button class="sbtn" data-rest="1">Show all ${num(l.length)} ${what}</button>`:'';
  const people=(cs||[]).map(c=>`<div class="person"><div><button class="nm" data-person="${c.id}">${esc(c.name)}</button><div>${esc([c.title,c.city].filter(Boolean).join(', '))}</div><span data-tcp="${c.id}"></span>${c.email?`<div class="em">${esc(c.email)}</div>`:''}${c.phone?`<div><a href="tel:${esc(c.phone.replace(/[^+\d]/g,''))}">${esc(c.phone)}</a></div>`:''}</div><div class="act">${c.do_not_contact?'<span class="pill warnp">Do not contact</span>':c.email?`<button class="sbtn" data-mail="${c.id}">Email</button>`:`<button class="sbtn" data-reveal="email" data-rid="${c.id}">Get email</button>`}</div></div>`),deals=(dls||[]).map(d=>dealHtml(d));
  const again=$('drawerIn').querySelector('.fpage')?.dataset.fid===String(id)&&!$('drawer').classList.contains('hide'),top=again?$('drawerIn').scrollTop:0;
  $('drawerIn').onchange=null;$('drawerIn').innerHTML=`<div class="fpage" data-fid="${id}">
  <header class="fhead"><button class="sbtn" data-close>${fic('M15 5l-7 7 7 7')}Back</button><div class="ti"><h1>${esc(f.name)}</h1><p class="muted" style="margin:4px 0 0">${esc([f.firm_type,[f.city,f.country].filter(Boolean).join(', '),f.employees?num(f.employees)+' staff':''].filter(Boolean).join(' · '))}</p>
  <p style="margin:6px 0 0">${f.domain?`<a href="https://${esc(f.domain)}" target="_blank" rel="noopener">${esc(f.domain)}</a>`:''}${f.linkedin?` · <a href="${esc(safeUrl(f.linkedin))}" target="_blank" rel="noopener">LinkedIn</a>`:''}</p></div><button class="btn" data-campaign="${f.id}">${(camps||[]).length?'New campaign':'Outreach campaign'}</button></header>
  <div id="crmTop"></div>
  <div class="fgrid"><div class="fside">
   <section class="fbox blue"><h2>Summary</h2>${tk?`<p><b>${tk}</b></p>`:''}${(f.asset_classes||[]).length?`<p>${esc(arrStr(f.asset_classes))}</p>`:''}<p>${pill(f.status)}${f.priority?` <span class="pill">Priority ${esc(f.priority)}</span>`:''}${f.regulated?` <span class="pill">${esc(f.regulated)}</span>`:''}</p>${f.why_fit?`<p class="clip">${esc(f.why_fit)}</p>`:''}${f.notes?`<p class="clip"><b>Note:</b> ${esc(f.notes)}</p>`:''}</section>
   <section class="fbox mint" id="fPeople"><h2>People</h2>${people.slice(0,4).join('')||'<p>No people yet.</p>'}${few(people,4,'people')}
    <div class="bar1"><button class="sbtn" id="cFind">Find people</button><button class="sbtn" id="cAdd">Add person</button></div><p id="cFindMsg" class="tiny">${f.people_checked_at?`Last looked up ${esc(new Date(f.people_checked_at).toLocaleDateString('en-GB'))}.`:'Find people looks up senior staff in Lusha. Costs about 1 credit.'}</p>
    <div id="cNew" class="hide stack" style="background:#fff;border-radius:14px;padding:14px;margin-top:10px">
      <div class="kv" style="margin:0"><div><label for="nName">Name</label><input id="nName"></div><div><label for="nTitle">Title</label><input id="nTitle"></div><div><label for="nEmail">Email</label><input id="nEmail" type="email"></div><div><label for="nLi">LinkedIn</label><input id="nLi"></div></div>
      <button class="btn pri" id="nSave">Save person</button></div>
   </section>
   ${f.kind==='Introducer'?`<section class="fbox peach"><h2>What they offer or introduce <span class="muted" style="font-size:12.5px;font-weight:400">${(ofs||[]).length?'checked on their own website and news':(f.offers_checked_at?'checked '+esc(new Date(f.offers_checked_at).toLocaleDateString('en-GB'))+', nothing specific found':'not checked yet')}</span></h2>${(ofs||[]).map(o=>{let h='';try{h=new URL(o.source_url).hostname.replace(/^www\./,'')}catch(_){}return `<div class="deal"><b>${esc(o.product)}</b>${o.detail?` · ${esc(o.detail)}`:''} <a href="${esc(safeUrl(o.source_url))}" target="_blank" rel="noopener" style="font-size:13px">${esc(h||'source')}</a></div>`}).join('')||'<p class="muted">Nothing recorded yet. The research run checks introducers\' websites and records what they offer, with the page it came from. Tags shown above without a source are a first guess from the list the firm came from.</p>'}
    <details class="inl"><summary>Add something</summary><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px"><select id="ofProd" aria-label="Product">${OFFERS.map(x=>`<option>${esc(x)}</option>`).join('')}</select><input id="ofUrl" placeholder="Source link (https://…)" aria-label="Source link"></div><input id="ofDetail" placeholder="Detail, e.g. 12% two-year loan notes for a care home developer" aria-label="Detail" style="margin-top:8px"><button class="btn" id="ofAdd" style="margin-top:8px">Add what they offer</button></details></section>`:''}
   <section class="fbox lil"><h2>Deals they\u2019ve backed</h2>${deals.slice(0,3).join('')||(f.deals_checked_at?`<p>Researched on ${esc(new Date(f.deals_checked_at).toLocaleDateString('en-GB'))}: no named public deals found${f.deals_checked_note?' ('+esc(f.deals_checked_note)+')':''}.</p>`:'<p>No deals recorded yet. The research runs work through every firm, country by country, and its deals will appear here.</p>')}${few(deals,3,'deals')}</section>
  </div><div class="fmain">
   <div class="facts"><button data-fact="note">${fic('M5 4h14v12l-4 4H5zM8 9h8M8 13h5')}Note</button><button data-fact="mail">${fic('M3 5h18v14H3zM3 7l9 6 9-6')}Email</button><button data-fact="call">${fic('M6 3h4l2 5-3 2a12 12 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2')}Log a call</button><button data-fremind="${id}">${fic('M12 7v5l3 3M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0')}Reminder</button><button data-mtbook="${id}">${fic('M3 5h18v16H3zM3 10h18M8 3v4M16 3v4')}Meeting</button></div>
   <div id="crmFirm"></div>
   ${(camps||[]).map(cp=>campaignHtml(cp,f,cs,dls,logs)).join('')}
   <section class="hist"><header><h2>History</h2><div class="segs" role="group" aria-label="What to show">${[['','All'],['mail','Emails'],['call','Calls and meetings'],['doc','Opens and reads']].map(([k,t],i)=>`<button data-htab="${k}" class="${i?'':'on'}" aria-pressed="${!i}">${t}</button>`).join('')}</div><button class="sbtn" data-fact="log">Add to history</button></header>
    <div id="oBox" class="hide"><p class="tiny" style="margin:0 0 8px">The whole team sees this. Emails appear by themselves for anyone who has connected Gmail.</p><select id="oWho" aria-label="Person" style="margin-bottom:8px"><option value="">Person (optional)</option>${(cs||[]).map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><select id="oProd" aria-label="Deal"><option value="">Deal (optional)</option>${(prods||[]).map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select><select id="oChan" aria-label="Channel"><option>Email</option><option>Call</option><option>Meeting</option><option>LinkedIn</option><option>Intro</option><option>WhatsApp</option><option>Letter</option></select></div>
    <input id="oNote" placeholder="What happened? e.g. Sent teaser, asked for data room" style="margin-top:8px">
    <button class="btn pri" id="oAdd" style="margin-top:8px">Log activity</button>
</div>
    <div id="hList">${(logs||[]).map(histRow).join('')||'<p class="muted">Nothing here yet.</p>'}</div><button class="sbtn hide" id="hMore">Show all ${num((logs||[]).length)}</button><div id="hDocs" class="hide"></div></section>
   <div id="crmMore"></div>
   <div class="sec"><h3>Details</h3><div>
  <div class="kv">
    <div><label for="eStatus">Status</label><select id="eStatus">${opt(STATUSES,f.status)}</select></div>
    <div><label for="ePri">Priority</label><select id="ePri">${opt(['','A','B','C','Watch'],f.priority||'')}</select></div>
    <div><label for="eReg">Regulated?</label><select id="eReg"><option value="">Not checked</option>${['Regulated','Unregulated'].map(x=>`<option ${x===f.regulated?'selected':''}>${x}</option>`).join('')}</select></div>
    <div><label for="eType">Type</label><input id="eType" list="typeList" value="${esc(f.firm_type||'')}"></div>
    <div><label for="eTicket">Ticket range (£m)</label><div style="display:flex;gap:6px"><input id="eTmin" type="number" placeholder="Min" value="${f.ticket_min_m??''}"><input id="eTmax" type="number" placeholder="Max" value="${f.ticket_max_m??''}"></div></div>
    <div><label for="eAssets">What they invest in or offer</label><input id="eAssets" value="${esc(arrStr(f.asset_classes))}" placeholder="Alternative investments, Real estate, Loan notes &amp; bonds"></div>
    <div><label for="eInstr">Instruments</label><input id="eInstr" value="${esc(arrStr(f.instruments))}" placeholder="Equity, Mezzanine"></div>
    <div><label for="eGeo">Invests in</label><input id="eGeo" value="${esc(arrStr(f.geographies))}" placeholder="UK, Europe"></div>
    <div><label for="eTags">Tags</label><input id="eTags" value="${esc(arrStr(f.tags))}"></div>
  </div>
  <div><label for="eWhy">Why they fit</label><textarea id="eWhy">${esc(f.why_fit||'')}</textarea></div>
  <div style="margin-top:10px"><label for="eDeals">What they've backed</label><textarea id="eDeals">${esc(f.deal_history||'')}</textarea></div>
  <div style="margin-top:10px"><label for="eNotes">Notes</label><textarea id="eNotes">${esc(f.notes||'')}</textarea></div>
  <div style="display:flex;gap:8px;margin-top:12px"><button class="btn pri" id="eSave">Save changes</button><button class="btn" id="eList">Add to list</button><span class="chips" style="align-items:center">${(f.segment||[]).map(s=>`<span class="chip">${esc(s)}</span>`).join('')}</span></div>
  </div></div>
  </div></div></div>`;
  firmPage=id;if(history.state?.firm!==id)history.pushState({firm:id},'');
  const hist=()=>{const k=$('drawerIn').querySelector('[data-htab].on').dataset.htab,all=[...$('hList').querySelectorAll('.hrow')],l=all.filter(x=>!k||x.dataset.hk===k),open=$('hMore').dataset.all;all.forEach(x=>x.classList.add('hide'));l.slice(0,open?l.length:10).forEach(x=>x.classList.remove('hide'));$('hMore').textContent=`Show all ${num(l.length)}`;$('hMore').classList.toggle('hide',k==='doc'||!!open||l.length<=10);$('hList').classList.toggle('hide',k==='doc');$('hDocs').classList.toggle('hide',k!=='doc')};hist();
  const logBox=ch=>{$('oBox').classList.remove('hide');if(ch)$('oChan').value=ch;$('oNote').focus();$('oBox').scrollIntoView({block:'center'})};
  foldAll($('drawerIn'));$('drawer').classList.remove('hide');$('drawerIn').scrollTop=top;crm.firmPanel(id);teamContact([],(cs||[]).map(c=>c.id),$('drawerIn'));
  const FACT={log:()=>logBox(),call:()=>logBox('Call'),mail:()=>{const l=(cs||[]).filter(c=>c.email&&!c.do_not_contact);if(!l.length)return toast('Nobody here has an email address yet. Press Get email next to a person.');if(l.length===1)return crm.compose([l[0].id]);ask('Who is it to?',`<div><label for="mdL">Person</label><select id="mdL">${l.map(c=>`<option value="${c.id}">${esc(c.name)}${c.title?', '+esc(c.title):''}</option>`).join('')}</select></div>`,'Write email',()=>{crm.compose([+$('mdL').value])})},
   note:()=>{ask('Note about '+f.name,'<div><label for="mdL">Everyone at Links sees this</label><textarea id="mdL" style="min-height:160px"></textarea></div>','Save',async()=>{const {error}=await sb.from('firms').update({notes:$('mdL').value.trim()||null}).eq('id',id);if(error){fail(error);return false}toast('Saved');openFirm(id)});$('mdL').value=f.notes||'';$('mdL').focus()}};
  $('drawerIn').querySelector('.fpage').onclick=e=>{const a=e.target.closest('[data-fact]'),t=e.target.closest('[data-htab]'),m=e.target.closest('[data-rest]');if(a)return FACT[a.dataset.fact]();if(m){m.previousElementSibling.classList.remove('hide');return m.remove()}
    if(e.target.id==='hMore'){$('hMore').dataset.all=1;return hist()}if(t){$('drawerIn').querySelectorAll('[data-htab]').forEach(x=>{x.classList.toggle('on',x===t);x.setAttribute('aria-pressed',x===t)});hist()}};
  $('drawerIn').onclick=e=>campaignClick(e,f,cs,dls,camps||[],logs);
  if($('ofAdd'))$('ofAdd').onclick=async()=>{const u=$('ofUrl').value.trim();if(!/^https?:\/\//.test(u))return toast('Add the source link');const {error}=await sb.from('offerings').insert({firm_id:id,product:$('ofProd').value,detail:$('ofDetail').value.trim()||null,source_url:u});if(error)return fail(error);toast('Saved');openFirm(id)};
  $('eSave').onclick=async()=>{const u={status:$('eStatus').value,priority:$('ePri').value||null,regulated:$('eReg').value||null,firm_type:$('eType').value||null,ticket_min_m:$('eTmin').value||null,ticket_max_m:$('eTmax').value||null,asset_classes:strArr($('eAssets').value),instruments:strArr($('eInstr').value),geographies:strArr($('eGeo').value),tags:strArr($('eTags').value),why_fit:$('eWhy').value||null,deal_history:$('eDeals').value||null,notes:$('eNotes').value||null};
    const {error}=await sb.from('firms').update(u).eq('id',id);if(error)return fail(error);toast('Saved');loadFirms();};
  $('eList').onclick=()=>addToList('firms',[id]);
  $('cFind').onclick=async()=>{const b=$('cFind');b.disabled=true;b.textContent='Looking…';const {data,error}=await sb.functions.invoke('find-people',{body:{firm_id:id}});b.disabled=false;b.textContent='Find people';
    if(error||data?.error){$('cFindMsg').textContent=data?.error||'Find people is not available right now.';return}
    toast(data.added?`${data.added} people added`:'No new people found');openFirm(id);loadStats()};
  $('cAdd').onclick=()=>$('cNew').classList.toggle('hide');
  $('nSave').onclick=async()=>{if(!$('nName').value.trim())return toast('Add a name');const {error}=await sb.from('contacts').insert({firm_id:id,name:$('nName').value.trim(),title:$('nTitle').value||null,email:$('nEmail').value||null,linkedin:$('nLi').value||null,source:me.email});if(error)return fail(error);toast('Person added');openFirm(id)};
  $('oAdd').onclick=async()=>{const {error}=await sb.from('outreach').insert({firm_id:id,contact_id:$('oWho').value||null,product_id:$('oProd').value||null,channel:$('oChan').value,notes:$('oNote').value||null});if(error)return fail(error);
    if(f.status==='Not contacted')await sb.from('firms').update({status:'Emailed'}).eq('id',id);if($('oWho').value)await sb.from('contacts').update({status:'Emailed'}).eq('id',$('oWho').value).eq('status','Not contacted');toast('Logged');openFirm(id)};
}
$('drawer').addEventListener('click',e=>{if(e.target.id==='drawer'&&!$('drawerIn').querySelector('.fpage')||e.target.closest('[data-close]'))closePanel();const pp=e.target.closest('[data-person]');if(pp)openPerson(+pp.dataset.person);const pl=e.target.closest('[data-plist]');if(pl)addToList('people',[+pl.dataset.plist]);const c=e.target.closest('[data-copy]');if(c)copyEmail(c);const cl=e.target.closest('[data-claim]');if(cl)claim(+cl.dataset.claim,+cl.dataset.f);const rv=e.target.closest('[data-reveal]');if(rv)reveal(rv);const of=e.target.closest('[data-openfirm]');if(of)openFirm(+of.dataset.openfirm);const cg=e.target.closest('[data-campaign]');if(cg)openCampaign(+cg.dataset.campaign,cg.dataset.cid)});
addEventListener('keydown',e=>{if(e.key!=='Escape')return;if(!$('modal').classList.contains('hide'))closeModal();else if(!$('drawer').classList.contains('hide'))closePanel()});
$('addFirm').onclick=async()=>{$('drawerIn').innerHTML=`<div style="display:flex;justify-content:space-between"><h2>Add firm</h2><button class="btn ghost" data-close aria-label="Close">✕</button></div><div class="kv"><div><label for="aName">Name</label><input id="aName"></div><div><label for="aDom">Website</label><input id="aDom" placeholder="example.com"></div><div><label for="aType">Type</label><input id="aType" list="typeList" placeholder="Family office" value="${location.hash==='#introducers'?(String(FIND.firms.state.regs||'')==='Unregulated'?'Property investment introducer':'Wealth manager'):''}"></div><div><label for="aCountry">Country</label><input id="aCountry"></div></div><div><label for="aDeals">What they've backed</label><textarea id="aDeals"></textarea></div><button class="btn pri" id="aSave" style="margin-top:12px">Add</button>`;$('drawer').classList.remove('hide');
  $('aSave').onclick=async()=>{const n=$('aName').value.trim();if(!n)return toast('Add a name');const {data,error}=await sb.from('firms').insert({name:n,domain:$('aDom').value.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/,'').replace(/\/.*$/,'')||null,firm_type:$('aType').value||null,country:$('aCountry').value||null,deal_history:$('aDeals').value||null,segment:['Added by team'],source:me.email}).select('id').single();if(error)return fail(error);toast('Added');loadStats();openFirm(data.id)}};

/* ---------- outreach campaigns ---------- */
// One button on a firm or person: checks nobody at Links has been in touch, shows every route in
// (warm intro, LinkedIn, email, phone, WhatsApp, events, website, letter), writes the messages
// following Carl's outreach rules, and turns the ticked routes into dated steps the team can see.
// The wording for each deal is kept with the deal in the database, because this file is public.
let PITCHES={custom:{name:'Something else (write your own)',subject:'',long:'',short:''}};
async function loadPitches(){const {data,error}=await sb.from('products').select('id,name,pitch').order('id');if(error)return fail(error);
  PITCHES={...Object.fromEntries(data.filter(p=>p.pitch).map(p=>['deal'+p.id,{...p.pitch,name:p.pitch.name||p.name}])),custom:PITCHES.custom}}
const mainPitch=()=>Object.values(PITCHES)[0];
const DISCLAIMER='This is for professional and institutional investors only. Capital is at risk and nothing here is advice.';
const myName=()=>{const p=(me?.email||'').split('@')[0].split(/[._]/)[0]||'';return p?p[0].toUpperCase()+p.slice(1):''};
const first=n=>(n||'').trim().split(/\s+/)[0]||'there';
const enc=encodeURIComponent;
const gmailUrl=(to,su,body)=>`https://mail.google.com/mail/?authuser=${enc(me?.email||'')}&view=cm&fs=1&to=${enc(to||'')}&su=${enc(su||'')}&body=${enc(body||'')}`;
const addDays=(n,from=new Date())=>{const d=new Date(from);d.setDate(d.getDate()+(+n||0));return d.toISOString().slice(0,10)};
const today=()=>new Date().toISOString().slice(0,10);
const mobile=p=>/mobile|cell/i.test(p||'');
function opener(f,deals){const d=(deals||[]).find(x=>x.counterparty);if(d)return `I noticed ${f.name} backed ${d.counterparty}${d.year?' in '+d.year:''}, so I thought this might be of interest.`;
  const a=(f.asset_classes||[])[0];return `I've been looking at investors active in ${a?a.toLowerCase():'UK residential property'}, and ${f.name} stood out.`}
// Every message a campaign can need, written fresh from the firm, person and pitch.
function texts(f,c,deals,p){const hi=`Hi ${first(c?.name)},`,me1=myName(),op=opener(f,deals),d=(deals||[]).find(x=>x.counterparty);
  const close='I\'d love to tell you more about it. Would you have time for a quick call in the next week or two?';
  return {
   email:{subject:p.subject,body:`${hi}\n\n${op}\n\n${p.long}\n\n${close}\n\nBest wishes,\n${me1}\nLinks Global Partners\n\n${DISCLAIMER}`},
   follow:{subject:'Re: '+p.subject,body:`${hi}\n\nJust following up on my note from last week about ${p.short}. I think it could sit well alongside what ${f.name} already backs.\n\nWould a short call be useful? Happy to work around you.\n\nBest wishes,\n${me1}`},
   li_note:(`Hi ${first(c?.name)}, ${d?`I saw ${f.name}'s backing of ${d.counterparty}. `:''}I work on UK residential and property credit deals at Links Global Partners and have one I think you'd find interesting. Would be good to connect.`).slice(0,300),
   li_msg:`Thanks for connecting, ${first(c?.name)}. ${op}\n\nWe're working with ${p.short}. ${close}`,
   wa:`Hi ${first(c?.name)}, it's ${me1} from Links Global Partners. ${op} We're working with ${p.short}. Would you have 15 minutes for a call in the next week or two?`,
   call:`Opening: "Hi ${first(c?.name)}, it's ${me1} from Links Global Partners. ${op}"\nThe deal in one line: ${p.short}.\nAsk: is this the kind of thing ${f.name} looks at, and who should I speak to?\nClose: book a 20-minute call and send a short summary afterwards.\nDon't name the company, and keep it to professional investors.`,
   intro:`Could you introduce me to ${c?.name||'the right person'} at ${f.name}? We're working with ${p.short} and I think it fits what they back. Happy to send a short blurb you can forward.`,
   web:`${op}\n\nWe're working with ${p.short}. Could you point me to the right person to speak to?\n\n${me1}, Links Global Partners\n${DISCLAIMER}`,
   letter:`${hi}\n\n${op}\n\n${p.long}\n\n${close}\n\nWith best wishes,\n${me1}\nLinks Global Partners\n\n${DISCLAIMER}`}}
// The routes in. Each says whether it's ready and what it needs.
function routes(f,c,paths){const known=(paths?.known||[]),co=(paths?.coinvestors||[]).filter(x=>x.known_by||x.talked||['In progress','Meeting booked','Data room','Existing relationship'].includes(x.status));
  const warm=known.length||co.length;
  return [
   {k:'intro',ch:'Intro',day:0,on:!!warm,label:'Ask for a warm introduction',ready:!!warm,
    why:warm?[...known.map(k=>`${who(k.by)} ${k.source==='gmail'?'has emailed':'is connected to'} ${esc(k.person)}`),...co.map(x=>`${esc(x.name)} also backed ${esc(x.deal)}${x.talked?' and we\'ve spoken to them':x.known_by?' and the team knows people there':''}`)].join('<br>'):'No one on the team is connected to this firm yet, and no co-investor we talk to has backed the same companies. Connecting Gmail and uploading LinkedIn connections (Warm connections page) fills this in.'},
   {k:'social',ch:'LinkedIn',day:0,on:true,label:'Warm up on LinkedIn: follow the firm and like or comment on a recent post',ready:true,why:f.linkedin?'Firm page on file.':'No firm page on file, so this opens a LinkedIn search.'},
   {k:'li_connect',ch:'LinkedIn',day:0,on:true,label:'LinkedIn connection request with a short note',ready:true,why:c?.linkedin?'Profile on file.':'No profile on file, so this opens a LinkedIn search for them.'},
   {k:'email',ch:'Email',day:2,on:true,label:'Personal email from your Links Gmail',ready:!!c?.email,why:c?.email?esc(c.email):'No email yet. Get it from Lusha (1 credit).',need:c&&!c.email?'email':''},
   {k:'li_msg',ch:'LinkedIn',day:5,on:true,label:'LinkedIn message once they accept',ready:true,why:'Only if they\'ve accepted. Otherwise skip it.'},
   {k:'follow',ch:'Email',day:9,on:true,label:'Follow-up email',ready:!!c?.email,why:'Short reply on the same thread.'},
   {k:'call',ch:'Call',day:12,on:!!c?.phone,label:'Phone call',ready:!!c?.phone,why:c?.phone?esc(c.phone):'No number yet. Get it from Lusha (5 credits).',need:c&&!c.phone?'phone':''},
   {k:'wa',ch:'WhatsApp',day:14,on:false,label:'WhatsApp from the Links number',ready:!!c?.phone&&mobile(c.phone_type),why:c?.phone?(mobile(c.phone_type)?'Mobile on file.':'The number on file isn\'t marked as a mobile.'):'Needs a mobile number from Lusha (5 credits).'},
   {k:'web',ch:'Email',day:3,on:!c?.email&&!c?.linkedin,label:'Website enquiry or general inbox',ready:!!f.domain,why:f.domain?esc(f.domain):'No website on file.'},
   {k:'event',ch:'Meeting',day:21,on:false,label:'Meet them at an event or conference',ready:true,why:'Opens a search for events their team speaks at or attends.'},
   {k:'letter',ch:'Letter',day:7,on:false,label:'Short letter by post',ready:true,why:'Works well with family offices that ignore email. Opens a map search for their office.'}]}
function stepAction(k,f,c,t){const li=c?.linkedin?safeUrl(c.linkedin):`https://www.linkedin.com/search/results/people/?keywords=${enc((c?.name||'')+' '+f.name)}`;
  return ({
   intro:{copy:t.intro},
   social:{url:f.linkedin?safeUrl(f.linkedin):`https://www.linkedin.com/search/results/companies/?keywords=${enc(f.name)}`,go:'Open LinkedIn'},
   li_connect:{url:li,go:'Open profile',copy:t.li_note},
   li_msg:{url:li,go:'Open profile',copy:t.li_msg},
   email:c?.email?{url:gmailUrl(c.email,t.email.subject,t.email.body),go:'Write in Gmail',copy:t.email.body}:{copy:t.email.body},
   follow:c?.email?{url:gmailUrl(c.email,t.follow.subject,t.follow.body),go:'Write in Gmail',copy:t.follow.body}:{copy:t.follow.body},
   call:c?.phone?{url:'tel:'+c.phone.replace(/[^+\d]/g,''),go:'Call',copy:t.call}:{copy:t.call},
   wa:c?.phone?{url:`https://wa.me/${c.phone.replace(/[^\d]/g,'')}?text=${enc(t.wa)}`,go:'Open WhatsApp',copy:t.wa}:{copy:t.wa},
   web:{url:f.domain?'https://'+f.domain:'',go:'Open website',copy:t.web},
   event:{url:`https://www.google.com/search?q=${enc('"'+f.name+'" conference speaker '+new Date().getFullYear())}`,go:'Search events'},
   letter:{url:`https://www.google.com/maps/search/${enc(f.name+' '+[f.city,f.country].filter(Boolean).join(' '))}`,go:'Find address',copy:t.letter}})[k]||{}}
const pitchOf=cp=>{try{return JSON.parse(cp.pitch)}catch(_){return mainPitch()}};

// The planner: opens in the drawer.
async function openCampaign(fid,cid){
  const [{data:f,error},{data:cs},{data:dls},{data:paths},{data:act}]=await Promise.all([sb.from('firms').select('*').eq('id',fid).single(),sb.from('contacts').select('*').eq('firm_id',fid).order('email',{nullsFirst:false}),sb.from('deals').select('counterparty,year').eq('firm_id',fid).order('year',{ascending:false,nullsFirst:false}),sb.rpc('outreach_paths',{p_firm:fid}),sb.from('campaigns').select('id,created_by,created_at').eq('firm_id',fid).eq('status','active')]);
  if(error)return fail(error);
  // Introducers and advisers get their own set of messages, not an investor pitch.
  if(f.kind==='Introducer'&&(cs||[]).some(x=>!x.do_not_contact))return cid?bridge.out.begin(+cid):bridge.out.choose(cs);
  $('drawerIn').onclick=null;const c=(cs||[]).find(x=>x.id===+cid)||(cs||[]).find(x=>!x.do_not_contact)||null,hist=(paths?.history||[]).filter(h=>h.ch!=='Claimed'||h.by!==me.email);
  const last=localStorage.getItem('pitchKey'),pk=PITCHES[last]?last:Object.keys(PITCHES)[0],saved=JSON.parse(localStorage.getItem('pitchCustom')||'null');
  const p=pk==='custom'&&saved?saved:PITCHES[pk]||mainPitch(),rs=routes(f,c,paths);
  const chan=(lab,val,need)=>`<div style="flex:1;min-width:150px;background:#fafbfd;border:1px solid var(--line);border-radius:9px;padding:8px 10px"><div class="muted" style="font-size:12px">${lab}</div><div style="font-size:14px">${val||'<span class="muted">Not on file</span>'}</div>${need||''}</div>`;
  $('drawerIn').innerHTML=`<div id="cpBox">
  <div style="display:flex;justify-content:space-between;gap:12px;align-items:start"><div><p class="muted" style="margin:0;font-size:13px"><button class="lnk" data-openfirm="${f.id}">← ${esc(f.name)}</button></p><h2>Outreach campaign</h2><p class="muted" style="margin:4px 0 0">Pick the routes in, check the wording, and the steps go on the firm with dates for the whole team to see.</p></div><button class="btn ghost" data-close aria-label="Close">✕</button></div>
  ${hist.length?`<div class="existing" style="margin-top:14px"><b>Links has already been in touch.</b> ${hist.slice(0,4).map(h=>`${who(h.by)}: ${esc(({Claimed:'plans to contact',Reply:'reply received'})[h.ch]||h.ch)}${h.person?' · '+esc(h.person):''} · ${dayOf(h.on)}`).join('<br>')}<br>Check with them before starting.</div>`:`<div class="msg" style="margin-top:14px">Nobody at Links has contacted ${esc(f.name)} yet.</div>`}
  ${(act||[]).length?`<div class="existing">There's already a live campaign here, started by ${who(act[0].created_by)} on ${dayOf(act[0].created_at)}.</div>`:''}
  <div class="sec"><h3>Who</h3>${(cs||[]).length?`<select id="cpWho" aria-label="Person">${cs.filter(x=>!x.do_not_contact).map(x=>`<option value="${x.id}" ${x.id===c?.id?'selected':''}>${esc(x.name)}${x.title?' · '+esc(x.title):''}</option>`).join('')}</select>`:`<p class="muted" style="margin:0 0 8px">No people at this firm yet.</p><button class="btn" id="cpFind">Find decision-makers (Lusha, about 1 credit)</button>`}
    ${c?`<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${chan('Email',c.email?esc(c.email):'',c.email?'':`<button class="copy" data-cpreveal="email" data-rid="${c.id}" style="margin-top:4px">Get email (1 credit)</button>`)}${chan('Phone',c.phone?esc(c.phone)+(c.phone_type?` <span class="muted">(${esc(c.phone_type)})</span>`:''):'',c.phone?'':`<button class="copy" data-cpreveal="phone" data-rid="${c.id}" style="margin-top:4px">Get phone (5 credits)</button>`)}${chan('LinkedIn',c.linkedin?`<a href="${esc(safeUrl(c.linkedin))}" target="_blank" rel="noopener">Profile</a>`:'')}</div>`:''}</div>
  <div class="sec"><h3>The deal</h3><select id="cpPitch" aria-label="Deal">${Object.entries(PITCHES).map(([k,v])=>`<option value="${k}" ${k===pk?'selected':''}>${esc(v.name)}</option>`).join('')}</select>
    <label for="cpSub" style="margin-top:10px">Email subject</label><input id="cpSub" value="${esc(p.subject)}">
    <label for="cpLong" style="margin-top:10px">How the email describes it (never name the company)</label><textarea id="cpLong" style="min-height:130px">${esc(p.long)}</textarea>
    <label for="cpShort" style="margin-top:10px">One-line version for LinkedIn, WhatsApp and calls</label><input id="cpShort" value="${esc(p.short)}">
    <button class="btn" id="cpKeep" style="margin-top:10px">Save this wording for the team</button></div>
  <div class="sec"><h3>Routes in</h3><p class="muted" style="font-size:13px;margin:0 0 8px">Tick the ones to use and set the day for each. Day 0 is today.</p>
    ${rs.map(r=>`<div class="person" style="align-items:start"><label style="display:flex;gap:10px;align-items:start;margin:0;font-size:14.5px;color:var(--ink);font-weight:500;flex:1"><input type="checkbox" data-route="${r.k}" ${r.on?'checked':''} style="width:auto;margin-top:4px"><span>${esc(r.label)}${r.ready?'':' <span class="pill">needs details</span>'}<span class="muted" style="display:block;font-size:13px;font-weight:400">${r.why}</span>${r.need?`<button class="copy" data-cpreveal="${r.need}" data-rid="${c.id}" style="margin-top:4px">${r.need==='email'?'Get email (1 credit)':'Get phone (5 credits)'}</button>`:''}</span></label><div style="width:84px"><label for="d_${r.k}" style="font-size:12px">Day</label><input id="d_${r.k}" type="number" min="0" max="90" value="${r.day}" data-day="${r.k}"></div></div>`).join('')}</div>
  <div class="sec"><h3>Preview</h3><div id="cpPrev"></div></div>
  <div style="display:flex;gap:8px;margin-top:14px;position:sticky;bottom:-24px;background:#fff;padding:12px 0"><button class="btn pri" id="cpStart" style="white-space:nowrap" ${c?'':'disabled'}>Start campaign</button><button class="btn" data-openfirm="${f.id}">Cancel</button><span class="muted" style="font-size:13px;align-self:center">${c?'Reserves '+esc(first(c.name))+' for you for 14 days so the team doesn\'t double up.':'Add a person first.'}</span></div></div>`;
  $('drawer').classList.remove('hide');
  const cur=()=>({key:$('cpPitch').value,subject:$('cpSub').value.trim(),long:$('cpLong').value.trim(),short:$('cpShort').value.trim()});
  const prev=()=>{const t=texts(f,c,dls,cur());$('cpPrev').innerHTML=[['Email',`<b>${esc(t.email.subject)}</b>\n\n${esc(t.email.body)}`],['LinkedIn note',esc(t.li_note)],['WhatsApp',esc(t.wa)]].map(([h,b])=>`<details style="margin-bottom:8px"><summary style="cursor:pointer;font-weight:600">${h}</summary><div style="white-space:pre-wrap;font-size:13.5px;background:#fafbfd;border:1px solid var(--line);border-radius:9px;padding:10px;margin-top:6px">${b}</div></details>`).join('')};
  prev();['cpSub','cpLong','cpShort'].forEach(x=>$(x).oninput=prev);
  const keepable=()=>$('cpKeep').classList.toggle('hide',$('cpPitch').value==='custom');keepable();
  $('cpKeep').onclick=async()=>{const k=$('cpPitch').value,{subject,long,short}=cur();if(!long||!short)return toast('Describe the deal first');const pitch={name:PITCHES[k].name,subject,long,short};const {error}=await sb.from('products').update({pitch}).eq('id',+k.slice(4));if(error)return fail(error);PITCHES[k]=pitch;toast('Saved for the team')};
  $('cpPitch').onchange=()=>{keepable();const k=$('cpPitch').value,s=k==='custom'?JSON.parse(localStorage.getItem('pitchCustom')||'null')||PITCHES.custom:PITCHES[k];$('cpSub').value=s.subject;$('cpLong').value=s.long;$('cpShort').value=s.short;prev()};
  if($('cpWho'))$('cpWho').onchange=()=>openCampaign(fid,$('cpWho').value);
  if($('cpFind'))$('cpFind').onclick=async()=>{const b=$('cpFind');b.disabled=true;b.textContent='Looking…';const {data,error}=await sb.functions.invoke('find-people',{body:{firm_id:fid}});if(error||data?.error){b.disabled=false;b.textContent='Find decision-makers';return toast(data?.error||'Find people is not available right now.')}toast(data.added?`${data.added} people added`:'No new people found');openCampaign(fid)};
  $('cpBox').querySelectorAll('[data-cpreveal]').forEach(b=>b.onclick=async()=>{const what=b.dataset.cpreveal,go=async()=>{b.disabled=true;b.textContent='Looking…';const {data,error}=await sb.functions.invoke('reveal-contact',{body:{contact_id:+b.dataset.rid,what}});
    if(error||data?.error){b.disabled=false;b.textContent='Try again';return toast(data?.error||'Lusha lookup is not available right now.')}
    if(data.waiting){b.textContent='Requested';return toast('Saved as a request. It will be filled in shortly.')}toast(what==='email'?'Email found':'Phone number found');openCampaign(fid,c.id)};
    if(what==='phone')return ask('Get phone number','<p>Looks up this person\'s phone number in Lusha. A phone number costs <b>5 credits</b>.</p>','Get phone',go);go()});
  $('cpStart').onclick=async()=>{const p2=cur();if(!p2.long||!p2.short)return toast('Describe the deal first');
    if(/\bNDA\b|non-disclosure/i.test(p2.long+p2.short))return toast('Leave out any mention of an NDA');
    if(p2.key==='custom')localStorage.setItem('pitchCustom',JSON.stringify(p2));localStorage.setItem('pitchKey',p2.key);
    const steps=rs.filter(r=>$('cpBox').querySelector(`[data-route="${r.k}"]`).checked).map(r=>({k:r.k,label:r.label,ch:r.ch,due:addDays($('d_'+r.k).value),done:null,skip:false})).sort((a,b)=>a.due.localeCompare(b.due));
    if(!steps.length)return toast('Tick at least one route');
    const go=async()=>{const {error}=await sb.from('campaigns').insert({firm_id:fid,contact_id:c.id,pitch:JSON.stringify(p2),steps});if(error){fail(error);return false}
      await sb.rpc('claim_person',{p_contact:c.id,p_force:true});toast('Campaign started');openFirm(fid)};
    if(hist.some(h=>h.by!==me.email)||(act||[]).length)return ask('Someone has been here already',`<p>${hist.length?`${who(hist[0].by)} was last in touch on ${dayOf(hist[0].on)}.`:'There\'s already a live campaign on this firm.'} Start yours anyway?</p>`,'Start anyway',go);go()}}

// Campaign card on the firm: each step with its link, the words to paste, and Done / Skip.
function campaignHtml(cp,f,cs,deals,logs){const c=(cs||[]).find(x=>x.id===cp.contact_id),t=texts(f,c,deals,pitchOf(cp)),td=today();
  // Emails the Gmail sync has seen since the campaign started tick off the email steps in order.
  let seen=(logs||[]).filter(l=>l.contact_id===cp.contact_id&&l.channel==='Email'&&l.source!=='app'&&l.created_at>=cp.created_at).length;
  cp.steps.forEach(s=>{if(!s.done&&!s.skip&&(s.k==='email'||s.k==='follow')&&seen>0){s.done=td;s.auto=1;seen--}else if(s.auto)seen--});
  const left=cp.steps.filter(s=>!s.done&&!s.skip).length;
  return `<div class="sec" data-camp="${cp.id}"><h3>Outreach campaign${c?' · '+esc(c.name):''}<span class="muted" style="font-size:12.5px;font-weight:400">${who(cp.created_by)} · started ${dayOf(cp.created_at)} · ${left?left+' to go':'all done'}</span></h3>
   ${cp.steps.map((s,i)=>{const a=stepAction(s.k,f,c,t),late=!s.done&&!s.skip&&s.due<td,due=!s.done&&!s.skip&&s.due<=td;
     return `<div class="person" style="${s.done||s.skip?'opacity:.55':''}"><div><b style="font-size:14px">${s.done?'✓ ':s.skip?'– ':''}${esc(s.label)}</b><div class="muted" style="font-size:13px">${s.done?`Done ${dayOf(s.done)}${s.auto?' (seen in Gmail)':''}`:s.skip?'Skipped':`${due?(late?'<span style="color:var(--warn);font-weight:600">Overdue</span> · was due ':'<span style="color:var(--acc2);font-weight:600">Due today</span> · '):'Due '}${dayOf(s.due)}`}</div></div>
     ${s.done||s.skip?'':`<div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;align-items:start">${a.url?`<a class="copy" href="${esc(a.url)}" target="_blank" rel="noopener" data-cgo="${i}">${esc(a.go)}</a>`:''}${a.copy?`<button class="copy" data-ccopy="${i}">Copy words</button>`:''}<button class="copy" data-cdone="${i}">Done</button><button class="copy" data-cskip="${i}">Skip</button></div>`}</div>`}).join('')}
   <div style="display:flex;gap:6px;margin-top:8px"><button class="copy" data-cstop="1">${left?'Stop campaign':'Close campaign'}</button></div></div>`}
async function campaignClick(e,f,cs,deals,camps,logs){const box=e.target.closest('[data-camp]');if(!box)return;const cp=camps.find(x=>x.id===+box.dataset.camp);if(!cp)return;
  const c=(cs||[]).find(x=>x.id===cp.contact_id),t=texts(f,c,deals,pitchOf(cp)),el=e.target.closest('[data-ccopy],[data-cdone],[data-cskip],[data-cstop],[data-cgo]');if(!el)return;
  const save=async(status)=>{const {error}=await sb.from('campaigns').update({steps:cp.steps,status:status||(cp.steps.every(s=>s.done||s.skip)?'done':'active'),updated_at:new Date().toISOString()}).eq('id',cp.id);if(error)return fail(error);openFirm(f.id)};
  if(el.dataset.ccopy!=null){const a=stepAction(cp.steps[+el.dataset.ccopy].k,f,c,t);navigator.clipboard.writeText(a.copy).then(()=>toast('Copied. Paste it in.'),()=>toast('Could not copy'));return}
  if(el.dataset.cgo!=null){const a=stepAction(cp.steps[+el.dataset.cgo].k,f,c,t);if(a.copy&&!/^https:\/\/mail\.google/.test(a.url))navigator.clipboard.writeText(a.copy).then(()=>toast('Words copied, ready to paste'),()=>{});return}
  if(el.dataset.cstop){cp.steps.forEach(s=>{if(!s.done)s.skip=true});return save(cp.steps.some(s=>s.done)?'done':'stopped')}
  const i=+(el.dataset.cdone??el.dataset.cskip),s=cp.steps[i];
  if(el.dataset.cskip!=null){s.skip=true;return save()}
  s.done=today();
  const touch=!['intro','social','event'].includes(s.k);// these don't reach the person themselves
  if(!s.auto&&touch)await sb.from('outreach').insert({firm_id:f.id,contact_id:cp.contact_id,channel:s.ch,notes:'Campaign: '+s.label});
  if(f.status==='Not contacted'&&touch)await sb.from('firms').update({status:'Emailed'}).eq('id',f.id);
  if(c&&c.status==='Not contacted'&&touch)await sb.from('contacts').update({status:'Emailed'}).eq('id',c.id);
  save()}

/* ---------- CSV export ---------- */
function download(name,rows){const csv=Papa.unparse(rows);const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download=name;document.body.appendChild(a);a.click();a.remove();}
/* ---------- warm connections ---------- */
let warm=[];
$('warmOpen').onclick=()=>{FIND.people.state={warm:'1'};FIND.people.page=0;$('people-q').value='';buildFilters('people');location.hash='people'};
$('warmFile').onchange=async e=>{const f=e.target.files[0];if(!f)return;$('warmRes').innerHTML='';$('warmMsg').textContent='Checking your connections…';
  const t=await f.text(),i=t.search(/^"?First Name"?,/m);if(i<0){$('warmMsg').textContent='That doesn\u2019t look like LinkedIn\u2019s Connections.csv. Please choose that file.';return}
  const rows=Papa.parse(t.slice(i),{header:true,skipEmptyLines:true}).data.map(r=>({name:[r['First Name'],r['Last Name']].filter(Boolean).join(' ').trim(),title:r.Position||null,company:r.Company||'',linkedin:r.URL||null,on:r['Connected On']})).filter(r=>r.name);
  warm=[];for(let p=0;p<rows.length;p+=2000){const {data,error}=await sb.rpc('match_connections',{payload:rows.slice(p,p+2000).map((r,n)=>[p+n,r.name,r.company,r.linkedin])});if(error){$('warmMsg').textContent='The check failed. Please try again.';return fail(error)}warm.push(...data.map(m=>({...rows[m.n],...m})))}
  warm.sort((a,b)=>b.proven-a.proven||a.firm.localeCompare(b.firm));
  $('warmMsg').textContent=`${num(warm.length)} of your ${num(rows.length)} connections work at firms in the database${warm.length?'. Untick anyone matched to the wrong firm, then save.':'.'}`;
  if(warm.length)$('warmRes').innerHTML=`<div class="tools"><button class="btn pri" id="warmSave">Save ticked people</button></div><div class="tbl"><table class="stack-t"><thead><tr><th style="width:40px"></th><th>Person</th><th>Company on LinkedIn</th><th>Matched firm</th></tr></thead><tbody>${warm.map((w,n)=>`<tr><td><input type="checkbox" checked data-w="${n}" aria-label="Keep ${esc(w.name)}"></td><td><div class="nm">${esc(w.name)}</div><div class="sub">${esc(w.title||'')}</div></td><td>${esc(w.company)}</td><td><b>${esc(w.firm)}</b>${w.proven?' <span class="pill ok">Proven</span>':''}<div class="sub">${esc([w.type,w.country].filter(Boolean).join(' · '))}</div></td></tr>`).join('')}</tbody></table></div>`;
  if($('warmSave'))$('warmSave').onclick=async()=>{const keep=[...$('warmRes').querySelectorAll('[data-w]:checked')].map(c=>warm[+c.dataset.w]);if(!keep.length)return toast('Tick at least one person');$('warmSave').disabled=true;
    const day=s=>{const d=new Date(s+' UTC');return isNaN(d)?null:d.toISOString().slice(0,10)};
    for(let p=0;p<keep.length;p+=500){const {error}=await sb.rpc('save_connections',{payload:keep.slice(p,p+500).map(w=>({firm_id:w.firm_id,contact_id:w.contact_id,name:w.name,title:w.title,linkedin:w.linkedin,connected_on:day(w.on)}))});if(error){$('warmSave').disabled=false;return fail(error)}}
    toast(`${num(keep.length)} connections saved`);$('warmRes').innerHTML='';$('warmFile').value='';loadStats();$('warmOpen').click()}};

/* ---------- gmail ---------- */
const gm=async a=>{const {data,error}=await sb.functions.invoke('gmail',{body:{action:a}});return error?{error:'Gmail is not available right now.'}:data};
async function loadGmail(){const d=await gm('status'),on=!!d.connected;$('gmGo').disabled=!d.ready;$('gmGo').classList.toggle('hide',on&&!d.error);$('gmGo').textContent=on?'Connect again':'Connect Gmail';$('gmSync').classList.toggle('hide',!on);$('gmOff').classList.toggle('hide',!on);
  $('gmMsg').textContent=on?(d.error||(d.reading?`Reading your past emails: ${num(d.reading)} so far. This carries on by itself, even if you close the page.`:d.last_sync?'Connected. Last checked '+new Date(d.last_sync).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'Connected. Not checked yet.')):d.ready?'':d.error||'Waiting for the one-time Google setup.'}
$('gmGo').onclick=async()=>{$('gmGo').disabled=true;const d=await meet.connect();if(d.url)location.href=d.url;else{$('gmGo').disabled=false;$('gmMsg').textContent=d.error}};
$('gmSync').onclick=async()=>{const b=$('gmSync');b.disabled=true;let n=0,r=0,d;$('gmMsg').textContent='Reading who you have emailed. The first time can take 15 minutes or more…';
  for(let i=0;i<40;i++){d=await gm('sync');if(d.error)break;n+=d.sent||0;r+=d.replies||0;if(!d.more)break;$('gmMsg').textContent=`Reading your past emails: ${num(d.read||0)} so far. This carries on by itself, even if you close the page.`;if(d.busy)await new Promise(z=>setTimeout(z,20000))}
  b.disabled=false;await loadGmail();if(d.error)$('gmMsg').textContent=d.error;else toast(`${num(n)} emails and ${num(r)} replies added`)};
$('gmOff').onclick=()=>ask('Disconnect Gmail','<p>New emails will stop being added. The contact history already saved stays for the team.</p>','Disconnect',async()=>{await gm('disconnect');loadGmail()});
function gmailReturn(){const r=new URLSearchParams(location.search).get('gmail');if(!r)return;history.replaceState(null,'',location.pathname+location.hash);
  toast(({connected:'Google connected',cancelled:'Google was not connected',expired:'That link expired. Please try again.',wrongaccount:'Please choose the same Google account you use here',noscope:'Please tick every box Google shows and try again',shared:'The shared mailbox is connected',wrongshared:'That wasn\u2019t the shared mailbox. If it has no sign-in of its own, choose the other option'})[r]||'Gmail could not be connected');if(r==='connected'){$('gmSync').click();meet.sync()}}

/* ---------- who funded them ---------- */
$('bkForm').onsubmit=async e=>{e.preventDefault();const n=$('bkName').value.trim(),q=n.replace(/[%_\\]/g,' ');const {data,error}=await sb.from('deals').select('*,firms(id,name,firm_type,country)').ilike('counterparty',`%${q}%`).order('year',{ascending:false,nullsFirst:false}).limit(50);if(error)return fail(error);
  $('bkRes').innerHTML=`<div class="panel"><h2 style="font-size:18px">${data.length?`Recorded backers of ${esc(n)}`:`No recorded backers of ${esc(n)} yet`}</h2>${data.map(d=>`<div style="padding:12px 0;border-top:1px solid #eef1f5"><button class="lnk" data-id="${d.firms?.id}">${esc(d.firms?.name||'')}</button> <span class="muted" style="font-size:13px">${esc([d.firms?.firm_type,d.firms?.country].filter(Boolean).join(' · '))}</span>${dealHtml(d,1)}</div>`).join('')}<p class="muted" style="margin:12px 0 8px">${data.length?'Want to check for more?':'Add it to the research queue.'} The research run looks through news and company pages every 3 hours and saves any named funders with their source.</p><button class="btn ${data.length?'':'pri'}" id="bkAsk">Research this company</button></div>`;
  $('bkRes').querySelectorAll('[data-id]').forEach(b=>b.onclick=()=>openFirm(+b.dataset.id));
  $('bkAsk').onclick=async()=>{$('bkAsk').disabled=true;const {error}=await sb.from('funder_requests').insert({company:n});if(error){$('bkAsk').disabled=false;return fail(error)}toast('Added to the research queue');loadRequests()}};
async function loadRequests(){const {data,error}=await sb.from('funder_requests').select('*').order('created_at',{ascending:false}).limit(50);if(error)return fail(error);
  $('bkReq').innerHTML=data.map(r=>`<div class="panel" style="padding:10px 14px;display:flex;gap:10px;flex-wrap:wrap;align-items:center"><b>${esc(r.company)}</b><span class="pill ${r.status==='done'?'ok':''}">${esc(r.status[0].toUpperCase()+r.status.slice(1))}</span><span class="muted" style="flex:1">${esc(r.result||'')}</span>${r.status==='waiting'?`<button class="btn ghost" data-rq="${r.id}">Remove</button>`:''}</div>`).join('')||'<p class="muted">Nothing waiting.</p>'}
$('bkReq').onclick=async e=>{const b=e.target.closest('[data-rq]');if(!b)return;const {error}=await sb.from('funder_requests').delete().eq('id',b.dataset.rq);error?fail(error):loadRequests()};

/* ---------- pipeline ---------- */
async function loadBoard(){const {data,error}=await sb.from('firms').select('id,name,country,firm_type,status').in('status',BOARD).order('updated_at',{ascending:false}).limit(1000);if(error)return fail(error);
  $('board').innerHTML=BOARD.map(s=>{const it=data.filter(f=>f.status===s);return `<div class="col"><h3>${esc(s)}<span class="muted">${it.length}</span></h3>${it.map(f=>`<div class="card" data-id="${f.id}"><b>${esc(f.name)}</b><span>${esc([f.firm_type,f.country].filter(Boolean).join(' · '))}</span></div>`).join('')}</div>`}).join('')}
$('board').addEventListener('click',e=>{const c=e.target.closest('.card');if(c)openFirm(+c.dataset.id)});

/* ---------- deal reading (runs in the browser) ---------- */
const TAX={assets:{'Real estate':['real estate','property','properties'],'Property development':['development finance','property development','developer','housebuilder','house builder','land bank','planning permission','construction','ground-up','new homes'],'Sustainable / ESG':['net zero','net-zero','sustainable','eco-','energy efficient','energy-efficient','passivhaus','esg','low carbon','low-carbon','carbon neutral'],'UK residential':['uk residential','uk housing','residential property','homes','housing','new-build','new build'],'Home purchase plans':['home purchase plan','hpp','rent to own','rent-to-own','rent to buy','rent-to-buy','shared ownership','first-time buyer','first time buyer'],'Build to rent':['build to rent','build-to-rent','btr','single family rental','single-family rental','private rented'],'Commercial real estate':['office','logistics','industrial property','retail park','commercial real estate','commercial property'],'Private credit':['private credit','direct lending','bridging','loan book','senior secured','lending platform','debt fund'],'Infrastructure':['infrastructure','toll road','utilities'],'Renewable energy':['solar','wind farm','renewable','battery storage','energy transition'],'Hospitality':['hotel','hospitality','serviced apartment'],'Healthcare':['healthcare','care home','medical'],'Student housing':['student accommodation','pbsa','student housing'],'Venture / fintech':['fintech','platform','series a','seed round','startup','start-up'],'Agriculture':['farmland','agriculture','vineyard'],'Islamic finance':['sharia','shariah','islamic','sukuk','ijara']},
 instr:{'Equity':['equity','risk-retention','risk retention','first loss','co-invest','co-investment','shares'],'Senior debt':['senior debt','senior loan','senior facility'],'Mezzanine':['mezzanine','junior debt','subordinated','junior borrowing'],'Preferred equity':['preferred equity','pref equity'],'Notes / bonds':['bond','notes','loan note']},
 types:{'Family office':['family office','single family office','multi family office'],'Private equity':['private equity','pe fund'],'Real estate investor':['real estate investor','property investor','real estate fund'],'Impact investor':['impact','social housing','affordable'],'Institutional':['pension','insurer','endowment','sovereign']}};
const GEO=['United Kingdom','UK','England','Scotland','Ireland','Europe','France','Germany','Spain','Portugal','Italy','Netherlands','Switzerland','Luxembourg','Monaco','United Arab Emirates','UAE','Dubai','Saudi Arabia','Qatar','Kuwait','Bahrain','GCC','Middle East','United States','USA','US','Canada','Singapore','Hong Kong','Australia','South Africa','India','Japan'];
let prof={assets:[],instr:[],geo:[],types:[],kw:[],ticket:null};
async function fileText(f){const n=f.name.toLowerCase();
  if(n.endsWith('.pdf')){await need('vendor/pdf-3.11.174.min.js');pdfjsLib.GlobalWorkerOptions.workerSrc='vendor/pdf.worker-3.11.174.min.js';
    const pdf=await pdfjsLib.getDocument({data:await f.arrayBuffer(),isEvalSupported:false}).promise;let t='';for(let i=1;i<=Math.min(pdf.numPages,40);i++){const p=await pdf.getPage(i);t+=(await p.getTextContent()).items.map(x=>x.str).join(' ')+'\n'}return t}
  if(n.endsWith('.docx')){await need('vendor/mammoth-1.6.0.min.js');return (await mammoth.extractRawText({arrayBuffer:await f.arrayBuffer()})).value}
  return f.text()}
const loaded={};function need(src){return loaded[src]||(loaded[src]=new Promise((ok,no)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=no;document.head.appendChild(s)}))}
function readDeal(text){const t=' '+text.toLowerCase().replace(/\s+/g,' ')+' ';const hit=o=>Object.entries(o).filter(([,ws])=>ws.some(w=>t.includes(w))).map(([k])=>k);const terms=[...new Set(Object.values(TAX.assets).flat().filter(w=>w.length>4&&t.includes(w)))].sort((a,b)=>t.split(b).length-t.split(a).length).slice(0,8);
  const geo=[...new Set(GEO.filter(g=>new RegExp('\\b'+g.toLowerCase().replace(/\./g,'\\.')+'\\b').test(t)).map(g=>({UK:'United Kingdom',England:'United Kingdom',Scotland:'United Kingdom',UAE:'United Arab Emirates',Dubai:'United Arab Emirates',USA:'United States',US:'United States'}[g]||g)))];
  let ticket=null;const m=text.match(/[£$€]\s?(\d+(?:\.\d+)?)\s?(m|mn|million|bn|billion)\b/i);if(m)ticket=+m[1]*(/b/i.test(m[2])?1000:1);
  const types=hit(TAX.types);const regs=REGIONS.filter(r=>t.includes(' '+r)).sort((a,b)=>t.split(b).length-t.split(a).length).slice(0,3);prof={assets:hit(TAX.assets),instr:hit(TAX.instr),geo,types:types.length?types:['Family office'],kw:[...new Set([...terms,...regs])],ticket};
  const name=0&&(text.match(/\b([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+){0,3})\s(?:Co-Investment|Fund|Programme|Opportunity)\b/)||[])[0];if(name&&!$('pName').value)$('pName').value=name;
  renderProf()}
function renderProf(){const set=(id,key,all)=>{$(id).innerHTML=[...new Set([...prof[key],...(all||[])])].map(v=>`<button class="chip ${prof[key].includes(v)?'on':''}" data-k="${key}" data-v="${esc(v)}" type="button">${esc(v)}</button>`).join('')};
  set('pAssets','assets',Object.keys(TAX.assets));set('pInstr','instr',Object.keys(TAX.instr));set('pGeo','geo',['United Kingdom','Europe','United Arab Emirates','United States']);set('pTypes','types',Object.keys(TAX.types));
  $('pKw').innerHTML=prof.kw.map(k=>`<span class="chip on">${esc(k)}<button data-rk="${esc(k)}" aria-label="Remove">×</button></span>`).join('');
  $('pTicket').value=prof.ticket??'';$('profile').classList.remove('hide')}
$('profile').addEventListener('click',e=>{const b=e.target.closest('[data-k]');if(b){const a=prof[b.dataset.k],v=b.dataset.v;a.includes(v)?a.splice(a.indexOf(v),1):a.push(v);renderProf()}const r=e.target.closest('[data-rk]');if(r){prof.kw=prof.kw.filter(k=>k!==r.dataset.rk);renderProf()}});
$('addKw').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.value.trim()){e.preventDefault();prof.kw.push(e.target.value.trim());e.target.value='';renderProf()}});
$('pTicket').addEventListener('input',e=>prof.ticket=e.target.value?+e.target.value:null);
const drop=$('drop');drop.onclick=()=>$('docIn').click();drop.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('docIn').click()}};
['dragover','dragenter'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.add('over')}));['dragleave','drop'].forEach(ev=>drop.addEventListener(ev,()=>drop.classList.remove('over')));
drop.addEventListener('drop',e=>{e.preventDefault();if(e.dataTransfer.files[0])takeFile(e.dataTransfer.files[0])});$('docIn').onchange=e=>e.target.files[0]&&takeFile(e.target.files[0]);
async function takeFile(f){toast('Reading '+f.name+'…');$('pName').value=f.name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ');$('pExclude').value=guessCompany($('pName').value);try{const t=await fileText(f);$('docText').value=t.slice(0,20000);readDeal(t);runMatch()}catch(err){fail(err)}}
$('readDoc').onclick=()=>{const t=$('docText').value.trim();if(!t)return toast('Paste a summary or upload a file');readDeal(t);runMatch()};
const GENERIC=new Set('brochure fact sheet factsheet deck pitch im information memorandum investment investor investors opportunity programme program plan product presentation document overview summary teaser homes home group ltd limited plc llp fund co the and of for uk final draft copy new v1 v2 v3 2024 2025 2026 2027'.split(' '));
function guessCompany(n){const w=(n||'').split(/\s+/).filter(x=>x&&!GENERIC.has(x.toLowerCase())&&!/^\d+$/.test(x));return w.slice(0,2).join(' ')}
const REGIONS=['south west','cornwall','devon','somerset','dorset','bristol','wiltshire','gloucestershire','south east','london','midlands','north west','north east','yorkshire','east anglia','wales','scotland','northern ireland'];
let lastMatch=[];
async function runMatch(){$('mRows').innerHTML='<p class="muted">Ranking investors…</p>';
  let {data,error}=await sb.rpc('match_profile',{p_assets:prof.assets,p_instruments:prof.instr,p_geos:prof.geo,p_keywords:prof.kw,p_ticket_m:prof.ticket,p_types:prof.types,p_exclude:$('pExclude').value.split(/[,;]/).map(x=>x.trim()).filter(x=>x.length>2),p_limit:200});if(error)return fail(error);
  const ex=data.filter(d=>d.existing_funder);data=data.filter(d=>!d.existing_funder);
  const unproven=data.filter(d=>!(d.evidence||[]).length);data=data.filter(d=>(d.evidence||[]).length);
  const deal=$('pName').value.trim()||null;const {data:fb,error:fe}=await sb.from('fit_feedback').select('*,firms(name,firm_type,scale,country)');if(fe)fail(fe);
  const mine=(fb||[]).filter(x=>!x.deal||x.deal===deal),bad=new Map(mine.filter(x=>x.verdict==='bad').map(x=>[x.firm_id,x])),good=new Map(mine.filter(x=>x.verdict==='good').map(x=>[x.firm_id,x]));
  const hidden=data.filter(d=>bad.has(d.id));data=data.filter(d=>!bad.has(d.id)).map(d=>learn(d,mine,good)).sort((a,b)=>b.score-a.score);
  lastMatch=data;const top=Math.max(1,...data.map(d=>d.score));$('mTitle').textContent=`${data.length} proven backers of deals like this:  ${[...prof.assets.slice(0,3),...prof.instr.slice(0,2)].join(', ')||'this deal'}`;$('exportMatch').classList.remove('hide');
  $('mRows').innerHTML=(ex.length?`<div class="existing"><b>Already funds ${esc($('pExclude').value)}, don't approach:</b> ${ex.map(d=>`<a href="#" data-open="${d.id}">${esc(d.name)}</a>`).join(', ')}</div>`:'')+(data.map(d=>`<div class="res" data-id="${d.id}"><div class="score" style="background:hsl(${160*Math.max(.15,d.score/top)},62%,38%)">${Math.round(100*Math.max(0,d.score)/top)}</div><div><b>${esc(d.name)}</b> ${pill(d.status)}${d.scale?` <span class="chip" style="font-size:11.5px">${esc(d.scale)}</span>`:''}<div class="muted" style="font-size:13.5px">${esc([d.firm_type,d.country,d.employees?num(d.employees)+' staff':''].filter(Boolean).join(' · '))}</div><div class="why">${(d.reasons||[]).map(r=>`<span>${esc(r)}</span>`).join('')}</div>${(d.evidence||[]).slice(0,3).map(e=>dealHtml(e,1)).join('')}<div class="fit"><button class="copy ${good.has(d.id)?'on':''}" data-fit="good" data-f="${d.id}" aria-pressed="${good.has(d.id)}">Good fit</button><button class="copy" data-fit="bad" data-f="${d.id}">Not a fit</button></div></div></div>`).join('')||'<p class="muted">No firm in the database has a recorded deal like this yet. Ask Claude to research backers for this deal.</p>')+(hidden.length?`<details class="unproven"><summary>${hidden.length} marked not a fit</summary>${hidden.map(d=>`<div class="res" data-id="${d.id}"><div style="flex:1"><b>${esc(d.name)}</b> <span class="muted" style="font-size:13px">${esc([WHY[bad.get(d.id).reason],bad.get(d.id).note].filter(Boolean).join(': '))}</span></div><button class="copy" data-unfit="${bad.get(d.id).id}">Undo</button></div>`).join('')}</details>`:'')+(unproven.length?`<details class="unproven"><summary>${unproven.length} more firms match on profile only. They have no deal history yet, so they aren't recommended until researched.</summary><p class="muted">Ask Claude to research these firms, and any with real deals like this will move up into the proven list.</p>${unproven.slice(0,100).map(d=>`<div class="res" data-id="${d.id}"><div><b>${esc(d.name)}</b> <span class="muted" style="font-size:13px">${esc([d.firm_type,d.country,d.employees?num(d.employees)+' staff':''].filter(Boolean).join(' · '))}</span></div></div>`).join('')}</details>`:'')}
$('runMatch').onclick=runMatch;$('mRows').addEventListener('click',e=>{const ft=e.target.closest('[data-fit]'),un=e.target.closest('[data-unfit]');if(ft){e.stopPropagation();return markFit(+ft.dataset.f,ft.dataset.fit,ft.classList.contains('on'))}if(un)return sb.from('fit_feedback').delete().eq('id',un.dataset.unfit).then(({error})=>error?fail(error):runMatch());const o=e.target.closest('[data-open]');if(o){e.preventDefault();return openFirm(+o.dataset.open)}const r=e.target.closest('.res');if(r)openFirm(+r.dataset.id)});
$('exportMatch').onclick=()=>{sec.log('export',{what:'matches',rows:lastMatch.length});download('matches.csv',lastMatch.map(d=>({fit:d.score,name:d.name,type:d.firm_type,country:d.country,website:d.domain,status:d.status,contacts_with_email:d.contacts,why:(d.reasons||[]).join('; '),deals_backed:(d.evidence||[]).map(x=>x.counterparty+(x.year?' ('+x.year+')':'')+': '+(x.summary||'')).join(' | '),sources:(d.evidence||[]).map(x=>x.url).filter(Boolean).join(' ')})))};
const WHY={too_big:'Too big for this deal',too_small:'Too small',wrong_place:'Wrong country',wrong_type:'Wrong kind of firm',not_investor:'Not an investor',other:'Other'};
/* Feedback moves similar firms up or down a little; the reason says which trait counts. */
function learn(d,fb,good){let a=0;const why=[];fb.forEach(x=>{const f=x.firms||{};if(x.firm_id===d.id)return;if(x.verdict==='good'){if(f.firm_type&&f.firm_type===d.firm_type){a+=2;if(!why.length)why.push('Similar to '+f.name+', a good fit')}}else if((x.reason==='too_big'||x.reason==='too_small')&&f.scale&&f.scale===d.scale)a-=3;else if(x.reason==='wrong_place'&&f.country&&f.country===d.country)a-=3;else if(x.reason==='wrong_type'&&f.firm_type&&f.firm_type===d.firm_type)a-=4});
  a=Math.max(-8,Math.min(8,a))+(good.has(d.id)?10:0);return {...d,score:+d.score+a,reasons:[...(d.reasons||[]),...why]}}
async function markFit(id,verdict,on){const deal=$('pName').value.trim()||null;const save=async(dl,reason,note)=>{const {error}=await sb.from('fit_feedback').upsert({firm_id:id,deal:dl,verdict,reason,note},{onConflict:'firm_id,deal'});if(error){fail(error);return false}toast(verdict==='good'?'Marked a good fit':'Hidden from these matches');runMatch()};
  if(on){let q=sb.from('fit_feedback').delete().eq('firm_id',id).eq('verdict','good');q=deal?q.or(`deal.is.null,deal.eq."${deal.replace(/["\\]/g,'')}"`):q.is('deal',null);const {error}=await q;return error?fail(error):runMatch()}
  if(verdict==='good')return save(deal,null,null);
  ask('Not a fit',`<div><label for="mdWhy">Why?</label><select id="mdWhy">${Object.entries(WHY).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></div><div><label for="mdNote">Note (optional)</label><input id="mdNote" maxlength="200"></div>${deal?`<div><label for="mdScope">Applies to</label><select id="mdScope"><option value="1">${esc(deal)} only</option><option value="">All our deals</option></select></div>`:''}`,'Save',()=>save(deal&&$('mdScope').value?deal:null,$('mdWhy').value,$('mdNote').value.trim()||null))}
function dealHtml(d,compact){const u=d.url||d.source_url;let host='';try{host=u?new URL(u).hostname.replace(/^www\./,''):''}catch(_){}return `<div class="deal"><b>${esc(d.counterparty)}</b>${d.year?` · ${d.year}`:''}${d.amount_m?` · ${money(d.currency)}${num(d.amount_m)}m`:''}${d.role?` · <span class="muted">${esc(d.role)}</span>`:''}<div>${esc(d.summary||'')}${u?` <a href="${esc(u)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Source: ${esc(host)}</a>`:''}</div></div>`}
$('saveDeal').onclick=async()=>{const n=$('pName').value.trim();if(!n)return toast('Give the deal a name');const {error}=await sb.from('products').upsert({name:n,summary:$('docText').value.slice(0,1000)||null,asset_classes:prof.assets,instruments:prof.instr,geographies:prof.geo,ticket_min_m:prof.ticket,ticket_max_m:prof.ticket},{onConflict:'name'});if(error)return fail(error);toast('Deal saved')};

/* ---------- deals ---------- */
async function loadDeals(){const {data,error}=await sb.from('products').select('*').order('created_at',{ascending:false});if(error)return fail(error);
  $('dealList').innerHTML=data.map(p=>`<div class="panel"><div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><div><h2 style="font-size:19px">${esc(p.name)}</h2><p class="muted" style="margin:4px 0 0">${esc([arrStr(p.asset_classes),arrStr(p.instruments),arrStr(p.geographies),p.ticket_min_m?'£'+p.ticket_min_m+'m':''].filter(Boolean).join(' · '))}</p></div><button class="btn pri" data-deal="${p.id}">Find investors</button></div>${p.summary?`<p style="margin:10px 0 0;color:var(--ink2)">${esc(p.summary)}</p>`:''}</div>`).join('')||'<p class="muted">No deals yet. Add one from Match a deal.</p>';
  $('dealList').onclick=e=>{const b=e.target.closest('[data-deal]');if(!b)return;const p=data.find(x=>x.id==b.dataset.deal);prof={assets:[...p.asset_classes],instr:[...p.instruments],geo:[...p.geographies],types:['Family office'],kw:[],ticket:p.ticket_min_m};$('pName').value=p.name;$('docText').value=p.summary||'';location.hash='match';renderProf();runMatch()}}
$('newDeal').onclick=()=>{location.hash='match'};

/* ---------- import ---------- */
$('impGo').onclick=()=>{const f=$('impFile').files[0];if(!f)return toast('Choose a CSV file');const kind=$('impKind').value,list=$('impList').value.trim()||'Imported '+new Date().toLocaleDateString('en-GB');
  Papa.parse(f,{header:true,skipEmptyLines:true,complete:async r=>{const g=(o,...ks)=>{for(const k of ks){const hit=Object.keys(o).find(x=>x.trim().toLowerCase()===k);if(hit&&o[hit])return String(o[hit]).trim()}return null};
    const dom=s=>s?s.toLowerCase().replace(/^https?:\/\/(www\.)?/,'').replace(/\/.*$/,''):null;let ok=0,skip=0;
    if(kind==='firms'||kind==='introducers'){for(const o of r.data){const name=g(o,'name','firm','company');if(!name){skip++;continue}const d=dom(g(o,'website','domain'));
        if(d){const {data:ex}=await sb.from('firms').select('id,segment').eq('domain',d).maybeSingle();if(ex){await sb.from('firms').update({segment:[...new Set([...(ex.segment||[]),list])]}).eq('id',ex.id);skip++;continue}}
        const {error}=await sb.from('firms').insert({name,domain:d,firm_type:kind==='introducers'?(INTRO_RE.test(g(o,'type','firm type')||'')?g(o,'type','firm type'):'Investment introducer'):g(o,'type','firm type'),country:g(o,'country'),city:g(o,'city'),employees:parseInt(g(o,'employees','size'))||null,linkedin:g(o,'linkedin'),notes:g(o,'notes'),deal_history:g(o,'deal history','deals'),segment:[list],source:'Import by '+me.email});error?skip++:ok++}}
    else{for(const o of r.data){const name=g(o,'name','contact');if(!name){skip++;continue}const email=g(o,'email');if(email){const {data:ex}=await sb.from('contacts').select('id').ilike('email',email).maybeSingle();if(ex){skip++;continue}}
        const d=dom(g(o,'website','domain'));let fid=null;if(d)fid=(await sb.from('firms').select('id').eq('domain',d).maybeSingle()).data?.id;
        if(!fid&&g(o,'firm','company')){const fn=g(o,'firm','company');fid=(await sb.from('firms').select('id').ilike('name',fn).limit(1).maybeSingle()).data?.id;if(!fid)fid=(await sb.from('firms').insert({name:fn,domain:d,segment:[list],source:'Import by '+me.email}).select('id').single()).data?.id}
        const {error}=await sb.from('contacts').insert({firm_id:fid,name,title:g(o,'title','job title'),email,linkedin:g(o,'linkedin'),source:'Import by '+me.email});error?skip++:ok++}}
    const m=$('impMsg');m.textContent=`Added ${ok}. Skipped ${skip} (duplicates or missing names).`;m.classList.remove('hide');loadStats()}})};
}
