// The page an investor sees when they open a document link. See supabase/functions/track.
const API='https://mufmcxwekkpwwhbnlqgo.supabase.co/functions/v1/track',$=i=>document.getElementById(i);
const post=(b,keepalive)=>fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b),keepalive}).then(async r=>({ok:r.ok,...await r.json()}));
const box=(text,href,label)=>{const d=document.createElement('div');d.className='box';const p=document.createElement('p');p.textContent=text;d.append(p);if(href){const a=document.createElement('a');a.className='btn';a.href=href;a.rel='noopener noreferrer';a.textContent=label;d.append(a)}$('m').replaceChildren(d)};
// Links staff checking a link themselves don't count as a view: they're signed in to the app on this same site.
let staff=false;try{staff=!!localStorage.getItem('sb-mufmcxwekkpwwhbnlqgo-auth-token')}catch(_){}
let view=null,secs=0,pct=0,pages={},onscreen=new Map(),dirty=false;
const beat=last=>{if(!view||!dirty)return;dirty=false;post({v:view,s:secs,p:pages,pct},last).catch(()=>{})};
setInterval(()=>{if(document.visibilityState!=='visible')return;secs++;dirty=true;let best=0,n=null;onscreen.forEach((r,k)=>{if(r>best){best=r;n=k}});if(n)pages[n]=(pages[n]||0)+1;if(secs===3||secs%10===0)beat()},1000);
addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')beat(true)});addEventListener('pagehide',()=>beat(true));
const script=src=>new Promise((ok,no)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=no;document.head.append(s)});
async function pdf(url){await script('vendor/pdf-3.11.174.min.js');pdfjsLib.GlobalWorkerOptions.workerSrc='vendor/pdf.worker-3.11.174.min.js';
  const doc=await pdfjsLib.getDocument({url,isEvalSupported:false}).promise,seen=new Set(),m=$('m');m.replaceChildren();const first=(await doc.getPage(1)).getViewport({scale:1});
  const draw=async(el,n)=>{if(el.dataset.done)return;el.dataset.done=1;const p=await doc.getPage(n),v0=p.getViewport({scale:1});el.style.aspectRatio=v0.width+'/'+v0.height;const v=p.getViewport({scale:Math.min(3,el.clientWidth*Math.min(2,devicePixelRatio||1)/v0.width)}),c=document.createElement('canvas');c.width=v.width;c.height=v.height;el.replaceChildren(c);await p.render({canvasContext:c.getContext('2d'),viewport:v}).promise};
  const near=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting)draw(e.target,+e.target.dataset.n)}),{rootMargin:'800px'});
  const on=new IntersectionObserver(es=>es.forEach(e=>{const n=+e.target.dataset.n;if(e.isIntersecting){onscreen.set(n,e.intersectionRect.height);seen.add(n);pct=Math.round(100*seen.size/doc.numPages);dirty=true}else onscreen.delete(n)}),{threshold:[0,.1,.25,.5,.75,1]});
  for(let n=1;n<=doc.numPages;n++){const d=document.createElement('div');d.className='page';d.dataset.n=n;d.setAttribute('aria-label','Page '+n);d.style.aspectRatio=first.width+'/'+first.height;m.append(d);near.observe(d);on.observe(d)}}
function embed(u){try{const x=new URL(u),h=x.hostname.replace(/^www\./,'');let id;
  if(h==='youtu.be')id=x.pathname.slice(1);if(h==='youtube.com')id=x.searchParams.get('v')||(x.pathname.match(/^\/(?:shorts|embed)\/([\w-]+)/)||[])[1];if(id&&/^[\w-]+$/.test(id))return 'https://www.youtube-nocookie.com/embed/'+id;
  if(h==='vimeo.com'){const v=x.pathname.match(/^\/(\d+)(?:\/(\w+))?/);if(v)return 'https://player.vimeo.com/video/'+v[1]+(v[2]?'?h='+v[2]:'')}
  if(h==='loom.com'){const v=x.pathname.match(/^\/share\/(\w+)/);if(v)return 'https://www.loom.com/embed/'+v[1]}
  if(h==='drive.google.com'){const v=x.pathname.match(/^\/file\/d\/([\w-]+)/);if(v)return 'https://drive.google.com/file/d/'+v[1]+'/preview'}}catch(_){}return null}
(async()=>{const k=new URLSearchParams(location.search).get('k')||'';let d;
  try{d=await post({k,quiet:staff})}catch(_){return box('This page couldn\u2019t load. Please check your connection and refresh.')}
  if(!d.ok)return box(d.error||'This link isn\u2019t valid.');
  view=d.view;$('t').textContent=document.title=d.title;if(staff)$('s').textContent='Preview: views by Links staff aren\u2019t counted';
  if(d.download){$('dl').href=d.download;$('dl').classList.remove('hide')}
  if(!d.hosted){const e=embed(d.url);if(e){const f=document.createElement('iframe');f.src=e;f.allow='fullscreen; picture-in-picture';f.allowFullscreen=true;f.title=d.title;return $('m').replaceChildren(f)}
    box('Opening '+d.title+'…',d.url,'Continue');if(view)await post({v:view,s:1,p:{},pct:100}).catch(()=>{});if(/^https:/.test(d.url))location.replace(d.url);return}
  if(/^video\//.test(d.mime||'')){const v=document.createElement('video');v.controls=true;v.playsInline=true;v.src=d.url;v.ontimeupdate=()=>{if(v.duration){pct=Math.max(pct,Math.round(100*v.currentTime/v.duration));dirty=true}};return $('m').replaceChildren(v)}
  if(/^image\//.test(d.mime||'')){const i=new Image();i.src=d.url;i.alt=d.title;i.style.width='100%';pct=100;return $('m').replaceChildren(i)}
  if(d.mime==='application/pdf')try{return await pdf(d.url)}catch(e){console.error(e)}
  box(d.title,d.download,'Download')})();
