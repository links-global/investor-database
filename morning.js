// The Today list by email at 7am on working days. Each person switches it on for themselves, and it only goes to their own Links address.
window.MORNING=(sb,b)=>{
const {$,toast,fail}=b;
const ok=({data,error})=>{if(error)throw error;return data};
const btn=(k,t,c='')=>`<button class="sbtn ${c}" data-morn="${k}">${t}</button>`;
let on=null,draft=false;
const state=async()=>{const [s,g]=await Promise.all([b.data.settings(),b.data.gmail()]);on=!!s.morning;draft=!!g.can_draft;draw()};
function draw(){const x=$('mornBox');if(!x)return;if(on===null){x.innerHTML='';state().catch(e=>console.error(e.message));return}
  x.innerHTML=`<section class="block"><div class="row"><div class="tx" style="cursor:default"><b>${on?'This list is emailed to you each morning':'Get this list by email each morning'}</b><div>${draft?'7am London time on working days, to your own Links address. Nothing is sent when your list is empty.':on?'<span class="late">Gmail needs connecting again before it can be sent.</span>':'Connect Gmail first. It is sent from you to you.'}</div></div><div class="act">${draft?(on?btn('now','Send one now')+btn('off','Switch off'):btn('now','Send one now')+btn('on','Switch on','pri')):'<button class="sbtn pri" data-gmgo="1">Connect Gmail</button>'+(on?btn('off','Switch off'):'')}</div></div></section>`}
const set=async v=>{await b.data.saveSettings({morning:v});on=v;draw();toast(v?'Switched on. The next one comes at 7am on a working day.':'Switched off')};
const now=async()=>{const {data,error}=await sb.functions.invoke('gmail',{body:{action:'morning'}});if(error)throw new Error('It couldn\u2019t be sent. Please try again.');toast(data.error||(data.empty?'Your list is empty, so there was nothing to send':'Sent. Check your inbox.'))};
document.addEventListener('click',async e=>{const x=e.target.closest('[data-morn]');if(!x||x.disabled)return;x.disabled=true;try{await({on:()=>set(true),off:()=>set(false),now})[x.dataset.morn]()}catch(err){fail(err)}finally{x.disabled=false}});
return {todayHtml:()=>{setTimeout(draw);return '<div id="mornBox"></div>'}}};
