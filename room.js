// The private data room an investor sees for one raise. Everything on it comes from supabase/functions/track, which checks their access each time.
const API='https://mufmcxwekkpwwhbnlqgo.supabase.co/functions/v1/track',m=document.getElementById('m'),r=location.search.slice(1).split('&')[0];
const post=b=>fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(async x=>({ok:x.ok,...await x.json()}));
const el=(t,text,c)=>{const e=document.createElement(t);if(text)e.textContent=text;if(c)e.className=c;return e},box=(title,...kids)=>{const s=el('section',0,'box');if(title)s.append(el('h2',title));s.append(...kids);return s};
const day=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'}),KIND={file:'Document',video:'Video',link:'Web page'};
const say=t=>m.replaceChildren(box('',el('p',t)));
// Links staff checking a page themselves don't count as a visit.
let staff=false;try{staff=!!localStorage.getItem('sb-mufmcxwekkpwwhbnlqgo-auth-token')}catch(_){}
function nda(d){const locked=d.docs.some(x=>!x.k);if(!locked)return [];const s=box('Some documents open once an NDA is signed');s.classList.add('nda');
  if(d.sent)s.append(el('p','Your NDA has been sent to you. Once it is signed and we have recorded it, the rest opens here on this same page.'));
  else if(d.asked)s.append(el('p','Thank you. We\u2019ll send you the NDA, and the rest opens here on this same page once it is signed.'));
  else{const p=el('p','Ask for it here and we\u2019ll send it to you. The rest then opens on this same page once it is signed.'),b=el('button','Ask for the NDA','btn'),e=el('p','','err');e.setAttribute('role','alert');b.type='button';
    b.onclick=async()=>{if(staff){e.textContent='Only the investor can use this. You\u2019re signed in as Links staff.';return}b.disabled=true;e.textContent='';try{const x=await post({r,ask:true});if(!x.ok)throw new Error(x.error);draw({...d,asked:true})}catch(x){e.textContent=x.message&&!/fetch/i.test(x.message)?x.message:'That didn\u2019t go through. Please try again.';b.disabled=false}};s.append(p,b,e)}
  return [s]}
function draw(d){document.title=d.title+' | Links Global Partners';const docs=el('ul'),steps=el('ul');
  d.docs.forEach(x=>{const l=el('li'),t=el('div');t.append(el('b',x.title),el('span',x.k?KIND[x.kind]||'Document':'Opens once the NDA is signed'));l.append(t);if(x.k){const a=el('a','Open','btn');a.href='d?'+x.k;a.target='_blank';a.rel='noopener';a.setAttribute('aria-label','Open '+x.title);l.append(a)}docs.append(l)});
  d.steps.forEach(x=>{const l=el('li',0,x.done?'done':''),t=el('div');t.append(el('b',x.title),el('span',x.done?'Done on '+day(x.done):x.due?'Expected '+day(x.due):'Date to be confirmed'));l.append(t);steps.append(l)});
  m.replaceChildren(el('h1',d.title),el('p',`For ${d.person}, ${d.firm}${staff?'. Preview: your visit isn\u2019t counted':''}`,'sub'),...(d.intro?[el('p',d.intro,'intro')]:[]),...nda(d),
    box('Documents',d.docs.length?docs:el('p','The documents will appear here soon.')),...(d.steps.length?[box('What happens next',steps)]:[]),
    box('Questions?',el('p',`Reply to the email this link came in and ${d.host?.split(/[@._]/)[0].replace(/^./,c=>c.toUpperCase())||'we'} will help. This page is yours alone, so please don\u2019t pass it on. It stays open until ${day(d.ends)}.`)))}
const load=async()=>{let d;try{d=await post({r,quiet:staff})}catch(_){return say('This page couldn\u2019t load. Please check your connection and refresh.')}d.ok?draw(d):say(d.error||'This link isn\u2019t valid.')};
load();
