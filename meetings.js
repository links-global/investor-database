// Meetings: what's coming up, how the last ones went, and each person's booking link. The calendar function talks to Google;
// this only shows what it saved. Blocks for Today and for a firm are drawn here too, so a meeting looks the same everywhere.
window.MEETINGS=(sb,b)=>{
const {$,esc,num,toast,fail,ask,who,data:D}=b;
const ok=({data,error})=>{if(error)throw error;return data},guard=f=>async(...a)=>{try{return await f(...a)}catch(e){fail(e);return false}};
const cal=async body=>{const {data,error}=await sb.functions.invoke('calendar',{body});return error?{error:'The calendar is not available right now.'}:data};
const COLS='id,firm_id,contact_id,title,starts_at,ends_at,status,join_url,event_url,owner,guests,source,guest_name,guest_email,guest_firm,guest_phone,guest_note,outcome,followed_at,firms(name),contacts(name)';
const me=()=>b.me().email,q=()=>sb.from('meetings').select(COLS).eq('status','booked');
const same=(x,y)=>x.toDateString()===y.toDateString(),clock=d=>new Date(d).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
const day=d=>{const x=new Date(d),t=new Date(),n=new Date();n.setDate(n.getDate()+1);return same(x,t)?'Today':same(x,n)?'Tomorrow':x.toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'})};
const seen=new Map(),keep=l=>{l.forEach(m=>seen.set(m.id,m));return l};
const person=m=>m.contacts?.name||m.guest_name||m.guests?.[0]?.n||m.guests?.[0]?.e||'',firm=m=>m.firms?.name||m.guest_firm||'';
const safe=u=>b.safeUrl(u),out=m=>m.guests?.length&&m.guests.every(g=>g.r==='declined');
const mineOnly=m=>m.owner===me();
// Coming up: today and the next week. Past: ended in the last two weeks and nobody has said how it went.
async function load2(mine){const now=new Date().toISOString(),wk=new Date(Date.now()+7*864e5).toISOString(),ago=new Date(Date.now()-14*864e5).toISOString();
  const own=x=>mine?x.eq('owner',me()):x,[next,past,all,calls]=await Promise.all([own(q().gt('ends_at',now).lt('starts_at',wk)).order('starts_at').limit(100).then(ok),own(q().lt('ends_at',now).gt('ends_at',ago).is('followed_at',null)).order('starts_at',{ascending:false}).limit(50).then(ok),
    sb.from('meetings').select('firm_id').eq('status','booked').gt('starts_at',now).not('firm_id','is',null).limit(1000).then(ok),b.calls.waiting()]);
  return {calls,next:keep(next),past:keep(past.filter(m=>!out(m))),firms:new Set(all.map(m=>m.firm_id))}}
const row=(m,o={})=>{const p=person(m),f=firm(m),past=new Date(m.ends_at)<new Date();
  return `<div class="row mt"><div class="when"><b>${clock(m.starts_at)}</b><span>${day(m.starts_at)}</span></div><div class="tx" ${m.firm_id&&!o.firm?`data-firm="${m.firm_id}"`:'style="cursor:default"'}><b>${esc(p||m.title||'Meeting')}</b>${f&&!o.firm?', '+esc(f):''}<div>${[p?esc(m.title):'',mineOnly(m)?'':'with '+who(m.owner),m.source==='booking'?'Booked through your link'.replace('your',mineOnly(m)?'your':'their'):'',out(m)?'<span class="late">They declined</span>':''].filter(Boolean).join(' · ')}</div>${m.guest_note?`<div>\u201c${esc(m.guest_note)}\u201d</div>`:''}${m.outcome?`<div>${esc(m.outcome)}</div>`:''}</div>
  <div class="act">${!m.firm_id?`<button class="sbtn" data-mtfirm="${m.id}">Add to a firm</button>`:''}${past?`<button class="sbtn ${m.followed_at?'':'pri'}" data-mtdone="${m.id}">${m.followed_at?'Edit notes':'Add notes'}</button>`:`${m.join_url?`<a class="sbtn pri" href="${esc(safe(m.join_url))}" target="_blank" rel="noopener">Join</a>`:m.guest_phone?`<a class="sbtn pri" href="tel:${esc(m.guest_phone.replace(/[^+\d]/g,''))}">Call</a>`:''}${mineOnly(m)?`<button class="sbtn" data-mtcancel="${m.id}">Cancel</button>`:''}`}${m.event_url&&!past?`<a class="sbtn" href="${esc(safe(m.event_url))}" target="_blank" rel="noopener">Calendar</a>`:''}</div></div>`};
const block=(t,sub,l,o)=>`<section class="block"><header><h2>${t}</h2>${sub?`<p>${sub}</p>`:''}<span class="n">${num(l.length)}</span></header>${l.map(m=>row(m,o)).join('')}</section>`;
// For the Today page: today's and tomorrow's meetings, then any that need notes.
function todayHtml(t){if(!t)return '';const end=new Date();end.setDate(end.getDate()+2);end.setHours(0,0,0,0);const n=t.next.filter(m=>new Date(m.starts_at)<end);
  return (n.length?block('Your meetings','Today and tomorrow',n).replace('Your meetings',t.mine?'Your meetings':'Meetings'):'')+(t.past.length?block('How did it go?','Add a note and the next step while it\u2019s fresh',t.past.slice(0,6)):'')+b.calls.block(t.calls)}
async function firmHtml(id){const [l0,notes]=await Promise.all([q().eq('firm_id',id).order('starts_at',{ascending:false}).limit(12).then(ok),b.calls.firmHtml(id)]),l=keep(l0),now=new Date(),up=l.filter(m=>new Date(m.ends_at)>now).reverse(),past=l.filter(m=>new Date(m.ends_at)<=now).slice(0,4);
  return (up.length||past.length?`<div class="sec"><h3>Meetings</h3>${[...up,...past].map(m=>row(m,{firm:1})).join('')}</div>`:'')+notes}

/* ---------- the Meetings page ---------- */
let mine=true,page=null,st=null;
const url=s=>new URL(s,b.base).href;
const connect=s=>s.can_meet?(s.error?`<div class="gmbar"><span>${esc(s.error)}</span><button class="btn" data-mtsync="1">Try again</button></div>`:''):`<div class="gmbar"><span>${s.connected?'Reconnect Google once so your meetings show here and your booking link works. Tick every box Google shows.':'Connect Google so your meetings show here and people can book time with you.'}</span><button class="btn pri" data-gmgo="1">${s.connected?'Reconnect':'Connect'} Google</button></div>`;
const load=guard(async()=>{const now=new Date().toISOString(),own=x=>mine?x.eq('owner',me()):x;let s,next,past,calls,fathom;
  [s,page,next,past,calls,fathom]=await Promise.all([cal({action:'status'}),sb.from('booking_pages').select('*').eq('owner',me()).maybeSingle().then(ok),own(q().gt('ends_at',now)).order('starts_at').limit(200).then(ok),own(q().lt('ends_at',now)).order('starts_at',{ascending:false}).limit(60).then(ok),b.calls.waiting(),b.calls.setup()]);st=s;keep(next);keep(past);
  const todo=past.filter(m=>!m.followed_at&&!out(m)&&Date.now()-new Date(m.ends_at)<14*864e5),rest=past.filter(m=>!todo.includes(m));
  document.querySelectorAll('[data-mtscope]').forEach(x=>{const on=(x.dataset.mtscope==='mine')===mine;x.classList.toggle('on',on);x.setAttribute('aria-pressed',on)});
  const on=page?.active&&s.can_meet;
  $('mtBody').innerHTML=(s.error&&s.connected===undefined?`<div class="gmbar"><span>${esc(s.error)}</span></div>`:connect(s))+
   `<section class="block"><header><h2>Your booking link</h2><span class="pill ${on?'ok':''}" style="margin-left:auto">${on?'On':'Off'}</span></header><div class="row"><div class="tx" style="cursor:default">${on?`<a href="${esc(url(page.slug))}" target="_blank" rel="noopener">${esc(url(page.slug).replace('https://',''))}</a><div>${num(page.minutes)} minutes, ${page.place==='meet'?'on Google Meet':'by phone'}. Only shows times when your calendar is free.</div>`:'<div>Send one link and let an investor pick a time that suits you both. It only shows when you\u2019re free, never what\u2019s in your calendar.</div>'}</div><div class="act">${on?`<button class="sbtn pri" data-mtcopy="1">Copy link</button>`:''}<button class="sbtn ${on?'':'pri'}" data-mtset="1">${page?'Settings':'Set it up'}</button></div></div></section>`+fathom+b.calls.block(calls)+
   (next.length?block('Coming up','',next):'<section class="block"><header><h2>Coming up</h2></header><div class="empty">No meetings with investors in the diary.</div></section>')+(todo.length?block('How did it go?','Add a note and the next step',todo):'')+(rest.length?block('Past meetings','',rest):'')});
const refresh=()=>{if(!$('v-meetings').classList.contains('hide'))load();b.refresh()};

const DAYS=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const zones=()=>{try{return Intl.supportedValuesOf('timeZone')}catch(_){return ['Europe/London']}};
function settings(){const nm=b.myName(),p=page||{slug:nm.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,''),name:nm,intro:'',minutes:30,place:'meet',days:{1:['09:00','17:00'],2:['09:00','17:00'],3:['09:00','17:00'],4:['09:00','17:00'],5:['09:00','17:00']},tz:Intl.DateTimeFormat().resolvedOptions().timeZone||'Europe/London',notice_hours:12,gap_minutes:15,ahead_days:30,per_day:4,active:true};
  const sel=(id,l,v,o)=>`<div><label for="${id}">${l}</label><select id="${id}">${o.map(([k,t])=>`<option value="${k}" ${String(k)===String(v)?'selected':''}>${t}</option>`).join('')}</select></div>`;
  ask('Your booking link',`<label class="ckl"><input type="checkbox" id="bkOn" ${p.active?'checked':''}><div>Booking link on<span>When someone books, Google sends them the invitation from your calendar straight away.</span></div></label>
   <div class="two"><div><label for="bkN">Your name</label><input id="bkN" required maxlength="80" value="${esc(p.name)}"></div><div><label for="bkS">Link ends with</label><input id="bkS" required maxlength="40" pattern="[a-z0-9][a-z0-9\\-]+" title="Small letters, numbers and dashes" value="${esc(p.slug)}"></div></div>
   <div><label for="bkI">Short note at the top (optional)</label><textarea id="bkI" maxlength="400" style="min-height:60px">${esc(p.intro||'')}</textarea></div>
   <div class="two">${sel('bkM','Length',p.minutes,[[15,'15 minutes'],[30,'30 minutes'],[45,'45 minutes'],[60,'1 hour']])}${sel('bkP','Where',p.place,[['meet','Google Meet'],['phone','I call them']])}</div>
   <fieldset class="bkd"><legend>When you take calls</legend>${DAYS.map((d,i)=>{const h=p.days[i+1];return `<div><label class="ck"><input type="checkbox" data-bkd="${i+1}" ${h?'checked':''}>${d}</label><input type="time" data-bkf="${i+1}" aria-label="${d} from" value="${h?.[0]||'09:00'}"><input type="time" data-bkt="${i+1}" aria-label="${d} until" value="${h?.[1]||'17:00'}"></div>`}).join('')}</fieldset>
   ${sel('bkZ','Your time zone',p.tz,[...new Set([p.tz,...zones()])].map(z=>[z,z.replace(/_/g,' ')]))}
   <div class="two">${sel('bkH','Shortest notice',p.notice_hours,[[2,'2 hours'],[12,'12 hours'],[24,'1 day'],[48,'2 days']])}${sel('bkG','Gap around meetings',p.gap_minutes,[[0,'None'],[15,'15 minutes'],[30,'30 minutes']])}</div>
   <div class="two">${sel('bkA','How far ahead',p.ahead_days,[[14,'2 weeks'],[30,'1 month'],[60,'2 months']])}${sel('bkX','Most in one day',p.per_day,[2,3,4,6,8].map(n=>[n,n+' bookings']))}</div><p class="late" id="bkE" role="alert" style="margin:0"></p>`,'Save',guard(async()=>{
    const v=i=>$(i).value,days={};for(let i=1;i<8;i++){if(!$('mdBody').querySelector(`[data-bkd="${i}"]`).checked)continue;const f=$('mdBody').querySelector(`[data-bkf="${i}"]`).value,t=$('mdBody').querySelector(`[data-bkt="${i}"]`).value;if(!f||!t||f>=t){$('bkE').textContent=`On ${DAYS[i-1]}, the end time needs to be after the start.`;return false}days[i]=[f,t]}
    if(!Object.keys(days).length){$('bkE').textContent='Choose at least one day.';return false}
    if(['404','app','book','d','index','supabase','tools','vendor'].includes(v('bkS').trim().toLowerCase())){$('bkE').textContent='That ending is already used by the app. Choose another.';return false}
    const {error}=await sb.from('booking_pages').upsert({owner:me(),active:$('bkOn').checked,name:v('bkN').trim(),slug:v('bkS').trim().toLowerCase(),intro:v('bkI').trim()||null,minutes:+v('bkM'),place:v('bkP'),days,tz:v('bkZ'),notice_hours:+v('bkH'),gap_minutes:+v('bkG'),ahead_days:+v('bkA'),per_day:+v('bkX')});
    if(error){if(error.code==='23505'){$('bkE').textContent='Someone else uses that link ending. Choose another.';return false}throw error}
    bk=null;toast('Saved');load()}))}
let bk=null;const bookingLink=async()=>{if(bk===null){const p=ok(await sb.from('booking_pages').select('slug,active').eq('owner',me()).maybeSingle());bk=p?.active?url(p.slug):''}return bk};

/* ---------- booking a meeting from a firm ---------- */
const book=guard(async(fid,cid)=>{const [cs,f]=await Promise.all([sb.from('contacts').select('id,name,email,do_not_contact').eq('firm_id',fid).order('name').limit(200).then(ok),sb.from('firms').select('name').eq('id',fid).single().then(ok)]),d=new Date();d.setDate(d.getDate()+1);while([0,6].includes(d.getDay()))d.setDate(d.getDate()+1);const dd=new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10);
  ask('Book a meeting',`<div><label for="mbC">Who with</label><select id="mbC"><option value="">${esc(f.name)}, nobody in particular</option>${cs.filter(c=>!c.do_not_contact).map(c=>`<option value="${c.id}" ${c.id===cid?'selected':''}>${esc(c.name)}${c.email?'':' (no email)'}</option>`).join('')}</select></div>
   <div><label for="mbT">Title</label><input id="mbT" required maxlength="200" value="${esc(`${f.name} and Links Global Partners`)}"></div><div class="two"><div><label for="mbD">Date</label><input id="mbD" type="date" required value="${dd}" min="${b.day()}"></div><div><label for="mbH">Time</label><input id="mbH" type="time" required value="10:00"></div></div>
   <div class="two"><div><label for="mbL">Length</label><select id="mbL"><option value="15">15 minutes</option><option value="30" selected>30 minutes</option><option value="45">45 minutes</option><option value="60">1 hour</option><option value="90">1 hour 30</option></select></div></div>
   <label class="ckl"><input type="checkbox" id="mbM" checked><div>Add a Google Meet link</div></label><label class="ckl"><input type="checkbox" id="mbI"><div>Email them an invitation<span id="mbW">Google sends it as soon as you press Book.</span></div></label><p class="late" id="mbE" role="alert" style="margin:0"></p>`,'Book',guard(async()=>{
    const c=cs.find(x=>x.id===+$('mbC').value),at=new Date($('mbD').value+'T'+$('mbH').value);if($('mbI').checked&&!c?.email){$('mbE').textContent='Choose someone with an email address, or untick the invitation.';return false}
    const w=b.lint($('mbT').value).filter(x=>$('mbI').checked);if(w.length&&!ask.sure){$('mbE').textContent=w.join(' ')+' Press Book again to go ahead.';ask.sure=true;return false}
    const r=await cal({action:'create',firm_id:fid,contact_id:c?.id||null,title:$('mbT').value,start:at.toISOString(),minutes:+$('mbL').value,meet:$('mbM').checked,invite:$('mbI').checked,force:!!ask.force});
    if(r.clash){$('mbE').textContent=`You already have \u201c${r.clash.join('\u201d and \u201c')}\u201d then. Change the time, or press Book again to keep it.`;ask.force=true;return false}
    if(r.error){$('mbE').textContent=r.error+(r.reconnect?' You can do this on the Meetings page.':'');return false}
    toast('Booked for '+day(at)+' at '+clock(at));b.openFirm(fid);refresh()}));
  ask.force=ask.sure=false;$('mdBody').addEventListener('input',()=>{ask.force=ask.sure=false;$('mbE')&&($('mbE').textContent='')},{once:false})});

