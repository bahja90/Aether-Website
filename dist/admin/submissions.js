// Observatory: review queue for author submissions.
(()=>{
const q=s=>document.querySelector(s);
let state=null, tab='pending', refusing=null;
const node=(tag,{dataset,...props}={},...children)=>{const n=Object.assign(document.createElement(tag),props);if(dataset)Object.assign(n.dataset,dataset);n.append(...children.filter(c=>c!==null&&c!==undefined));return n;};
const quality=s=>{const long=Math.max(s.pixelWidth,s.pixelHeight);return long>=7680?'8K':long>=5120?'5K+':long>=3840?'4K':'below 4K';};
const toast=(text,kind='ok')=>{const box=q('#toasts');if(!box)return;const t=node('div',{className:`toast ${kind}`,textContent:text});box.append(t);setTimeout(()=>t.remove(),4200);};
const showError=text=>{const e=q('#error');e.hidden=!text;e.textContent=text||'';};

async function api(path,method='GET',payload){
  const r=await fetch(path,{method,cache:'no-store',headers:payload?{'Content-Type':'application/json'}:{},body:payload?JSON.stringify(payload):undefined});
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(data.error||`Request failed (${r.status})`);
  return data;
}

function renderPublishing(){
  const on=state.publishing==='on', approved=state.submissions.filter(s=>s.status==='approved').length;
  q('#publishing-box').classList.toggle('on',on);
  q('#publishing-text').textContent=on
    ?'On. Approving a wallpaper publishes it to the app straight away and emails the author.'
    :`Off. Approved wallpapers wait here${approved?` (${approved} waiting)`:''} until you turn publishing on. Turn it on after updating the Content Rights answer in App Store Connect.`;
  const b=q('#publishing-toggle');b.disabled=false;b.textContent=on?'Turn off':'Turn on';b.className=on?'':'primary';
  const warnings=[];
  if(!state.storageConnected)warnings.push('Storage is not connected to the website yet, so uploads and publishing are unavailable.');
  if(!state.emailConfigured)warnings.push('Email is not configured yet (RESEND_API_KEY). Authors will not receive emails until it is added.');
  q('#submission-warnings').hidden=!warnings.length;q('#submission-warnings').textContent=warnings.join(' ');
  const light=(text,ok)=>node('span',{className:`light ${ok?'ok':'warn'}`,textContent:text});
  q('#lights')?.replaceChildren(light(on?'Publishing on':'Publishing off',on),light(state.emailConfigured?'Email ready':'Email not set up',state.emailConfigured),
    light(state.storageConnected?'Storage connected':'Storage not connected',state.storageConnected));
}

function card(s){
  const pending=s.status==='pending';
  const thumb=`/api/admin/submissions/${s.id}/thumbnail`, file=`/api/admin/submissions/${s.id}/file`;
  const media=s.status==='refused'?node('div',{className:'media'},node('p',{className:'note',textContent:'File deleted after refusal.'}))
    :node('div',{className:'media'},
      s.kind==='Animated'?node('video',{src:file,poster:thumb,controls:true,muted:true,loop:true,preload:'none'}):node('img',{src:thumb,alt:`Preview of ${s.title}`,loading:'lazy'}),
      node('a',{href:file,target:'_blank',rel:'noopener',textContent:`Open full ${s.kind==='Animated'?'video':'image'} ↗`}));
  const input=(label,value,name,extra={})=>node('label',{},label,node('input',{value,name,disabled:!pending,...extra}));
  const category=node('select',{name:'category',disabled:!pending});
  for(const c of state.categories)category.add(new Option(c,c,false,c===s.category));
  const fields=node('form',{className:'fields'},
    node('div',{},node('span',{className:'status-pill',textContent:s.status}),' ',node('strong',{textContent:s.title})),
    node('div',{className:'row'},input('Title',s.title,'title',{maxLength:100}),input('Author (shown in app)',s.authorName,'authorName',{maxLength:100}),node('label',{},'Category',category)),
    input('Tags (comma separated, up to 5)',s.tags.join(', '),'tags'),
    node('div',{className:'meta'},
      node('div',{},node('b',{textContent:'Email: '}),s.authorEmail,s.authorURL?' · ':'',s.authorURL?node('a',{href:s.authorURL,target:'_blank',rel:'noopener noreferrer',textContent:s.authorURL}):null),
      node('div',{},node('b',{textContent:'File: '}),`${s.kind==='Animated'?'Video':'Still'} · ${s.extension.toUpperCase()} · ${s.pixelWidth} × ${s.pixelHeight} (${quality(s)}) · ${(s.byteCount/1048576).toFixed(1)} MB`),
      node('div',{},node('b',{textContent:'AI tools used: '}),s.aiTools==='yes'?'Yes':'No',' · ',node('b',{textContent:'Rights confirmed: '}),`${s.rightsConfirmedAt} UTC`),
      node('div',{},node('b',{textContent:'Sent: '}),`${s.submittedAt} UTC`,s.decidedAt?` · Decided ${s.decidedAt} UTC`:'',s.publishedAt?` · Live ${s.publishedAt} UTC`:''),
      node('div',{},node('b',{textContent:'Emails: '}),`received ${s.receivedEmail||'—'}`,s.decisionEmail?` · decision ${s.decisionEmail}`:'')),
    s.description?node('p',{className:'desc',textContent:s.description}):null,
    s.refusalReason?node('p',{className:'desc',textContent:`Refusal reason: ${s.refusalReason}`}):null);
  if(pending){
    const save=node('button',{type:'button',textContent:'Save changes'});
    const approve=node('button',{type:'button',className:'primary',dataset:{key:'approve'}},state.publishing==='on'?'Approve and publish':'Approve',node('kbd',{textContent:'A'}));
    const refuse=node('button',{type:'button',className:'danger',dataset:{key:'refuse'}},'Refuse…',node('kbd',{textContent:'R'}));
    const edits=()=>({title:fields.elements.title.value,authorName:fields.elements.authorName.value,category:category.value,tags:fields.elements.tags.value.split(',').map(t=>t.trim()).filter(Boolean)});
    const busy=async(button,work)=>{for(const b of [save,approve,refuse])b.disabled=true;button.textContent+='…';try{await work();showError('');await load();}catch(e){showError(e.message);for(const b of [save,approve,refuse])b.disabled=false;}};
    save.onclick=()=>busy(save,async()=>{await api(`/api/admin/submissions/${s.id}`,'PATCH',edits());toast(`Saved “${fields.elements.title.value}”`);});
    approve.onclick=()=>busy(approve,async()=>{await api(`/api/admin/submissions/${s.id}`,'PATCH',edits());const r=await api(`/api/admin/submissions/${s.id}/approve`,'POST',{});
      toast(r.waiting?`Approved “${s.title}”. It goes live when publishing is on.`:`Published “${s.title}”. The artist has been emailed.`);});
    refuse.onclick=()=>{refusing=s;q('#refuse-title').textContent=s.title;q('#refuse-reason').value='';q('#refuse-error').textContent='';q('#refuse-dialog').showModal();q('#refuse-reason').focus();};
    fields.append(node('div',{className:'actions'},approve,refuse,save));
  }
  return node('article',{className:'submission',tabIndex:-1,dataset:{id:s.id}},media,fields);
}

function render(){
  renderPublishing();
  const counts=Object.fromEntries(['pending','approved','published','refused'].map(k=>[k,state.submissions.filter(s=>s.status===k).length]));
  const badge=q('#pending-badge');badge.hidden=!counts.pending;badge.textContent=counts.pending;
  q('#submission-summary').textContent=`${counts.pending} pending · ${counts.approved} waiting · ${counts.published} published · ${counts.refused} refused`;
  for(const b of document.querySelectorAll('.tabs button')){b.setAttribute('aria-selected',String(b.dataset.status===tab));b.textContent=b.textContent.replace(/ \(\d+\)$/,'')+` (${counts[b.dataset.status]})`;}
  const list=state.submissions.filter(s=>s.status===tab);
  q('#submission-list').replaceChildren(...(list.length?list.map(card):[node('p',{className:'note',textContent:tab==='pending'?'No submissions waiting for review.':'Nothing here yet.'})]));
}

async function load(){
  try{state=await api('/api/admin/submissions');render();}
  catch(e){q('#submission-summary').textContent='';showError(e.message);}
}

for(const b of document.querySelectorAll('.tabs button'))b.onclick=()=>{tab=b.dataset.status;if(state)render();};

q('#refuse-cancel').onclick=()=>q('#refuse-dialog').close();
q('#refuse-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const reason=q('#refuse-reason').value.trim();
  if(reason.length<5){q('#refuse-error').textContent='Write a reason of at least 5 characters.';return;}
  const send=q('#refuse-send');send.disabled=true;
  try{const r=await api(`/api/admin/submissions/${refusing.id}/refuse`,'POST',{reason});
    q('#refuse-dialog').close();toast(r.email==='sent'?`Refused “${refusing.title}”. The reason was emailed.`:`Refused. The email was not sent (${r.email}).`,r.email==='sent'?'ok':'bad');await load();}
  catch(err){q('#refuse-error').textContent=err.message;}
  finally{send.disabled=false;}
});

q('#publishing-toggle').onclick=async()=>{
  const turningOn=state.publishing!=='on';
  if(turningOn){
    const dialog=q('#publish-dialog');dialog.returnValue='';dialog.showModal();
    await new Promise(r=>dialog.addEventListener('close',r,{once:true}));
    if(dialog.returnValue!=='confirm')return;
  }
  const b=q('#publishing-toggle');b.disabled=true;
  try{
    let r=await api('/api/admin/settings/publishing','PUT',{value:turningOn?'on':'off'});
    while(turningOn&&r.remaining>0&&r.published>0)r=await api('/api/admin/submissions/publish','POST',{});
    showError(r.error||'');
  }catch(e){showError(e.message);}
  await load();
};

// Keyboard review: A approves and R refuses the card that has focus (or the first pending one).
document.addEventListener('keydown',e=>{
  if(e.metaKey||e.ctrlKey||e.altKey||/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)||document.querySelector('dialog[open]'))return;
  const key={a:'approve',r:'refuse'}[e.key.toLowerCase()];if(!key||tab!=='pending')return;
  const card=document.activeElement?.closest?.('.submission')||q('.submission');const button=card?.querySelector(`[data-key="${key}"]`);
  if(button&&!button.disabled){e.preventDefault();card.focus();button.click();}
});
load();setInterval(()=>{if(!document.hidden&&!q('#refuse-dialog').open)load();},60000);
})();
