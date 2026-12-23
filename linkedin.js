// LinkedIn outreach: a daily queue of connection requests and messages. LinkedIn bans tools that send for you, so this
// prepares each one and a person sends it. Each person queued is a row in campaigns, so the steps also show on the firm and on Today.
window.LINKEDIN=(sb,b)=>{
const {$,esc,num,toast,fail,ask,who,dayOf,texts,pitchOf,safeUrl}=b;
const DAILY=15,LIMIT=300,GAP=5,KINDS=['li_connect','li_msg'];
const ok=({data,error})=>{if(error)throw error;return data},guard=f=>async(...a)=>{try{return await f(...a)}catch(e){fail(e);return false}};
const iso=d=>{const x=new Date(d);return new Date(x-x.getTimezoneOffset()*6e4).toISOString().slice(0,10)},today=()=>iso(Date.now());
// The n-th working day from today, counting today as 0 when it is one.
const workday=n=>{const d=new Date();for(;;){if(d.getDay()%6&&n--<=0)return iso(d);d.setDate(d.getDate()+1)}};
const later=n=>{const d=new Date();d.setDate(d.getDate()+n);return iso(d)};
const open=s=>!s.done&&!s.skip,step=(c,k)=>c.steps.find(s=>s.k===k);
let camps=[],now=[],msgs=[],waiting=[],sent=0,cur=null,texted={};

const load=guard(async()=>{const me=b.me().email;
  camps=ok(await sb.from('campaigns').select('id,firm_id,contact_id,pitch,steps,status,created_at,firms(id,name,asset_classes),contacts(id,name,title,linkedin,do_not_contact)').eq('created_by',me).neq('status','stopped').order('id',{ascending:false}).limit(1000)).reverse().filter(c=>c.contacts&&c.steps.some(s=>KINDS.includes(s.k)));
  const live=camps.filter(c=>c.status==='active'&&!c.contacts.do_not_contact),ids=live.map(c=>c.contact_id),known=new Set();
  for(let i=0;i<ids.length;i+=150)ok(await sb.from('connections').select('contact_id').eq('owner',me).neq('source','gmail').in('contact_id',ids.slice(i,i+150))).forEach(k=>known.add(k.contact_id));
  const due=k=>c=>{const s=step(c,k);return s&&open(s)&&s.due<=today()};
  live.forEach(c=>c.joined=known.has(c.contact_id));
  now=live.filter(c=>!c.joined&&due('li_connect')(c));
  // A message can only go once they have accepted. Gmail's LinkedIn notices tell us, or the person presses "They accepted".
  const asked=live.filter(c=>{const a=step(c,'li_connect'),m=step(c,'li_msg');return m&&open(m)&&(c.joined||!a||!open(a))});
  msgs=asked.filter(c=>c.joined);waiting=asked.filter(c=>!c.joined);
  sent=camps.filter(c=>step(c,'li_connect')?.done===today()).length;cur=[...msgs,...now].find(c=>c.id===cur?.id)||msgs[0]||now[0]||null;draw()});

const words=async c=>{if(texted[c.id])return texted[c.id];const deals=ok(await sb.from('deals').select('counterparty,year').eq('firm_id',c.firm_id).order('year',{ascending:false,nullsFirst:false}).limit(5)),t=texts(c.firms,c.contacts,deals,pitchOf(c));return texted[c.id]={note:t.li_note,msg:t.li_msg}};
const person=c=>`<b>${esc(c.contacts.name)}</b><div>${esc([c.contacts.title,c.firms?.name].filter(Boolean).join(', '))}</div>`;
const list=(t,sub,l,act)=>l.length?`<section class="block"><header><h2>${t}</h2>${sub?`<p>${sub}</p>`:''}<span class="n">${num(l.length)}</span></header>${l.slice(0,40).map(c=>`<div class="row"><div class="tx" data-firm="${c.firm_id}">${person(c)}</div><div class="act">${act(c)}</div></div>`).join('')}</section>`:'';
async function draw(){const done=camps.filter(c=>step(c,'li_connect')?.done),acc=done.filter(c=>c.joined||step(c,'li_msg')?.done);
  $('liStats').innerHTML=[[`${num(sent)} of ${DAILY}`,'Requests sent today'],[num(now.length),'Ready to send'],[num(waiting.length),'Waiting to accept'],[done.length?Math.round(100*acc.length/done.length)+'%':'–','Accepted']].map(([v,k])=>`<div class="stat"><b>${v}</b><span>${k}</span></div>`).join('');
  const rest=[...msgs,...now].filter(c=>c!==cur);
  $('liRest').innerHTML=list('Next','',rest,c=>`<button class="sbtn" data-lipick="${c.id}">${c.joined?'Write message':'Open'}</button>`)+list('Waiting for them to accept','Their message is ready as soon as they do',waiting,c=>`<button class="sbtn" data-liacc="${c.id}">They accepted</button><button class="sbtn" data-listop="${c.id}">Stop</button>`);
  if(!cur){$('liNow').innerHTML=`<div class="panel empty">${camps.length?'That\u2019s everything for today.':'Tick people on the People page and press LinkedIn. They\u2019ll be lined up here, a few each day.'}<div class="bar1" style="justify-content:center;margin-top:12px"><a class="btn pri" href="#people">Choose people</a></div></div>`;return}
  const c=cur,m=c.joined;let t;try{t=await words(c)}catch(e){return fail(e)}if(cur!==c)return;
  $('liNow').innerHTML=`${!m&&sent>=DAILY?`<div class="warnbox" role="status"><p>You\u2019ve sent ${num(sent)} today. LinkedIn restricts accounts that send too many, so leave the rest until tomorrow.</p></div>`:''}<div class="panel stack" id="liCard"><div class="tx" data-firm="${c.firm_id}" style="cursor:pointer">${person(c)}</div>
   <div><label for="liT">${m?'Message':'Note'}</label><textarea id="liT" ${m?'':`maxlength="${LIMIT}"`} style="min-height:${m?190:120}px;line-height:1.5">${esc(m?t.msg:t.note)}</textarea>${m?'':'<p class="muted" id="liN" style="margin:4px 0 0;font-size:13.5px"></p>'}</div>
   <div class="bar1" style="margin:0"><button class="btn pri" data-ligo="1">Copy and open LinkedIn</button><button class="btn" data-lidone="1">Mark as sent</button><button class="btn ghost" data-liskip="1">Skip</button></div>
   <p class="muted" style="margin:0;font-size:13.5px">${m?'Paste it into the chat, send it, then press Mark as sent.':'Press Connect on their profile, add the note, then press Mark as sent. Free LinkedIn accounts only get a few notes a month, so sending without one is fine too.'}</p></div>`;
  const count=()=>{texted[c.id][m?'msg':'note']=$('liT').value;if($('liN'))$('liN').textContent=`${LIMIT-$('liT').value.length} characters left`};$('liT').oninput=count;count()}

const save=async(c,steps,status)=>ok(await sb.from('campaigns').update({steps,status:status||(steps.every(s=>!open(s))?'done':'active'),updated_at:new Date().toISOString()}).eq('id',c.id));
const mark=(c,k,u)=>c.steps.map(s=>s.k===k?{...s,...u}:s);
let busy=false;const once=f=>guard(async x=>{if(busy)return;busy=true;try{await f(x)}finally{busy=false}});
const byId=id=>camps.find(c=>c.id===+id);
const H={
 lipick:x=>{cur=byId(x.dataset.lipick);draw();scrollTo({top:0})},
 ligo:()=>{const c=cur,url=c.contacts.linkedin?safeUrl(c.contacts.linkedin):'https://www.linkedin.com/search/results/people/?keywords='+encodeURIComponent(c.contacts.name+' '+(c.firms?.name||''));window.open(url,'_blank','noopener');navigator.clipboard.writeText($('liT').value).then(()=>toast('Copied, ready to paste'),()=>toast('Could not copy. Select the text and copy it.'))},
 lidone:once(async()=>{const c=cur,k=c.joined?'li_msg':'li_connect';let steps=mark(c,k,{done:today()});
   if(k==='li_connect')steps=steps.map(s=>s.k==='li_msg'&&open(s)?{...s,due:later(GAP)}:s);
   await save(c,steps);ok(await sb.from('outreach').insert({firm_id:c.firm_id,contact_id:c.contact_id,channel:'LinkedIn',notes:k==='li_msg'?'LinkedIn message':'LinkedIn connection request'}));
   cur=null;toast('Marked as sent');await load()}),
 liskip:once(async()=>{const c=cur;await save(c,mark(c,c.joined?'li_msg':'li_connect',{skip:true}).map(s=>!c.joined&&s.k==='li_msg'?{...s,skip:true}:s));cur=null;await load()}),
 liacc:once(async x=>{const c=byId(x.dataset.liacc);ok(await sb.from('connections').upsert({contact_id:c.contact_id,owner:b.me().email,connected_on:today(),source:'linkedin'},{onConflict:'contact_id,owner'}));cur=c;await load()}),
 listop:once(async x=>{const c=byId(x.dataset.listop);await save(c,c.steps.map(s=>open(s)?{...s,skip:true}:s),'stopped');await load()})};
$('v-linkedin').addEventListener('click',e=>{const x=e.target.closest('button');if(x)for(const k in H)if(k in x.dataset)return H[k](x);const f=e.target.closest('[data-firm]');if(f?.dataset.firm)b.openFirm(+f.dataset.firm)});

// Line people up. Leaves out anyone we shouldn't or needn't ask, and says how many and why.
const start=guard(async ids=>{const me=b.me().email,since=new Date(Date.now()-90*864e5).toISOString().slice(0,10);
  const [appr,cs,act,con,out,mine]=await Promise.all([sb.from('approaches').select('contact_id').not('state','in','("quiet","closed")').in('contact_id',ids).then(ok),sb.from('contacts').select('id,name,firm_id,linkedin,do_not_contact').in('id',ids).then(ok),sb.from('campaigns').select('contact_id').eq('status','active').in('contact_id',ids).then(ok),sb.from('connections').select('contact_id').eq('owner',me).neq('source','gmail').in('contact_id',ids).then(ok),sb.from('outreach').select('contact_id,by_email,channel').in('contact_id',ids).gte('happened_on',since).neq('by_email',me).limit(1000).then(ok),sb.from('campaigns').select('steps').eq('created_by',me).eq('status','active').limit(1000).then(ok)]);
  const has=(l,c)=>l.some(x=>x.contact_id===c.id),why={'in introducer outreach':0,'marked do not contact':0,'already in a campaign':0,'contacted by a colleague in the last 90 days':0,'without a LinkedIn profile or firm':0};
  const go=cs.filter(c=>{const r=has(appr,c)?0:c.do_not_contact?1:has(act,c)?2:has(out,c)?3:!c.linkedin||!c.firm_id?4:-1;if(r<0)return true;why[Object.keys(why)[r]]++;return false});
  const left=Object.entries(why).filter(x=>x[1]).map(([k,n])=>`${num(n)} ${k}`),skipped=left.length?`<p class="muted" style="margin:0">Left out: ${left.join(', ')}.</p>`:'';
  if(!go.length)return toast('Nobody to add. '+left.join(', '));
  const P=Object.entries(b.pitches).filter(([k])=>k!=='custom'),custom=JSON.parse(localStorage.getItem('pitchCustom')||'null');if(custom?.short)P.push(['custom',{...custom,name:'Your own wording'}]);
  if(!P.length)return toast('Write the wording for a deal first, from Outreach campaign on any firm');
  ask(`Line up ${num(go.length)} on LinkedIn`,`<div><label for="mdR">Deal</label><select id="mdR">${P.map(([k,v])=>`<option value="${k}">${esc(v.name)}</option>`).join('')}</select></div><div><label for="mdA">New people a day</label><input id="mdA" type="number" min="1" max="${DAILY}" value="${DAILY}" required></div><p class="muted" style="margin:0">You send each one yourself. The note and the message are written for you, and the message waits until they accept.</p>${skipped}`,'Line them up',guard(async()=>{
    const per=Math.min(DAILY,Math.max(1,+$('mdA').value||DAILY)),[key,p]=P.find(([k])=>k===$('mdR').value),pitch=JSON.stringify({key,subject:p.subject,long:p.long,short:p.short});
    // Fill each working day up to the daily number, counting what is already lined up.
    const used={};mine.forEach(c=>c.steps.forEach(s=>{if(s.k==='li_connect'&&open(s)){const d=s.due<today()?today():s.due;used[d]=(used[d]||0)+1}}));let n=0;
    const slot=()=>{for(;;){const d=workday(n);if((used[d]||0)<per){used[d]=(used[d]||0)+1;return d}n++}};
    const rows=go.map(c=>{const conn=has(con,c),d=conn?today():slot(),msg={k:'li_msg',label:'LinkedIn message once they accept',ch:'LinkedIn',due:conn?d:iso(new Date(new Date(d+'T12:00').getTime()+GAP*864e5)),done:null,skip:false};return {firm_id:c.firm_id,contact_id:c.id,pitch,steps:conn?[msg]:[{k:'li_connect',label:'LinkedIn connection request',ch:'LinkedIn',due:d,done:null,skip:false},msg]}});
    ok(await sb.from('campaigns').insert(rows));toast(`${num(rows.length)} lined up`);if(location.hash==='#linkedin')load();else location.hash='linkedin'}))});
return {load,start}};
