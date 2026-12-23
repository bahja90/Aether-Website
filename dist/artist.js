// Artist accounts: sign up or log in with an emailed code, then the artist's own page
// (My Work, Submit Art, Profile, Account). The submit form itself lives in submit.js.
const $=id=>document.getElementById(id);
const views=['loading','welcome','onboarding','portal'];
const show=view=>{for(const id of views)$(id).hidden=id!==view;window.scrollTo(0,0);};
const api=async(path,options={})=>{
  const isJSON=typeof options.body==='string';
  const r=await fetch('/api/artist/'+path,{credentials:'same-origin',...options,headers:isJSON?{'Content-Type':'application/json'}:options.headers});
  let data={};try{data=await r.json();}catch{}
  return {ok:r.ok,status:r.status,data};
};
const post=(path,payload,method='POST')=>api(path,{method,body:JSON.stringify(payload||{})});
const number=n=>new Intl.NumberFormat('en').format(n||0);
const date=s=>{if(!s)return '';const d=new Date(s.includes('T')?s:s.replace(' ','T')+'Z');return Number.isNaN(d.getTime())?'':d.toLocaleDateString('en',{day:'numeric',month:'long',year:'numeric'});};
const el=(tag,attrs={},...children)=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(attrs))k==='class'?e.className=v:e.setAttribute(k,v);for(const c of children)if(c!=null)e.append(c);return e;};
const status=(id,text,error=false)=>{const s=$(id);s.textContent=text;s.className=error?'status error':'status';};
const validEmail=v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
let me=null, filter='all';

/* ---------- Sign up / log in ---------- */
let mode='signup', pendingEmail='';
function setMode(next){
  mode=next;
  for(const b of document.querySelectorAll('.auth-tabs button'))b.setAttribute('aria-selected',String(b.dataset.mode===mode));
  $('auth-title').textContent=mode==='signup'?'Create your artist account':'Log in to your account';
  $('auth-help').textContent=mode==='signup'?'Enter your email address and we’ll send you a 6-digit code. That’s all it takes.':'Enter the email address you use with Aether Art and we’ll send you a 6-digit code.';
  $('code-form').hidden=true;$('email-form').hidden=false;status('email-status','');
}
for(const b of document.querySelectorAll('.auth-tabs button'))b.addEventListener('click',()=>{setMode(b.dataset.mode);history.replaceState(null,'','#'+mode);});

async function sendCode(email){
  const r=await post('sign-in',{email});
  if(!r.ok)throw new Error(r.data.error||'Something went wrong. Please try again.');
  return r.data.busy?'We’re sending a lot of codes today. If yours doesn’t arrive within a few minutes, try again tomorrow or write to contact@aetherart.app.':'';
}
$('email-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const email=$('auth-email').value.trim().toLowerCase(), send=$('auth-send');
  if(!validEmail(email))return status('email-status','Enter a valid email address.',true);
  send.disabled=true;send.textContent='Sending…';
  try{
    const note=await sendCode(email);pendingEmail=email;
    $('code-email').textContent=email;$('email-form').hidden=true;$('code-form').hidden=false;
    $('auth-code').value='';status('code-status',note);$('auth-code').focus();
  }catch(err){status('email-status',err.message,true);}
  finally{send.disabled=false;send.textContent='Email Me a Code';}
});
$('code-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const code=$('auth-code').value.replace(/\s/g,''), send=$('code-send');
  if(!/^\d{6}$/.test(code))return status('code-status','Enter the 6 digits from the email.',true);
  send.disabled=true;send.textContent='Checking…';
  const r=await post('verify',{email:pendingEmail,code});
  send.disabled=false;send.textContent='Continue';
  if(!r.ok)return status('code-status',r.data.error||'That code did not work.',true);
  await load(location.hash==='#submit'?'submit':'work');
});
$('code-back').addEventListener('click',()=>{$('code-form').hidden=true;$('email-form').hidden=false;$('auth-email').focus();});
$('code-again').addEventListener('click',async()=>{
  try{status('code-status',await sendCode(pendingEmail)||'A new code is on its way. Use the newest one.');}
  catch(err){status('code-status',err.message,true);}
});

