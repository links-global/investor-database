// WhatsApp on a firm's record. The app can't read anyone's WhatsApp, so messages get here three ways: written here and opened in
// WhatsApp, typed in when someone replies, or brought in from WhatsApp's own "Export chat" file.
window.WHATSAPP=(sb,b)=>{
const {$,esc,num,toast,fail,ask,who,dayOf}=b;
const ok=({data,error})=>{if(error)throw error;return data},guard=f=>async(...a)=>{try{return await f(...a)}catch(e){fail(e);return false}};
const btn=(k,v,t,c='')=>`<button type="button" class="sbtn ${c}" data-wa="${k}:${v}">${t}</button>`,plural=n=>`${num(n)} message${n===1?'':'s'}`,field=(id,l,h)=>`<div><label for="${id}">${l}</label>${h}</div>`;
const time=d=>new Date(d).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}),first=p=>esc(p.name.split(' ')[0]);
let people=[],firm=0,msgs=[],all=new Set();
const find=id=>people.find(p=>p.id===+id);

/* ---------- numbers and chats ---------- */
// To +447700900123. Without a country code we only know what to do with UK numbers.
const number=t=>{let n=String(t||'').replace(/\(0\)/g,'').replace(/[^\d+]/g,'').replace(/(?!^)\+/g,'').replace(/^00/,'+').replace(/^0(?=[1-9])/,'+44');return /^\+[1-9]\d{7,14}$/.test(n)?n:null};
const DATE='(\\d{1,4})[/.\\-](\\d{1,2})[/.\\-](\\d{2,4})',TIME='(\\d{1,2})[:.](\\d{2})(?:[:.]\\d{2})?\\s*([ap]\\.?\\s?m\\.?)?';
const iphone=new RegExp(`^\\[${DATE},? ${TIME}\\] ?(.*)$`,'i'),android=new RegExp(`^${DATE},? ${TIME} [-\u2013] (.*)$`,'i'),web=new RegExp(`^\\[${TIME}, ${DATE}\\] ?(.*)$`,'i');
function parse(text){const out=[];let cur=null;
  for(const raw of text.split(/\r?\n/)){const l=raw.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,'').replace(/[\u00a0\u202f]/g,' ');let m=l.match(iphone)||l.match(android),d,t,rest;
    if(m){d=m.slice(1,4);t=m.slice(4,7);rest=m[7]}else if((m=l.match(web))){t=m.slice(1,4);d=m.slice(4,7);rest=m[7]}
    if(!m){if(cur)cur.b+='\n'+l;continue}
    const n=rest.match(/^([^:]{1,80}): ?(.*)$/);cur=null; // a line with a date and no name is WhatsApp talking, not a person
    if(!n||/end-to-end encrypted/i.test(n[2]))continue;
    out.push(cur={d:d.map(Number),h:+t[0]%12+(/p/i.test(t[2]||'')?12:0)+(!t[2]&&+t[0]>=12?12:0),m:+t[1],usa:/[AP]M/.test(t[2]||'')&&d[2].length===2,who:n[1].trim(),b:n[2]})}
  // Day first unless the chat itself shows otherwise. American phones write the month first, as in 12/5/26, 9:15 PM.
  const at=(r,us)=>{let [x,y,z]=r.d;if(x>31){[x,y,z]=[z,y,x]}else{if(us)[x,y]=[y,x];if(z<100)z+=2000}const k=new Date(z,y-1,x,r.h,r.m);return k.getMonth()===y-1&&k.getDate()===x?k:null};
  const fits=us=>{let last=0;return out.every(r=>{const k=at(r,us);if(!k||k>Date.now()+6e5||k<last)return false;last=+k;return true})},us=fits(true)&&(!fits(false)||out[0]?.usa);
  return out.map(r=>({t:at(r,us),who:r.who,b:r.b.trim()})).filter(r=>r.t&&r.b)}
// iPhones export a zip with the chat inside.
async function read(file){if(!/\.zip$/i.test(file.name))return file.text();
  const buf=await file.arrayBuffer(),v=new DataView(buf);let e=buf.byteLength-22;while(e>=0&&v.getUint32(e,true)!==0x06054b50)e--;if(e<0)throw new Error('That file couldn\u2019t be opened');
  for(let i=v.getUint16(e+10,true),p=v.getUint32(e+16,true);i--;){const nl=v.getUint16(p+28,true),name=new TextDecoder().decode(new Uint8Array(buf,p+46,nl)),size=v.getUint32(p+20,true),at=v.getUint32(p+42,true);
    if(/\.txt$/i.test(name)){const s=at+30+v.getUint16(at+26,true)+v.getUint16(at+28,true),d=new Uint8Array(buf,s,size);return v.getUint16(p+10,true)?new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text():new TextDecoder().decode(d)}
    p+=46+nl+v.getUint16(p+30,true)+v.getUint16(p+32,true)}
  throw new Error('There is no chat in that file')}

