// Sign-in checks and the Security page. The database makes the real decisions (is_team, is_admin); this file asks it and shows the right screen.
window.SECURITY=(sb,b)=>{
const {$,esc,num,toast,fail,ask,who}=b;
let acc={admin:false},session=null;
const IDLE=24*36e5,store={get:k=>{try{return localStorage.getItem(k)}catch{return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch{}}};
const log=(action,detail={})=>sb.rpc('log_event',{p_action:action,p_detail:detail}).then(()=>{},()=>{});
const when=d=>d?new Date(d).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'Never';

/* ---------- signing in ---------- */
let seen=0;const touch=()=>{const n=Date.now();if(n-seen>6e4){seen=n;store.set('lastUsed',n)}};
['pointerdown','keydown'].forEach(e=>addEventListener(e,touch,{passive:true}));
const idle=()=>{const l=+store.get('lastUsed');return !!l&&Date.now()-l>IDLE};
setInterval(()=>{if(session&&idle())sb.auth.signOut()},6e4);
// Resolves to true when this person may see the app. Otherwise it leaves the screen they need in the sign-in box.
async function gate(s){session=s;
  if(idle()&&Date.now()-new Date(s.user.last_sign_in_at||0)>IDLE){await sb.auth.signOut();return false}touch();
  const {data,error}=await sb.rpc('my_access');
  document.querySelector('nav [data-v="security"]').classList.toggle('hide',error?.code==='PGRST202');
  if(error){if(error.code==='PGRST202'){acc={admin:true};return true}b.say('We couldn\u2019t check your access. Please refresh the page.',1);return false}
  acc=data;
  if(data.block==='code'){codeScreen();return false}
  if(data.block==='enrol'){enrolScreen($('gate'),()=>b.retry());panel(true);return false}
  if(data.block){b.say(data.block==='off'?'Your access has been switched off. Please speak to your admin.':'This app is for Links Global Partners staff only.',1);await sb.auth.signOut();return false}
  panel(false);const t=s.user.last_sign_in_at;if(t&&store.get('lastSignIn')!==t){store.set('lastSignIn',t);log('sign in')}
  return true}
const panel=on=>{$('gate').classList.toggle('hide',!on);$('loginForm').classList.toggle('hide',on)};
const codeField='<div><label for="gC">6-digit code</label><input id="gC" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required></div>';
async function codeScreen(){const {data,error}=await sb.auth.mfa.listFactors();if(error)return fail(error);const f=data.totp;
  $('gate').innerHTML=`<form class="stack" id="gF"><h2>Enter your code</h2><p class="muted" style="margin:0">Open your authenticator app and type the code for Links Capital Finder.</p>${codeField}${f.length>1?`<div><label for="gD">Device</label><select id="gD">${f.map(x=>`<option value="${esc(x.id)}">${esc(x.friendly_name||'Phone')}</option>`).join('')}</select></div>`:''}<button class="btn pri" style="width:100%">Continue</button><button type="button" class="btn ghost" id="gOut">Use a different account</button><div id="gM" class="msg hide" role="alert"></div></form>`;panel(true);$('gC').focus();
  $('gOut').onclick=()=>sb.auth.signOut();
  $('gF').onsubmit=async e=>{e.preventDefault();const r=await sb.auth.mfa.challengeAndVerify({factorId:$('gD')?.value||f[0].id,code:$('gC').value.replace(/\s/g,'')});if(r.error)return bad(r.error);b.retry()}}
const bad=e=>{const m=$('gM');m.textContent=/invalid|code/i.test(e.message)?'That code didn\u2019t work. Try the newest one.':e.message;m.className='msg err';$('gC').value='';$('gC').focus()};
async function enrolScreen(box,done){
  // A set-up that was started and never finished blocks a new one, so clear those first.
  const {data:l}=await sb.auth.mfa.listFactors();for(const f of (l?.all||[]).filter(x=>x.status!=='verified'))await sb.auth.mfa.unenroll({factorId:f.id});
  const {data,error}=await sb.auth.mfa.enroll({factorType:'totp',issuer:'Links Capital Finder',friendlyName:'Phone added '+new Date().toLocaleString('en-GB')});if(error)return fail(error);
  box.innerHTML=`<form class="stack" id="gF"><h2>Set up two-step sign-in</h2><p class="muted" style="margin:0">Scan this with an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password. Then type the code it shows.</p><img alt="QR code for your authenticator app" width="190" height="190" style="background:#fff;border:1px solid var(--line);border-radius:10px;padding:8px"><details><summary>Can\u2019t scan it?</summary><p style="margin:6px 0 0">Type this key into the app: <code style="overflow-wrap:anywhere">${esc(data.totp.secret)}</code></p></details>${codeField}<button class="btn pri">Turn on</button><div id="gM" class="msg hide" role="alert"></div></form>`;
  box.querySelector('img').src=data.totp.qr_code;$('gC').focus();
  $('gF').onsubmit=async e=>{e.preventDefault();const r=await sb.auth.mfa.challengeAndVerify({factorId:data.id,code:$('gC').value.replace(/\s/g,'')});if(r.error)return bad(r.error);await log('two-step on');toast('Two-step sign-in is on');done()}}

/* ---------- the Security page ---------- */
const block=(t,sub,body)=>`<section class="block"><header><h2>${t}</h2>${sub?`<p>${sub}</p>`:''}</header>${body}</section>`;
let rows=[],person='',people=[];
async function load(){const {data:l,error}=await sb.auth.mfa.listFactors();if(error)return fail(error);const f=l.totp;
  $('seMine').innerHTML=block('Your two-step sign-in','',(f.map(x=>`<div class="row"><div class="tx" style="cursor:default"><b>${esc(x.friendly_name||'Phone')}</b><div>Added ${when(x.created_at)}</div></div><button class="sbtn" data-unenrol="${esc(x.id)}">Remove</button></div>`).join('')||'<div class="row"><div class="tx" style="cursor:default"><b>Off</b><div>With this on, a stolen password isn\u2019t enough to get in.</div></div></div>')+`<div class="row"><button class="sbtn ${f.length?'':'pri'}" data-enrol="1">${f.length?'Add a second device, in case you lose this one':'Turn on two-step sign-in'}</button></div><div id="seEnrol" style="padding:0 18px"></div>`);
  $('seAdmin').classList.toggle('hide',!acc.admin);if(!acc.admin)return;
  const r=await sb.rpc('team_access');if(r.error)return fail(r.error);people=r.data||[];
  $('seTeam').innerHTML=block('Who has access','Switching someone off signs them out everywhere',`<div class="row"><div class="tx" style="cursor:default"><b>Everyone must use two-step sign-in</b><div>${acc.required?'On. Anyone without it is asked to set it up before they can get in.':f.length?'Off. Turning it on asks everyone to set it up next time they open the app.':'Off. Turn it on for yourself first.'}</div></div><button class="sbtn" data-rule="${acc.required?0:1}" ${acc.required||f.length?'':'disabled'}>${acc.required?'Turn off':'Turn on'}</button></div>`+
   people.map(p=>{const me=p.email===b.me().email;return `<div class="row"><div class="tx" style="cursor:default"><b>${esc(p.email)}</b><div>Two-step ${p.two_step?'on':'<span class="late">off</span>'} · last signed in ${when(p.last_in)}${p.active?'':' · <span class="late">access off</span>'}</div></div>${me?'<span class="pill">You, admin</span>':`<select data-role="${esc(p.email)}" aria-label="Role for ${esc(p.email)}" style="width:auto"><option value="staff">Staff</option><option value="admin" ${p.role==='admin'?'selected':''}>Admin</option></select><button class="sbtn" data-active="${esc(p.email)}" data-to="${p.active?0:1}">${p.active?'Switch off':'Switch on'}</button>`}</div>`}).join('')+
   '<div class="row"><div class="tx" style="cursor:default"><div>Admins can delete records, export everything, see this page in full and manage access. Staff can do everything else, and export up to 500 rows at a time.</div></div></div>');
  rows=[];loadLog()}
const NAMES={firms:'firm',contacts:'person',products:'deal',deals:'researched deal',outreach:'contact history',raise_firms:'pipeline card',introducer_firms:'introducer',introduced_investors:'introduced investor',crm_docs:'document',doc_links:'document link',email_templates:'template',tracked_emails:'email',campaigns:'campaign',tasks:'reminder',sequences:'follow-up sequence',sequence_people:'follow-up',investments:'investment',invest_money:'payment on an investment',fee_terms:'commission rate',agreements:'agreement',investor_evidence:'proof of investor status',rooms:'data room',room_docs:'data room document',room_steps:'data room milestone',room_guests:'data room access',sign_words:'signing wording',cert_links:'self-certification link',approaches:'introducer outreach',approach_rules:'country rule for outreach',approach_setup:'outreach set-up',approach_words:'outreach wording',lists:'list',team_members:'access',team_settings:'security setting'};
const say=r=>{const d=r.detail||{},n=NAMES[r.tab]||r.tab;
  if(!r.tab)return r.action==='export'?`Exported ${num(d.rows)} ${esc(d.what||'rows')}`:r.action==='sign in'?'Signed in':esc(r.action[0].toUpperCase()+r.action.slice(1));
  if(r.action==='insert')return `Added ${n}${d.name?' \u201c'+esc(d.name)+'\u201d':''}`;if(r.action==='delete')return `Deleted ${n}${d.name||d.title?' \u201c'+esc(d.name||d.title)+'\u201d':''}`;
  return `Changed ${n}: `+Object.entries(d).slice(0,3).map(([k,v])=>`${esc(k.replace(/_/g,' '))} ${v.from?`from \u201c${esc(String(v.from).slice(0,60))}\u201d `:''}to \u201c${esc(String(v.to??'nothing').slice(0,60))}\u201d`).join(', ')};
async function loadLog(){let q=sb.from('activity_log').select('id,at,who,action,tab,firm_id,detail').order('id',{ascending:false}).limit(50);if(person)q=q.eq('who',person);if(rows.length)q=q.lt('id',rows.at(-1).id);const {data,error}=await q;if(error)return fail(error);rows.push(...data);
  $('seLog').innerHTML=`<section class="block"><header><h2>Activity log</h2><select id="sePerson" aria-label="Person" style="width:auto;margin-left:auto"><option value="">Everyone</option>${people.map(p=>`<option ${p.email===person?'selected':''}>${esc(p.email)}</option>`).join('')}</select></header>${rows.map(r=>`<div class="row"><div class="tx" data-firm="${r.firm_id||''}"><b>${who(r.who)}</b> ${say(r)}<div>${when(r.at)}</div></div></div>`).join('')||'<div class="empty">Sign-ins, exports and every change to a record will be listed here.</div>'}${data.length===50?'<div class="row"><button class="sbtn" data-morelog="1">Show more</button></div>':''}</section>`}
$('v-security').addEventListener('click',async e=>{const x=e.target.closest('button');if(!x)return;const d=x.dataset;
  if(d.enrol)return enrolScreen($('seEnrol'),load);if(d.morelog)return loadLog();
  if(d.unenrol)return ask('Remove this device?','<p>If it\u2019s your only one, your account goes back to a password alone.</p>','Remove',async()=>{const {error}=await sb.auth.mfa.unenroll({factorId:d.unenrol});if(error)return fail(error);await log('two-step off');await sb.auth.refreshSession();load()});
  const rpc=async(f,p,m)=>{const {error}=await sb.rpc(f,p);if(error)return fail(error);toast(m);await refresh();load()};
  if(d.rule)return ask(d.rule==='1'?'Make two-step sign-in required?':'Stop requiring two-step sign-in?',d.rule==='1'?'<p>Anyone without it sets it up the next time they open the app, before they can see anything.</p>':'<p>People who have it on keep it.</p>',d.rule==='1'?'Require it':'Stop requiring it',()=>rpc('set_two_step_rule',{p_on:d.rule==='1'},'Saved'));
  if(d.active){const p=people.find(y=>y.email===d.active),on=d.to==='1';return ask(on?'Switch access back on?':'Switch off access?',`<p>${esc(p.email)} ${on?'will be able to sign in again.':'will be signed out everywhere and can\u2019t get back in. Their history stays.'}</p>`,on?'Switch on':'Switch off',()=>rpc('set_member',{p_email:p.email,p_role:p.role,p_active:on},'Saved'))}});
$('v-security').addEventListener('change',async e=>{if(e.target.id==='sePerson'){person=e.target.value;rows=[];return loadLog()}const r=e.target.dataset.role;if(!r)return;const p=people.find(y=>y.email===r),{error}=await sb.rpc('set_member',{p_email:r,p_role:e.target.value,p_active:p.active});if(error)fail(error);else toast('Saved');load()});
const refresh=async()=>{const {data}=await sb.rpc('my_access');if(data)acc=data};
return {gate,load,log,isAdmin:()=>!!acc.admin,exportCap:()=>acc.admin?Infinity:500,signedOut:()=>{session=null;panel(false)}}};