/* ---------- after a meeting ---------- */
function notes(m){ask('How did it go?',`<div><label for="mnO">Notes</label><textarea id="mnO" maxlength="2000" style="min-height:110px" placeholder="What they said, what they want to see">${esc(m.outcome||'')}</textarea></div>${m.firm_id?`<div class="two"><div><label for="mnT">Next step (optional)</label><input id="mnT" maxlength="300" placeholder="e.g. Send the data room"></div><div><label for="mnD">By</label><input id="mnD" type="date" min="${b.day()}"></div></div>`:''}<label class="ckl"><input type="checkbox" id="mnN"><div>It didn\u2019t happen</div></label>`,'Save',guard(async()=>{
    const no=$('mnN').checked,t=$('mnO').value.trim(),o=no?['Didn\u2019t happen',t].filter(Boolean).join('. '):t,step=$('mnT')?.value.trim();
    ok(await sb.from('meetings').update({outcome:o||null,followed_at:new Date().toISOString()}).eq('id',m.id));
    ok(await sb.from('outreach').update({notes:[m.title,o].filter(Boolean).join(': '),channel:no?'Missed meeting':'Meeting'}).eq('external_id','meeting:'+m.id).eq('source','calendar'));
    if(step)await D.addTask({firm_id:m.firm_id,contact_id:m.contact_id,title:step,due:$('mnD').value||b.day()});toast(step?'Saved, with a reminder for the next step':'Saved');refresh()}))}
