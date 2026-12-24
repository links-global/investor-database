// The frame around every page: the menu each person arranges for themselves, the Add button, and drag and drop.
// The menu links live in index.html, grouped under More. This moves the ones a person has chosen onto the green bar.
window.SHELL=(sb,b)=>{
const {$,esc,toast}=b,START=['today','pipeline','firms','outreach','meetings','investments'];
const svg=(d,c='')=>`<svg class="${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const GRIP='M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',CROSS='M7 7l10 10M17 7L7 17';
const links=new Map([...document.querySelectorAll('#navAll a[data-v]')].map(a=>[a.dataset.v,a])),homes=[...document.querySelectorAll('#navAll .ng')].map(g=>({g,name:g.dataset.g,own:[...g.querySelectorAll('a')]}));
const name=v=>links.get(v).querySelector('span').textContent,icon=v=>links.get(v).querySelector('svg').outerHTML,can=v=>links.has(v)&&!links.get(v).classList.contains('hide');
let mine=START,user=null,timer=0;
const clean=l=>Array.isArray(l)?[...new Set(l)].filter(v=>links.has(v)):START,key=()=>'menu:'+(user?.id||'');

/* ---------- the menu ---------- */
function place(){homes.forEach(h=>h.own.forEach(a=>h.g.append(a)));mine.forEach(v=>$('navMine').append(links.get(v)));homes.forEach(h=>h.g.classList.toggle('hide',!h.g.querySelector('a:not(.hide)')))}
function start(u){user=u;let l=u?.user_metadata?.menu;if(!Array.isArray(l))try{l=JSON.parse(localStorage.getItem(key()))}catch{}mine=clean(l);place()}
// Kept with the person's own sign-in, so it follows them to any computer and nobody else sees it.
function set(l){mine=clean(l);place();draw();clearTimeout(timer);timer=setTimeout(async()=>{try{localStorage.setItem(key(),JSON.stringify(mine))}catch{}const {error}=await sb.auth.updateUser({data:{menu:mine}});if(error){console.error(error.message);toast('Your menu is only saved on this computer for now')}},700)}
function draw(focus){const e=$('mnBody');if(!e||$('v-menu').classList.contains('hide'))return;
  e.innerHTML=`<section class="mnbox mint" data-dz="_end"><h2>On your menu</h2>${mine.filter(can).map(v=>`<div class="mnrow" data-mi="${v}" data-dz="${v}"><button class="ic" data-mnkey="${v}" aria-label="Move ${esc(name(v))}. Use the up and down arrow keys">${svg(GRIP,'grip')}</button>${icon(v)}<b>${esc(name(v))}</b><button class="ic" data-mnout="${v}" aria-label="Take ${esc(name(v))} off your menu">${svg(CROSS)}</button></div>`).join('')||'<p>Nothing yet. Press a page to add it.</p>'}</section>
  <section class="mnbox lil" data-dz="_off"><h2>Everything else</h2><p>Drag one across, or press it to add it. These stay under More.</p>${homes.map(h=>{const l=h.own.map(a=>a.dataset.v).filter(v=>can(v)&&!mine.includes(v));return l.length?`<h3>${h.name}</h3><div class="mnadd">${l.map(v=>`<button data-mi="${v}" data-mnadd="${v}">${icon(v)}${esc(name(v))}</button>`).join('')}</div>`:''}).join('')}</section>`;
  if(focus)e.querySelector(`[data-mnkey="${focus}"]`)?.focus()}
function drop(v,to){if(v===to)return;const from=mine.indexOf(v),l=mine.filter(x=>x!==v);if(to==='_off'){if(from>=0)set(l);return}if(to==='_end'){if(from<0)set([...l,v]);return}
  const j=mine.indexOf(to);l.splice(l.indexOf(to)+(from>=0&&from<j?1:0),0,v);set(l)}
const more=on=>{$('navAll').classList.toggle('hide',!on);$('navMore').setAttribute('aria-expanded',on)},adding=on=>{$('addPop').classList.toggle('hide',!on);$('addBtn').setAttribute('aria-expanded',on)};
document.addEventListener('click',e=>{const t=e.target,m=t.closest('#navMore'),a=t.closest('#addBtn');
  if(m)more($('navAll').classList.contains('hide'));else if(!t.closest('#navAll')||t.closest('a'))more(false);
  if(a)adding($('addPop').classList.contains('hide'));else adding(false);
  const o=t.closest('[data-mnout]'),n=t.closest('[data-mnadd]');if(o)set(mine.filter(v=>v!==o.dataset.mnout));if(n)set([...mine,n.dataset.mnadd]);if(t.closest('[data-mnreset]'))set(START)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){for(const [p,f,i] of [['navAll',more,'navMore'],['addPop',adding,'addBtn']])if(!$(p).classList.contains('hide')){f(false);$(i).focus();e.stopPropagation()}}
  const g=e.target.closest?.('[data-mnkey]'),d=e.key==='ArrowUp'?-1:e.key==='ArrowDown'?1:0;if(!g||!d)return;e.preventDefault();const v=g.dataset.mnkey,seen=mine.filter(can),to=seen[seen.indexOf(v)+d];if(!to)return;drop(v,to);draw(v)},true);

/* ---------- drag and drop ---------- */
// Pick up anything matching sel with the mouse and let go over a [data-dz]. Touch screens scroll instead, apart from the
// handles on Your menu, so everything else that can be dragged also has a menu or a button that does the same.
function drag(sel,done){document.addEventListener('pointerdown',e=>{const x=e.target.closest(sel);if(!x||e.button||e.pointerType==='touch'&&!e.target.closest('[data-mnkey]')||e.target.closest('select,input,textarea,a'))return;
  const r=x.getBoundingClientRect(),d={...x.dataset},x0=e.clientX,y0=e.clientY,view=x.closest('.view');let g=null,over=null,px=x0,py=y0,tick=0;
  const look=()=>{const t=document.elementFromPoint(px,py)?.closest('[data-dz]'),n=t&&view?.contains(t)?t:null;if(n!==over){over?.classList.remove('over');n?.classList.add('over');over=n}};
  const slide=()=>{const s=view?.querySelector('.rboard');if(s){const q=s.getBoundingClientRect();if(py<q.bottom){if(px>q.right-50)s.scrollLeft+=14;else if(px<q.left+50)s.scrollLeft-=14}}if(py>innerHeight-24)scrollBy(0,12);else if(py<24)scrollBy(0,-12);look();tick=requestAnimationFrame(slide)};
  const move=m=>{px=m.clientX;py=m.clientY;if(!g){if(Math.abs(px-x0)+Math.abs(py-y0)<6)return;g=x.cloneNode(true);g.classList.add('held');g.removeAttribute('data-dz');Object.assign(g.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px'});document.body.append(g);x.classList.add('lifted');document.body.classList.add('dragging');getSelection()?.removeAllRanges();slide()}
    m.preventDefault();g.style.transform=`translate(${px-x0}px,${py-y0}px) rotate(2deg)`;look()};
  const end=u=>{removeEventListener('pointermove',move);removeEventListener('pointerup',end);removeEventListener('pointercancel',end);removeEventListener('keydown',esc_,true);cancelAnimationFrame(tick);if(!g)return;
    g.remove();x.classList.remove('lifted');document.body.classList.remove('dragging');const to=over?.dataset.dz;over?.classList.remove('over');
    const stop=c=>{c.preventDefault();c.stopImmediatePropagation()};addEventListener('click',stop,true);setTimeout(()=>removeEventListener('click',stop,true),0);if(u.type==='pointerup'&&to!=null)done(d,to)};
  const esc_=k=>{if(k.key==='Escape'){k.stopPropagation();end(k)}};
  addEventListener('pointermove',move);addEventListener('pointerup',end);addEventListener('pointercancel',end);addEventListener('keydown',esc_,true)})}
drag('[data-mi]',(d,to)=>drop(d.mi,to));
return {start,drag,load:()=>draw()}};