/* ---------- Profile pictures: cropped to a 512 px square JPEG in the browser ---------- */
async function squareJPEG(file){
  if(!file)return null;
  if(file.size>40*1024*1024)throw new Error('That picture is too large. Use one under 40 MB.');
  const url=URL.createObjectURL(file);
  try{
    const img=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(new Error('This browser cannot open that picture. Try a JPEG or PNG.'));i.src=url;});
    const side=Math.min(img.naturalWidth,img.naturalHeight), size=Math.min(512,side);
    const c=document.createElement('canvas');c.width=c.height=size;
    c.getContext('2d').drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,size,size);
    return await new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(new Error('Could not prepare the picture.')),'image/jpeg',0.86));
  }finally{URL.revokeObjectURL(url);}
}
async function uploadAvatar(file){
  const blob=await squareJPEG(file);
  const r=await api('avatar',{method:'PUT',body:blob,headers:{'Content-Type':'image/jpeg'}});
  if(!r.ok)throw new Error(r.data.error||'Could not save the picture.');
  return r.data.avatar;
}
function paintAvatar(node,src,name){
  node.replaceChildren();node.style.backgroundImage=src?`url("${src}")`:'';
  if(!src)node.append((name||'?').trim().charAt(0).toUpperCase()||'?');
}

/* ---------- First visit: name and optional picture ---------- */
$('onboard-avatar-file').addEventListener('change',async e=>{
  try{const src=await uploadAvatar(e.target.files[0]);paintAvatar($('onboard-avatar'),src,$('onboard-name').value);status('onboard-status','');}
  catch(err){status('onboard-status',err.message,true);}
});
$('onboard-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const name=$('onboard-name').value.trim(), save=$('onboard-save');
  if(name.length<2)return status('onboard-status','Enter the name you want to be credited with (at least 2 characters).',true);
  save.disabled=true;
  const r=await post('profile',{name,bio:$('onboard-bio').value,website:me?.profile?.website||'',links:me?.profile?.links||[],publicProfile:true,notifyStats:true},'PUT');
  save.disabled=false;
  if(!r.ok)return status('onboard-status',r.data.error||'Could not save. Try again.',true);
  await load(location.hash==='#submit'?'submit':'work');
});

/* ---------- The portal ---------- */
const tabs=['work','submit','studio','profile','account'];
function openTab(name,push=true){
  if(!tabs.includes(name))name='work';
  for(const b of document.querySelectorAll('.portal-tabs button'))b.setAttribute('aria-selected',String(b.dataset.tab===name));
  for(const t of tabs)$('tab-'+t).hidden=t!==name;
  if(push)history.replaceState(null,'','#'+name);
}
for(const b of document.querySelectorAll('.portal-tabs button'))b.addEventListener('click',()=>openTab(b.dataset.tab));
document.addEventListener('click',e=>{const go=e.target.closest('[data-go]');if(go)openTab(go.dataset.go);});

function chart(weekly){
  const ns='http://www.w3.org/2000/svg',max=Math.max(1,...weekly),w=12,gap=4;
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox',`0 0 ${weekly.length*(w+gap)} 44`);svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');
  weekly.forEach((v,i)=>{const h=Math.max(2,Math.round(v/max*40));const r=document.createElementNS(ns,'rect');
    r.setAttribute('x',i*(w+gap));r.setAttribute('y',44-h);r.setAttribute('width',w);r.setAttribute('height',h);r.setAttribute('rx',2);
    r.setAttribute('fill',v?'#8E5BFF':'#ffffff1f');svg.append(r);});
  const total=weekly.reduce((a,b)=>a+b,0);
  return el('figure',{class:'chart'},svg,el('figcaption',{},`Downloads per week, last 12 weeks (${number(total)} in total)`));
}

// A two-click button: the first click asks, the second does it.
function confirmButton(label,confirmLabel,action){
  const b=el('button',{class:'button small ghost',type:'button'},label);let armed=false;
  b.addEventListener('click',async()=>{
    if(!armed){armed=true;b.textContent=confirmLabel;setTimeout(()=>{if(armed){armed=false;b.textContent=label;}},5000);return;}
    armed=false;b.disabled=true;b.textContent='One moment…';
    const message=await action();
    if(message){b.disabled=false;b.textContent=message;}
  });
  return b;
}

