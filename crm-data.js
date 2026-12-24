// Every database call the CRM screens make. Row-level security limits all of it to signed-in Links staff.
window.CRM_DATA=(sb,b)=>{
const ok=({data,error})=>{if(error)throw error;return data};
const rpc=async(f,p)=>ok(await sb.rpc(f,p))||[];
const gm=async body=>{const {data,error}=await sb.functions.invoke('gmail',{body});return error?{error:'Gmail is not available right now.'}:data};
const RAISE='id,firm_id,stage,owner,note,stage_since,amount,close_on,checks,closing,lost_reason';
// Campaigns made only of LinkedIn steps are worked through on the LinkedIn page, so Today shows them as one line.
const queued=p=>p.steps.every(s=>/^li_/.test(s.k));
const TASK='id,firm_id,contact_id,title,due,owner,firms(name),contacts(name)',flat=t=>({...t,firm:t.firms?.name,person:t.contacts?.name});
const D={
 async today(mine){const me=b.me().email;let q=sb.from('tasks').select(TASK).is('done_at',null).order('due').limit(300),c=sb.from('campaigns').select('id,firm_id,contact_id,steps,created_by,firms(name),contacts(name)').eq('status','active').limit(500);if(mine){q=q.eq('owner',me);c=c.eq('created_by',me)}
  const [t,cs,missed0,quiet0,feed,warm0,meet,seq,inv,out,agr,ev,box]=await Promise.all([q.then(ok),c.then(ok),rpc('crm_missed'),rpc('crm_quiet',{p_days:7}),rpc('crm_feed',{p_limit:25}),rpc('crm_nurture',{p_days:30}),b.meet.upcoming(mine),b.seq.waiting(mine),b.inv.waiting(mine),b.out.waiting(mine),b.agr.waiting(mine),b.ev.waiting(mine),D.outbox().catch(e=>{console.error(e.message);return []})]);
  // Nobody with a meeting in the diary needs chasing, but a question from them still shows: the database decides when it has been dealt with.
  const calm=m=>!meet.firms.has(m.firm_id),missed=missed0.filter(m=>!out.people.has(m.contact_id)&&(m.kind==='reply'||calm(m))),quiet=quiet0.filter(calm),warm=warm0.filter(calm);meet.mine=mine;
  return {meet,seq,inv,out,agr,ev,box,tasks:t.map(flat),linkedin:cs.filter(queued).filter(p=>p.steps.some(s=>s.k==='li_connect'&&!s.done&&!s.skip&&s.due<=b.day())).length,steps:cs.filter(p=>!queued(p)).flatMap(p=>p.steps.filter(s=>!s.done&&!s.skip).slice(0,1).map(s=>({title:s.label,due:s.due,ch:s.ch,firm_id:p.firm_id,contact_id:p.contact_id,owner:p.created_by,firm:p.firms?.name,person:p.contacts?.name}))),missed:mine?missed.filter(m=>m.owner===me):missed,quiet,feed,warm:mine?warm.filter(m=>m.owner===me):warm}},
 missed:()=>rpc('crm_missed'),team:async d=>{const [r,x]=await Promise.all([rpc('crm_team_report',{p_days:d}),rpc('crm_team_pace',{p_days:d})]);return r.map(m=>({...m,...x.find(y=>y.owner===m.owner)}))},
 async setTarget(owner,n){n?ok(await sb.from('team_targets').upsert({owner,weekly_people:n,set_by:b.me().email,updated_at:new Date().toISOString()})):ok(await sb.from('team_targets').delete().eq('owner',owner))},people:()=>rpc('crm_team'),
 async addTask(t){return ok(await sb.from('tasks').insert({title:t.title,due:t.due,firm_id:t.firm_id||null,contact_id:t.contact_id||null,...(t.owner?{owner:t.owner}:{}),...(t.done_at?{done_at:t.done_at}:{})}).select('id').single()).id},
 async delTask(id){ok(await sb.from('tasks').delete().eq('id',id))},
 async setTask(id,u){ok(await sb.from('tasks').update(u).eq('id',id))},
 // The soonest thing planned with each firm, for the pipeline cards: a reminder, a campaign step, a follow-up or a meeting.
 async nextSteps(ids){const out=new Map(),put=(f,due,title)=>{const x=out.get(f);if(due&&(!x||due<x.due))out.set(f,{due,title})},day=t=>{const d=new Date(t);return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10)};
  for(let i=0;i<ids.length;i+=150){const some=ids.slice(i,i+150),[t,c,s,m]=await Promise.all([sb.from('tasks').select('firm_id,title,due').is('done_at',null).in('firm_id',some).then(ok),sb.from('campaigns').select('firm_id,steps').eq('status','active').in('firm_id',some).then(ok),sb.from('sequence_people').select('firm_id,due').eq('state','active').in('firm_id',some).then(ok),sb.from('meetings').select('firm_id,starts_at').eq('status','booked').gt('starts_at',new Date().toISOString()).in('firm_id',some).then(ok)]);
   t.forEach(x=>put(x.firm_id,x.due,x.title));c.forEach(x=>{const n=x.steps.find(y=>!y.done&&!y.skip);if(n)put(x.firm_id,n.due,n.label)});s.forEach(x=>put(x.firm_id,x.due,'Follow-up email'));m.forEach(x=>put(x.firm_id,day(x.starts_at),'Meeting'))}
  return out},
 raises:async()=>ok(await sb.from('products').select('id,name,brand').order('id')),
 raiseFirms:async p=>ok(await sb.from('raise_firms').select(RAISE+',firms(name)').eq('product_id',p).order('stage_since').limit(1000)).map(r=>({...r,firm:r.firms?.name||''})),
 async addRaise(ids,p,stage){ok(await sb.from('raise_firms').upsert(ids.map(f=>({product_id:p,firm_id:f,stage})),{onConflict:'product_id,firm_id',ignoreDuplicates:true}))},
 async setRaise(id,u){if(u.stage&&u.stage!=='Passed')u={...u,lost_reason:null};ok(await sb.from('raise_firms').update(u).eq('id',id))},async delRaise(id){ok(await sb.from('raise_firms').delete().eq('id',id))},
 introFirms:async()=>ok(await sb.from('introducer_firms').select('id,firm_id,stage,owner,note,stage_since,firms(name)').order('stage_since').limit(1000)).map(r=>({...r,firm:r.firms?.name||''})),
 async addIntro(ids){ok(await sb.from('introducer_firms').upsert(ids.map(f=>({firm_id:f})),{onConflict:'firm_id',ignoreDuplicates:true}))},
 async setIntro(id,u){ok(await sb.from('introducer_firms').update(u).eq('id',id))},
 async introInvestors(f){let q=sb.from('introduced_investors').select('*,introducer_firms(firms(name)),products(name)').order('stage_since').limit(1000);if(f)q=q.eq('firm_id',f);return ok(await q).map(r=>({...r,firm:r.introducer_firms?.firms?.name||'',raise:r.products?.name||''}))},
 async addInvestor(u){ok(await sb.from('introduced_investors').insert(u))},async setInvestor(id,u){ok(await sb.from('introduced_investors').update(u).eq('id',id))},
 templates:async()=>ok(await sb.from('email_templates').select('*').order('name')),
 async saveTemplate({id,...t}){t.updated_at=new Date().toISOString();const q=id?sb.from('email_templates').update(t).eq('id',id):sb.from('email_templates').insert(t);const {data,error}=await q.select('id').single();if(error?.code==='23505')throw new Error('There is already a template with that name');return ok({data,error}).id},
 async delTemplate(id){ok(await sb.from('email_templates').delete().eq('id',id))},
 emails:firm=>rpc('crm_emails',{p_firm:firm||null,p_limit:200}),
 async contacts(ids){const cs=ok(await sb.from('contacts').select('id,name,email,firm_id,do_not_contact,firms(id,name,asset_classes)').in('id',ids)),fs=[...new Set(cs.map(c=>c.firm_id).filter(Boolean))];
  const [deals,out]=await Promise.all([sb.from('deals').select('firm_id,counterparty,year').in('firm_id',fs).order('year',{ascending:false,nullsFirst:false}).then(ok),sb.from('outreach').select('contact_id,channel,by_email,happened_on,source').in('contact_id',ids).order('happened_on',{ascending:false}).limit(1000).then(ok)]);
  return ids.map(i=>cs.find(c=>c.id===i)).filter(Boolean).map(c=>{const o=out.filter(x=>x.contact_id===c.id),l=o.find(x=>!['Reply','Claimed'].includes(x.channel)&&x.by_email!==b.me().email&&new Date(x.happened_on)>Date.now()-90*864e5);return {...c,firm:c.firms||{},deals:deals.filter(d=>d.firm_id===c.firm_id),replied:o.some(x=>['Reply','Call','Meeting'].includes(x.channel)),emailed:o.some(x=>x.source==='gmail'&&x.by_email===b.me().email),by:l?.by_email,on:l?.happened_on}})},
 settings:async()=>ok(await sb.from('mail_settings').select('*').eq('owner',b.me().email).maybeSingle())||{},
 async saveSettings(u){ok(await sb.from('mail_settings').upsert({owner:b.me().email,...u}))},
 gmail:()=>gm({action:'status'}),google:gm,checkMail:()=>gm({action:'sync'}),connect:()=>b.meet.connect(),draft:d=>gm({action:'draft',...d}),
 // The email's own record, plus a personal link for each document in it.
 async newEmail(e,docs){const {id}=ok(await sb.from('tracked_emails').insert(e).select('id').single());if(!docs.length)return {id,links:[]};
  const l=ok(await sb.from('doc_links').insert(docs.map(d=>({doc_id:d.id,firm_id:e.firm_id,contact_id:e.contact_id,email_id:id}))).select('token,doc_id'));return {id,links:docs.map(d=>({title:d.title,url:new URL('d?'+l.find(x=>x.doc_id===d.id).token,b.base).href}))}},
 // Emails waiting for the time somebody chose, and any that didn't go.
 sendLater:(id,body,reply,at)=>rpc('send_later',{p_email:id,p_body:body,p_reply:reply,p_at:at}),
 boxed:new Map(),goes:id=>{const x=D.boxed.get(id);return !x?'':x.state==='stopped'?'didn\u2019t go. '+(x.why||''):x.state==='sending'?'going now':'going out '+new Date(x.send_at).toLocaleString('en-GB',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})},
 outbox:async()=>{const l=ok(await sb.from('outbox').select('email_id,send_at,state,why,tracked_emails(to_email,subject,contact_id,firm_id,contacts(name),firms(name))').order('send_at').limit(200)).map(({tracked_emails:t,...x})=>({...x,person:t?.contacts?.name||t?.to_email||'',firm:t?.firms?.name||'',firm_id:t?.firm_id,contact_id:t?.contact_id,subject:t?.subject||''}));D.boxed=new Map(l.map(x=>[x.email_id,x]));return l},
 async dropEmail(id){await sb.from('doc_links').delete().eq('email_id',id);await sb.from('tracked_emails').delete().eq('id',id)},
 async docs(){const d=ok(await sb.from('crm_docs').select('id,title,kind,mime,size,url,path,allow_download,created_at,created_by,doc_links(token,contact_id,label,doc_views(last_at,seconds))').eq('archived',false).order('created_at',{ascending:false}));
  return d.map(x=>{const seen=x.doc_links.filter(l=>l.doc_views.some(v=>v.seconds>0)),t=seen.flatMap(l=>l.doc_views.map(v=>v.last_at)).sort();return {...x,links:x.doc_links.length,viewers:new Set(seen.map(l=>l.contact_id||l.token)).size,last_view:t.at(-1)}})},
 async doc(id){const d=ok(await sb.from('crm_docs').select('*,doc_links(token,firm_id,contact_id,label,revoked,created_at,contacts(name),firms(name),doc_views(last_at,seconds,pages,pct))').eq('id',id).single());
  return {...d,links:d.doc_links.map(l=>({...l,person:l.contacts?.name,firm:l.firms?.name,views:l.doc_views.filter(v=>v.seconds>0).sort((x,y)=>y.last_at.localeCompare(x.last_at))})).sort((x,y)=>(y.views[0]?.last_at||'').localeCompare(x.views[0]?.last_at||'')||y.created_at.localeCompare(x.created_at))}},
 async addDoc(d){ok(await sb.from('crm_docs').insert(d))},async setDoc(id,u){ok(await sb.from('crm_docs').update(u).eq('id',id))},
 async upload(f,title){const ext=(f.name.match(/\.\w{1,5}$/)||[''])[0].toLowerCase(),path=crypto.randomUUID()+ext,mime={'.pdf':'application/pdf','.mp4':'video/mp4','.m4v':'video/mp4','.webm':'video/webm','.mov':'video/quicktime','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg'}[ext]||f.type||'application/octet-stream';
  ok(await sb.storage.from('docs').upload(path,f,{contentType:mime}));try{await D.addDoc({title:title||'Document',kind:/^video/.test(mime)?'video':'file',path,mime,size:f.size})}catch(e){await sb.storage.from('docs').remove([path]);throw e}},
 newLink:async(id,label)=>ok(await sb.from('doc_links').insert({doc_id:id,label}).select('token').single()).token,
 async setLink(t,revoked){ok(await sb.from('doc_links').update({revoked}).eq('token',t))},
 async firm(id){const [t,r,e,f,i,n]=await Promise.all([sb.from('tasks').select(TASK).eq('firm_id',id).is('done_at',null).order('due').then(ok),sb.from('raise_firms').select(RAISE+',products(name)').eq('firm_id',id).then(ok),D.emails(id),sb.from('firms').select('name,kind').eq('id',id).single().then(ok),sb.from('introducer_firms').select('stage,stage_since').eq('firm_id',id).maybeSingle().then(ok),sb.from('introduced_investors').select('id',{count:'exact',head:true}).eq('firm_id',id)]);return {name:f.name,isIntro:f.kind==='Introducer',intro:i&&{...i,investors:n.count||0},tasks:t.map(flat),raises:r.map(x=>({...x,raise:x.products?.name})),emails:e}},
 async quick(q){const [f,p]=await Promise.all([rpc('search_firms',{p:{q},p_limit:6}),rpc('search_people',{p:{q},p_limit:6})]);return [...(f.rows||[]).map(x=>({k:'f',id:x.id,name:x.name,sub:[x.firm_type,x.country].filter(Boolean).join(', ')})),...(p.rows||[]).map(x=>({k:'p',id:x.id,name:x.name,sub:[x.title,x.firm].filter(Boolean).join(', ')}))]}
};return D};