// A booking from someone we don't have yet: pick their firm, and they're added to it.
function toFirm(m){let pick=null;ask('Which firm is this?',`<div><label for="mfQ">Search firms</label><input id="mfQ" autocomplete="off" value="${esc(m.guest_firm||'')}"></div><div id="mfL" class="stack" style="gap:2px"></div><p class="muted" style="margin:0;font-size:14px">${m.guest_email?`${esc(m.guest_name)} (${esc(m.guest_email)}) will be added there.`:''} If the firm isn\u2019t here, add it on the Firms page first.</p>`,'Add',guard(async()=>{pick=$('mdBody').querySelector('[name=mfR]:checked')?.value;if(!pick){toast('Choose a firm');return false}
    let c=null;if(m.guest_email){const has=ok(await sb.from('contacts').select('id').ilike('email',m.guest_email.replace(/[%_\\]/g,'\\$&')).maybeSingle());c=has?.id||ok(await sb.from('contacts').insert({firm_id:+pick,name:m.guest_name,email:m.guest_email,phone:m.guest_phone||null,source:'Booking link',status:'Meeting booked'}).select('id').single()).id}
    ok(await sb.from('meetings').update({firm_id:+pick,contact_id:c}).eq('id',m.id));toast('Added');refresh()}));
  let n=0,t;const find=async()=>{const v=$('mfQ').value.trim(),i=++n;if(v.length<2)return $('mfL').innerHTML='';const r=(await D.quick(v)).filter(x=>x.k==='f');if(i!==n||!$('mfL'))return;$('mfL').innerHTML=r.map((x,j)=>`<label class="ck"><input type="radio" name="mfR" value="${x.id}" ${j?'':'checked'}><span>${esc(x.name)} <span class="muted">${esc(x.sub||'')}</span></span></label>`).join('')||'<p class="muted" style="margin:0">No firm with that name.</p>'};$('mfQ').oninput=()=>{clearTimeout(t);t=setTimeout(guard(find),200)};guard(find)()}