function item(i){
  const hex=v=>/^[0-9A-Fa-f]{6}$/.test(v||'')?v:'';
  const p=i.palette||{};
  const picture=el('div',{class:'picture',role:'img','aria-label':i.title});
  const colours=`linear-gradient(135deg,#${hex(p.primary)||'2A2550'},#${hex(p.secondary)||'17143A'} 60%,#${hex(p.accent)||'8E5BFF'})`;
  const src=i.wallpaperID?`/api/catalog-thumbnail/${i.wallpaperID}`:i.preview?`/api/artist/submissions/${i.id}/thumbnail`:'';
  picture.style.backgroundImage=src?`url("${src}"),${colours}`:colours;
  const when=i.status==='published'&&i.publishedAt?`Published ${date(i.publishedAt)}`
    :i.status==='removed'?`Was live from ${date(i.publishedAt)}`
    :i.decidedAt&&['refused','withdrawn'].includes(i.status)?`Sent ${date(i.submittedAt)} · closed ${date(i.decidedAt)}`:`Sent ${date(i.submittedAt)}`;
  const body=el('div',{},el('h3',{},i.title,el('span',{class:`pill ${i.status}`},i.statusLabel)),
    el('p',{class:'meta'},`${i.kind==='Animated'?'Animated':'Still'} · ${when}`));
  if(i.status==='pending')body.append(el('p',{class:'meta'},'We review every wallpaper by hand and email you when the review is done.'));
  if(i.status==='approved')body.append(el('p',{class:'meta'},'Accepted. It goes live in Aether within a few hours.'));
  if(i.reason)body.append(el('p',{class:'reason'},el('strong',{},i.status==='removed'?'Why it was taken down: ':'Why it wasn’t accepted: '),i.reason));
  if(i.status==='refused')body.append(el('p',{class:'meta'},'You’re welcome to fix it and send it again from Submit Art.'));
  if(i.wallpaperID){
    const r=i.rating;
    body.append(el('p',{class:'stats'},
      el('span',{},el('strong',{},number(i.downloads)),' downloads'),
      el('span',{},el('strong',{},number(i.downloads30)),' in the last 30 days'),
      el('span',{},el('strong',{},number(i.keeps)),' kept'),
      el('span',{},r.count?el('strong',{},`★ ${r.average.toFixed(1)}`):el('strong',{},'No ratings'),r.count?` from ${number(r.count)} ${r.count===1?'rating':'ratings'}`:' yet')));
    body.append(chart(i.weekly||[]));
  }
  const actions=el('div',{class:'item-actions'});
  if(i.canWithdraw)actions.append(confirmButton('Withdraw…','Withdraw: Click Again to Confirm',async()=>{
    const r=await post(`submissions/${i.id}/withdraw`);if(r.ok){await refresh();return '';}return r.data.error||'Could not withdraw. Try again.';}));
  if(i.canRemove)actions.append(confirmButton('Ask to Remove…','Ask to Remove: Click Again',async()=>{
    const r=await post(`submissions/${i.id}/request-removal`);
    return r.ok?'Asked. We’ll remove it within 14 days.':r.data.error||'Could not send. Try again.';}));
  if(actions.childNodes.length)body.append(actions);
  return el('li',{class:'item'},picture,body);
}

const groups={all:['All',()=>true],review:['In review',i=>['pending','approved'].includes(i.status)],published:['Published',i=>i.status==='published'],
  closed:['Not accepted or removed',i=>['refused','withdrawn','removed'].includes(i.status)]};
function renderWork(){
  const items=me.items, t=me.totals;
  $('totals').replaceChildren(...[['Published',`${number(t.published)} of ${number(t.submitted)}`],['Downloads',number(t.downloads)],['Kept',number(t.keeps)],['Average rating',t.ratings?`★ ${t.average.toFixed(1)}`:'—']]
    .map(([label,value])=>el('div',{},el('dt',{},label),el('dd',{},value))));
  $('filters').replaceChildren(...Object.entries(groups).map(([key,[label,test]])=>{
    const n=items.filter(test).length, b=el('button',{type:'button','aria-pressed':String(filter===key)},`${label} `,el('span',{},String(n)));
    b.addEventListener('click',()=>{filter=key;renderWork();});return b;}));
  $('filters').hidden=items.length===0;
  const shown=items.filter(groups[filter][1]);
  $('items').replaceChildren(...shown.map(item));
  $('empty').hidden=items.length>0;
}

function renderProfile(){
  const p=me.profile;
  paintAvatar($('head-avatar'),p.avatar,p.name);paintAvatar($('profile-avatar'),p.avatar,p.name);
  $('head-name').textContent=p.name;
  $('head-email').textContent=`${p.verified?'Verified artist · ':''}Member since ${date(p.memberSince)}`;
  for(const n of document.querySelectorAll('.credit-name'))n.textContent=p.name;
  $('p-name').value=p.name;$('p-bio').value=p.bio||'';$('p-website').value=p.website||'';$('p-links').value=(p.links||[]).join('\n');
  $('p-public').checked=p.publicProfile;
  $('acct-email').textContent=me.email;$('notify-stats').checked=p.notifyStats;
  $('avatar-remove').hidden=!p.avatar;
}

async function refresh(){
  const r=await api('me');
  if(!r.ok)return false;
  me=r.data;renderWork();if(me.profile)renderProfile();return true;
}

async function load(tab){
  const r=await api('me');
  if(!r.ok){show('welcome');return;}
  me=r.data;
  if(me.needsProfile||!me.profile){
    $('onboard-name').value=me.name||'';paintAvatar($('onboard-avatar'),me.profile?.avatar,me.name);
    show('onboarding');$('onboard-name').focus();return;
  }
  renderWork();renderProfile();show('portal');openTab(tab||location.hash.slice(1));
}

