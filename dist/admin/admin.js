let data=null;const $=s=>document.querySelector(s);
function el(tag,text){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
function render(){
 const all=data.wallpapers,ratings=new Map(data.ratings.map(x=>[x.wallpaper_id.toLowerCase(),x])),downloads=new Map(data.downloads.map(x=>[x.wallpaper_id.toLowerCase(),x.count]));
 const author=w=>w.author||'Aether';
 const cards=[['Published wallpapers',all.length],['Static',all.filter(w=>w.kind==='Static').length],['Animated',all.filter(w=>w.kind==='Animated').length],['Categories',new Set(all.map(w=>w.category)).size],['Authors',new Set(all.map(author)).size],['Open reports',data.reports.filter(r=>r.status==='open').length]];
 $('#overview').replaceChildren(...cards.map(([label,value])=>{const n=el('article');n.append(el('p',label),el('strong',value));return n;}));
 for(const [selector,values] of [['#category',all.map(w=>w.category)],['#author',all.map(author)]]){
  const select=$(selector),previous=select.value;while(select.options.length>1)select.remove(1);
  for(const v of [...new Set(values)].sort())select.add(new Option(v,v));select.value=previous;
 }
 const query=$('#search').value.toLowerCase();const filtered=all.filter(w=>(!$('#category').value||w.category===$('#category').value)&&(!$('#author').value||author(w)===$('#author').value)&&(!$('#kind').value||w.kind===$('#kind').value)&&`${w.title} ${(w.tags||[]).join(' ')}`.toLowerCase().includes(query));
 $('#content').replaceChildren(...filtered.map(w=>{const tr=el('tr'),r=ratings.get(w.id.toLowerCase());tr.append(...[w.title,w.category,author(w),w.kind,w.variants.map(v=>`${v.pixelWidth} × ${v.pixelHeight}`).join(', '),r?`${Number(r.average).toFixed(1)} ★ (${r.count})`:'Not rated',downloads.get(w.id.toLowerCase())||0].map(v=>el('td',v)));return tr;}));
 $('#asof').textContent=`${filtered.length} shown · Updated ${new Date(data.asOf).toLocaleTimeString()}`;
 $('#download-note').textContent='* '+data.definitions.downloads;
 const eligible=Number(data.retention?.eligible||0),retained=Number(data.retention?.retained||0);
 $('#retention').textContent=eligible?`${(retained/eligible*100).toFixed(1)}%`:'Not enough data';
 $('#retention-note').textContent=`${retained} returned / ${eligible} eligible. ${data.definitions.retention}`;
 $('#purchases').textContent=data.purchases.status==='connected'?`${data.purchases.units} units (${data.purchases.date})`:'Not connected';
 $('#sales-note').textContent=data.purchases.message+(data.purchases.proceeds?' '+Object.entries(data.purchases.proceeds).map(([currency,value])=>`${currency} ${value.toFixed(2)}`).join(', '):'');
 $('#active').textContent=data.activity.find(r=>r.day===new Date().toISOString().slice(0,10))?.users||0;
 const max=Math.max(1,...data.activity.map(x=>x.users));
 $('#activity').replaceChildren(...data.activity.map(x=>{const n=el('div');n.className='bar';const bar=el('i');bar.style.height=`${120*x.users/max}px`;n.append(el('span',x.users),bar,el('span',x.day.slice(5)));return n;}));
 if(!data.activity.length)$('#activity').textContent='No opted-in activity recorded yet.';
 $('#report-list').replaceChildren(...data.reports.map(r=>{const n=el('div');n.className='report';n.append(el('strong',all.find(w=>w.id.toLowerCase()===r.wallpaper_id)?.title||r.wallpaper_id),el('p',`${r.reason} · ${r.created_at} UTC`),el('p',r.details));const select=el('select');select.setAttribute('aria-label',`Report status: ${r.reason}`);for(const status of ['open','reviewing','resolved','dismissed'])select.add(new Option(status,status));select.value=r.status;select.onchange=async()=>{select.disabled=true;try{const result=await fetch('/api/admin/reports',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:r.id,status:select.value})});if(!result.ok)throw new Error('Report update failed');r.status=select.value;render();}catch(e){select.value=r.status;$('#error').hidden=false;$('#error').textContent=e.message;}finally{select.disabled=false;}};n.append(select);return n;}));
 if(!data.reports.length)$('#report-list').textContent='No reports received.';
}
async function refresh(){ $('#refresh').disabled=true;try{const r=await fetch('/api/admin/overview',{cache:'no-store'});if(!r.ok)throw new Error(r.status===403?'Sign in with your authorized Cloudflare Access account.':'Dashboard unavailable. Check database and Access configuration.');data=await r.json();render();$('#status').textContent='Live catalog and recorded community activity';$('#error').hidden=true;}catch(e){$('#error').hidden=false;$('#error').textContent=e.message;$('#status').textContent='Unable to refresh. Existing data, if any, may be stale.';}finally{$('#refresh').disabled=false;}}
for(const s of ['#search','#category','#author','#kind'])$(s).addEventListener('input',()=>{if(data)render();});$('#refresh').onclick=refresh;refresh();setInterval(()=>{if(!document.hidden)refresh();},60000);