const H={mtdone:m=>notes(m),mtfirm:m=>toFirm(m),mtcancel:m=>ask('Cancel this meeting?',`<p>It comes out of your calendar${m.guests?.length?', and Google tells everyone invited':''}.</p>`,'Cancel the meeting',guard(async()=>{const r=await cal({action:'cancel',id:m.id});if(r.error){toast(r.error);return false}toast('Cancelled');refresh()}))};
document.addEventListener('click',e=>{const x=e.target.closest('[data-mtdone],[data-mtfirm],[data-mtcancel],[data-mtset],[data-mtcopy],[data-mtscope],[data-mtsync],[data-mtbook]');if(!x)return;const d=x.dataset;
  if(d.mtset)return settings();if(d.mtcopy)return b.copy(url(page.slug),'Booking link copied');if(d.mtscope){mine=d.mtscope==='mine';return load()}
  if(d.mtbook)return book(+d.mtbook,+d.cid||null);if(d.mtsync){x.disabled=true;return cal({action:'sync'}).then(r=>{if(r.error)toast(r.error);load()})}
  for(const k in H)if(d[k])return H[k](seen.get(+d[k]))});
return {load,upcoming:load2,todayHtml,firmHtml,bookingLink,connect:o=>cal({action:'start',...o}),sync:()=>cal({action:'sync'})}};