/* Profile tab */
const profilePayload=()=>({name:$('p-name').value,bio:$('p-bio').value,website:$('p-website').value,
  links:$('p-links').value.split(/\s+/).filter(Boolean),publicProfile:$('p-public').checked,notifyStats:$('notify-stats').checked});
$('profile-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const save=$('profile-save');save.disabled=true;save.textContent='Saving…';
  const r=await post('profile',profilePayload(),'PUT');
  save.disabled=false;save.textContent='Save Profile';
  if(!r.ok)return status('profile-status',r.data.error||'Could not save. Try again.',true);
  me.profile=r.data.profile;renderProfile();status('profile-status','Saved.');
});
$('profile-avatar-file').addEventListener('change',async e=>{
  status('profile-status','Saving your picture…');
  try{me.profile.avatar=await uploadAvatar(e.target.files[0]);renderProfile();status('profile-status','Picture saved.');}
  catch(err){status('profile-status',err.message,true);}
  e.target.value='';
});
$('avatar-remove').addEventListener('click',async()=>{
  const r=await api('avatar',{method:'DELETE'});
  if(r.ok){me.profile.avatar='';renderProfile();status('profile-status','Picture removed.');}
  else status('profile-status',r.data.error||'Could not remove the picture.',true);
});

/* Account tab */
let newEmail='';
$('email-change').addEventListener('submit',async e=>{
  e.preventDefault();
  newEmail=$('new-email').value.trim().toLowerCase();
  if(!validEmail(newEmail))return status('email-change-status','Enter a valid email address.',true);
  const r=await post('email',{email:newEmail});
  if(!r.ok)return status('email-change-status',r.data.error||'Could not send a code.',true);
  $('new-email-shown').textContent=newEmail;$('email-change').hidden=true;$('email-confirm').hidden=false;$('new-code').focus();
  status('email-change-status',`We sent a code to ${newEmail}, unless that address already has an account. Your email changes once you enter it.`);
});
$('email-confirm').addEventListener('submit',async e=>{
  e.preventDefault();
  const r=await post('email/verify',{email:newEmail,code:$('new-code').value});
  if(!r.ok)return status('email-change-status',r.data.error||'That code did not work.',true);
  me.email=r.data.email;$('email-confirm').hidden=true;$('email-change').hidden=false;$('new-email').value='';$('new-code').value='';
  renderProfile();status('email-change-status',`Done. You now log in with ${me.email}.`);
});
$('notify-stats').addEventListener('change',async()=>{
  const p=me.profile;
  const r=await post('profile',{name:p.name,bio:p.bio,website:p.website,links:p.links,publicProfile:p.publicProfile,notifyStats:$('notify-stats').checked},'PUT');
  if(r.ok){me.profile=r.data.profile;status('notify-status','Saved.');}else status('notify-status',r.data.error||'Could not save.',true);
});
{
  const b=$('close-account');let armed=false;
  b.addEventListener('click',async()=>{
    if(!armed){armed=true;b.textContent='Close My Account: Click Again to Confirm';setTimeout(()=>{if(armed){armed=false;b.textContent='Close My Account…';}},6000);return;}
    armed=false;b.disabled=true;b.textContent='Closing…';
    const r=await api('account',{method:'DELETE',body:JSON.stringify({takeDown:$('close-takedown').checked})});
    if(!r.ok){b.disabled=false;b.textContent='Close My Account…';return status('close-status',r.data.error||'Could not close the account.',true);}
    me=null;setMode('signup');show('welcome');status('email-status','Your account is closed. Thank you for sharing your art with Aether.');
  });
}
$('signout').addEventListener('click',async()=>{
  await post('sign-out');me=null;setMode('login');show('welcome');status('email-status','You are logged out.');
});
$('signout-all').addEventListener('click',async()=>{
  const r=await post('sign-out-everywhere');
  if(!r.ok)return status('signout-all-status',r.data.error||'Could not log out. Try again.',true);
  me=null;setMode('login');show('welcome');status('email-status','You are logged out on every device.');
});
document.addEventListener('aether:submitted',()=>refresh());

/* Start: a link from the email (#t=…), or the page as it is. */
(async()=>{
  const hash=location.hash.slice(1), token=new URLSearchParams(hash).get('t');
  if(hash==='login')setMode('login');
  if(token){
    history.replaceState(null,'',location.pathname);
    const r=await post('session',{token});
    if(!r.ok){setMode('login');show('welcome');return status('email-status',r.data.error||'This link did not work. Ask for a new code.',true);}
  }
  await load(['login','signup'].includes(hash)||token?'work':hash);
})();