/* ---------- on a firm's record ---------- */
const bubble=m=>`<div class="wa ${m.way==='out'?'out':'them'}"><div>${esc(m.body)}</div><small>${m.way==='out'?who(m.by_email)+' · ':''}${dayOf(m.at)}, ${time(m.at)}${m.by_email===b.me().email||b.isAdmin()?` · <button type="button" class="lk" data-wa="drop:${m.id}">Remove</button>`:''}</small></div>`;
const html=()=>{const can=people.filter(p=>!p.do_not_contact),by=people.map(p=>({p,l:msgs.filter(m=>m.contact_id===p.id)})).filter(x=>x.l.length);if(!people.length)return '';
  return `<h3>WhatsApp</h3>${by.map(({p,l})=>{const n=all.has(p.id)?l.length:4;return `<div class="wabox"><b>${esc(p.name)}</b>${l.length>n?btn('all',p.id,`Show all ${plural(l.length)}`):''}${l.slice(-n).map(bubble).join('')}</div>`}).join('')}<div class="bar1" style="margin-top:6px">${can.length?btn('send',0,'Send a WhatsApp')+btn('said',0,'Add their reply'):''}${btn('chat',0,'Save a chat')}</div>`};
const firmHtml=async id=>{try{const [c,m]=await Promise.all([sb.from('contacts').select('id,name,phone,phone_type,whatsapp,do_not_contact').eq('firm_id',id).order('name').limit(500).then(ok),sb.from('wa_messages').select('id,contact_id,way,at,body,by_email').eq('firm_id',id).order('at',{ascending:false}).order('id',{ascending:false}).limit(1000).then(ok)]);
  if(firm!==id)all=new Set();firm=id;people=c;msgs=m.reverse();const h=html();return h?`<div class="sec" id="waSec">${h}</div>`:''}catch(e){console.error(e.message);return ''}};
const save=async(p,rows,o={})=>ok(await sb.rpc('save_whatsapp',{p_contact:p.id,p:rows,...(o.number?{p_number:o.number}:{}),...(o.sending?{p_sending:true}:{})}));
const pick=l=>field('waP','Person',`<select id="waP">${[...l].sort((x,y)=>!!y.whatsapp-!!x.whatsapp).map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>`);
const allowed=()=>people.filter(p=>!p.do_not_contact);

function send(){ask('Send a WhatsApp',`${pick(allowed())}${field('waN','Their WhatsApp number','<input id="waN" type="tel" autocomplete="off" required placeholder="+44 7700 900123">')}
  <label id="waOkL" style="display:flex;gap:8px;align-items:flex-start;font-weight:400"><input type="checkbox" id="waOk" style="width:auto;margin-top:3px"><span>They gave us this number, or asked us to use WhatsApp</span></label>
  ${field('waT','Message','<textarea id="waT" required maxlength="4000" style="min-height:120px"></textarea>')}<p class="late" id="waW" style="margin:0"></p><p class="muted" style="margin:0;font-size:14px">This opens WhatsApp with the message ready. You press send there.</p>`,'Open WhatsApp',async()=>{
    const p=find($('waP').value),n=number($('waN').value),text=$('waT').value.trim();if(!text)return false;
    if(!n){toast('Type the full number, starting with + and the country code');return false}
    if(p.whatsapp!==n&&!$('waOk').checked){toast('Only use a number they have given us');return false}
    const url=`https://wa.me/${n.slice(1)}?text=${encodeURIComponent(text)}`;window.open(url,'_blank','noopener');
    ask('Did you send it?',`<p style="margin:0">If WhatsApp didn\u2019t open, <a href="${esc(url)}" target="_blank" rel="noopener">open it here</a>. Once you\u2019ve pressed send, save it to ${first(p)}\u2019s record.</p>`,'Yes, save it',guard(async()=>{await save(p,[{w:'out',t:new Date().toISOString(),b:text}],{number:n,sending:true});toast('Saved');b.reload()}));return false});
  const fill=()=>{const p=find($('waP').value);$('waN').value=p.whatsapp||(/mobile|^$/i.test(p.phone_type||'')?p.phone||'':'');$('waOkL').classList.toggle('hide',!!p.whatsapp)};fill();$('waP').onchange=fill;
  $('waN').oninput=()=>$('waOkL').classList.toggle('hide',number($('waN').value)===find($('waP').value).whatsapp);
  $('waT').oninput=()=>$('waW').textContent=b.lint($('waT').value).filter(w=>/regulated/i.test(w)).join(' ')}
