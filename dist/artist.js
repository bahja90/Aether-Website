// Your art: sign in with an emailed link, then see each submission and its numbers.
const $=id=>document.getElementById(id);
const show=view=>{for(const id of ['signin','loading','board'])$(id).hidden=id!==view;};
const api=async(path,options={})=>{
  const r=await fetch('/api/artist/'+path,{credentials:'same-origin',...options,
    headers:options.body?{'Content-Type':'application/json'}:undefined});
  let data={};try{data=await r.json();}catch{}
  return {ok:r.ok,status:r.status,data};
};
const number=n=>new Intl.NumberFormat('en').format(n||0);
const date=s=>{const d=new Date(s.includes('T')?s:s.replace(' ','T')+'Z');return Number.isNaN(d.getTime())?'':d.toLocaleDateString('en',{day:'numeric',month:'long',year:'numeric'});};
const el=(tag,attrs={},...children)=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(attrs))k==='class'?e.className=v:e.setAttribute(k,v);for(const c of children)if(c!=null)e.append(c);return e;};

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

function item(i){
  const hex=v=>/^[0-9A-Fa-f]{6}$/.test(v||'')?v:'';
  const p=i.palette||{};
  const picture=el('div',{class:'picture',role:'img','aria-label':i.title});
  // The wallpaper's colours show until (or if) its picture loads.
  const colours=`linear-gradient(135deg,#${hex(p.primary)||'2A2550'},#${hex(p.secondary)||'17143A'} 60%,#${hex(p.accent)||'8E5BFF'})`;
  const src=i.wallpaperID?`/api/catalog-thumbnail/${i.wallpaperID}`:i.preview?`/api/artist/submissions/${i.id}/thumbnail`:'';
  picture.style.backgroundImage=src?`url("${src}"),${colours}`:colours;
  const when=i.status==='published'&&i.publishedAt?`Published ${date(i.publishedAt)}`:`Sent ${date(i.submittedAt)}`;
  const body=el('div',{},el('h3',{},i.title,el('span',{class:`pill ${i.status}`},i.statusLabel)),
    el('p',{class:'meta'},`${i.kind==='Animated'?'Animated':'Still'} · ${when}`));
  if(i.status==='pending')body.append(el('p',{class:'meta'},'We review every wallpaper by hand and email you when the review is done.'));
  if(i.status==='approved')body.append(el('p',{class:'meta'},'Approved. It goes live with the next library update.'));
  if(i.reason)body.append(el('p',{class:'reason'},i.reason));
  if(i.wallpaperID){
    const r=i.rating;
    body.append(el('p',{class:'stats'},
      el('span',{},el('strong',{},number(i.downloads)),' downloads'),
      el('span',{},el('strong',{},number(i.downloads30)),' in the last 30 days'),
      el('span',{},el('strong',{},number(i.keeps)),' kept'),
      el('span',{},r.count?el('strong',{},`★ ${r.average.toFixed(1)}`):el('strong',{},'No ratings'),r.count?` from ${number(r.count)} ${r.count===1?'rating':'ratings'}`:' yet')));
    body.append(chart(i.weekly||[]));
  }
  if(i.canWithdraw){
    const b=el('button',{class:'button small ghost withdraw',type:'button'},'Withdraw…');
    let armed=false;
    b.addEventListener('click',async()=>{
      if(!armed){armed=true;b.textContent='Withdraw: Click Again to Confirm';setTimeout(()=>{armed=false;b.textContent='Withdraw…';},5000);return;}
      b.disabled=true;b.textContent='Withdrawing…';
      const r=await api(`submissions/${i.id}/withdraw`,{method:'POST',body:'{}'});
      if(r.ok)await load();else{b.disabled=false;b.textContent=r.data.error||'Could not withdraw. Try again.';}
    });
    body.append(b);
  }
  return el('li',{class:'item'},picture,body);
}

function render(d){
  $('board-title').textContent=d.name?`${d.name}’s art`:'Your art';
  $('board-email').textContent=`Signed in as ${d.email}`;
  const t=d.totals,totals=$('totals');totals.replaceChildren();
  for(const [label,value] of [['Published',`${number(t.published)} of ${number(t.submitted)}`],['Downloads',number(t.downloads)],['Kept',number(t.keeps)],['Average rating',t.ratings?`★ ${t.average.toFixed(1)}`:'—']])
    totals.append(el('div',{},el('dt',{},label),el('dd',{},value)));
  $('items').replaceChildren(...d.items.map(item));
  $('empty').hidden=d.items.length>0;
  show('board');
}

async function load(){
  const r=await api('me');
  if(r.ok)render(r.data);else show('signin');
}

$('signin-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const email=$('signin-email').value.trim(),status=$('signin-status'),send=$('signin-send');
  status.className='status';
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){status.className='status error';status.textContent='Enter the email address you submitted your art with.';return;}
  send.disabled=true;send.textContent='Sending…';
  const r=await api('sign-in',{method:'POST',body:JSON.stringify({email})});
  send.disabled=false;send.textContent='Send Sign-In Link';
  if(r.ok){status.textContent=`If ${email} has sent us art, a sign-in link is on its way. It works once, within 15 minutes. Check your spam folder if it doesn't arrive.`;}
  else{status.className='status error';status.textContent=r.data.error||'Something went wrong. Please try again.';}
});
$('signout').addEventListener('click',async()=>{await api('sign-out',{method:'POST',body:'{}'});$('signin-status').textContent='You are signed out.';show('signin');});

(async()=>{
  const token=new URLSearchParams(location.hash.slice(1)).get('t');
  if(token){
    history.replaceState(null,'',location.pathname);
    const r=await api('session',{method:'POST',body:JSON.stringify({token})});
    if(!r.ok){show('signin');const s=$('signin-status');s.className='status error';s.textContent=r.data.error||'This sign-in link did not work. Ask for a new one.';return;}
  }
  await load();
})();