const local=d=>new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,16);
function said(){ask('Add their reply',`${pick(allowed())}${field('waT','What they said','<textarea id="waT" required maxlength="5000" style="min-height:110px"></textarea>')}${field('waD','When',`<input id="waD" type="datetime-local" required value="${local(new Date())}" max="${local(new Date())}">`)}<p class="muted" style="margin:0;font-size:14px">This counts as a reply, so any follow-ups running to them stop.</p>`,'Save',guard(async()=>{
  const text=$('waT').value.trim();if(!text)return false;const n=await save(find($('waP').value),[{w:'in',t:new Date($('waD').value).toISOString(),b:text}]);toast(n?'Saved':'That message is already here');b.reload()}))}
function chat(){let rows=[],names=[];ask('Save a chat',`${pick(people)}<p class="muted" style="margin:0;font-size:14px">In WhatsApp, open the chat, then its menu, and choose Export chat, without media. Add the file here, or copy the messages and paste them.</p>${field('waF','Chat file','<input id="waF" type="file" accept=".txt,.zip,text/plain,application/zip">')}${field('waT','Or paste it','<textarea id="waT" style="min-height:90px"></textarea>')}<div id="waS" class="hide"><label for="waWho">Which name is theirs?</label><select id="waWho"></select></div><p id="waI" style="margin:0" role="status"></p><p class="muted" style="margin:0;font-size:14px">Everyone at Links can read what you save, so leave out anything personal.</p>`,'Save',guard(async()=>{
    if(!rows.length||names.length>2){toast(names.length>2?'Only chats with one person can be saved':'Add the chat first');return false}
    const p=find($('waP').value),them=$('waWho').value,l=rows.slice(-5000).map(r=>({w:r.who===them?'in':'out',t:r.t.toISOString(),b:r.b.slice(0,5000)})),n=await save(p,l);toast(n?`${plural(n)} saved`:'These messages are already here');b.reload()}));
  const show=t=>{rows=parse(t);names=[...new Set(rows.map(r=>r.who))];$('waS').classList.toggle('hide',!rows.length||names.length>2);
    const word=find($('waP').value).name.toLowerCase().split(/\s+/),score=n=>word.filter(w=>w.length>1&&n.toLowerCase().includes(w)).length,best=[...names].sort((x,y)=>score(y)-score(x));
    $('waWho').innerHTML=best.map(n=>`<option>${esc(n)}</option>`).join('')+(names.length===1?`<option value="">Someone else. All of these are from us</option>`:'');
    if(names.length===1&&!score(names[0])&&names[0].toLowerCase().includes((b.myName()||'\u0000').toLowerCase()))$('waWho').value='';
    $('waI').textContent=!t.trim()?'':!rows.length?'No messages found. Check that it came from WhatsApp\u2019s Export chat, or use Add their reply for a single message.':names.length>2?'This looks like a group. Only chats with one person can be saved.':`${plural(rows.length)}, ${dayOf(rows[0].t)} to ${dayOf(rows.at(-1).t)}${rows.length>5000?'. The newest 5,000 will be saved':''}.`};
  $('waT').oninput=()=>show($('waT').value);$('waP').onchange=()=>show($('waT').value);
  $('waF').onchange=guard(async()=>{const f=$('waF').files[0];if(!f)return;if(f.size>5e7)return toast('That file is too big. Export the chat without media.');const t=await read(f);$('waT').value=t.slice(0,2e6);show($('waT').value)})}
const drop=id=>ask('Remove this message?','<p style="margin:0">It goes from this record for everyone at Links. It stays in WhatsApp.</p>','Remove',guard(async()=>{const m=msgs.find(x=>x.id===+id);ok(await sb.rpc('drop_whatsapp',{p_contact:m.contact_id,p_id:m.id}));toast('Removed');b.reload()}));
document.addEventListener('click',e=>{const x=e.target.closest('[data-wa]');if(!x)return;const [k,v]=x.dataset.wa.split(':');({send,said,chat,drop:()=>drop(v),all:()=>{all.add(+v);if($('waSec'))$('waSec').innerHTML=html()}})[k]?.()});
return {firmHtml,parse}};
