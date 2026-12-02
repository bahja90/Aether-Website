import {requireAdmin} from './access.js';
import {sales} from './sales.js';
// Cached custom domain first; the r2.dev development URL stays as a fallback.
export const catalogURLs=['https://cdn.aetherart.app/catalog.json','https://pub-d4eb33962237430cb93ba7ef5996bdda.r2.dev/catalog.json'];
const reasons=['Broken playback','Wrong category or tags','Inappropriate content','Copyright or ownership','Other'];
export const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),v=>v.toString(16).padStart(2,'0')).join('');
export async function catalog() {
  let r=null;
  for(const url of catalogURLs){
    try{r=await fetch(url,{signal:AbortSignal.timeout(10000),cf:{cacheTtl:60}});if(r.ok)break;}catch{r=null;}
  }
  if(!r||!r.ok)throw new Error('Catalog unavailable');
  const reader=r.body.getReader();let size=0;const chunks=[];
  try {for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>5*1024*1024)throw new Error('Catalog too large');chunks.push(value);}}
  finally {await reader.cancel();}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(data.version!==3||!Array.isArray(data.wallpapers)||data.wallpapers.length>10000)throw new Error('Unsupported catalog');
  const ids=new Set();
  for(const w of data.wallpapers){if(typeof w.id!=='string'||ids.has(w.id)||!['Static','Animated'].includes(w.kind)||typeof w.title!=='string')throw new Error('Invalid catalog');ids.add(w.id);}
  return data.wallpapers;
}
async function limited(request,env,scope,limit=60) {
  if(!env.RATE_LIMIT_SALT)throw new Error('Rate limiting is not configured');
  const bucket=Math.floor(Date.now()/60000), ip=request.headers.get('CF-Connecting-IP')||'unknown';
  const key=await hash(`${env.RATE_LIMIT_SALT}:${ip}:${bucket}:${scope}`);
  const result=await env.DB.prepare('INSERT INTO rate_limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count').bind(key,(bucket+2)*60).first();
  if(result.count>limit)return false;
  await env.DB.prepare('DELETE FROM rate_limits WHERE expires < ?').bind(Math.floor(Date.now()/1000)).run();
  return true;
}
async function body(request){
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new Error('JSON required');
  const reader=request.body?.getReader();if(!reader)throw new Error('Body required');
  let text='',length=0;const decoder=new TextDecoder();
  try{for(;;){const {value,done}=await reader.read();if(done)break;length+=value.length;if(length>8192)throw new Error('Body too large');text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
  finally {await reader.cancel();}return JSON.parse(text);
}
async function client(request,env){
  const key=request.headers.get('X-Aether-Client')||'';
  if(!/^[a-f0-9-]{36,80}$/i.test(key))throw new Error('Client identifier required');
  const id=await hash(key);
  await env.DB.prepare('INSERT OR IGNORE INTO clients(id) VALUES(?)').bind(id).run();return id;
}
export async function handle(request,env){
  const url=new URL(request.url),route=url.pathname.replace(/^\/api\/?/,'');
  if(request.method==='OPTIONS')return new Response(null,{status:204});
  try{
    if(route.startsWith('admin/')){
      try{await requireAdmin(request,env);}catch{return json({error:'Admin sign-in required'},403);}
      if(!env.DB)return json({error:'Database is not configured'},503);
      if(request.method==='GET'&&route==='admin/overview'){
        const wallpapers=await catalog();
        const [ratings,downloads,reports,activity,retention,purchases]=await Promise.all([
          env.DB.prepare('SELECT wallpaper_id, AVG(stars) average, COUNT(*) count FROM ratings GROUP BY wallpaper_id').all(),
          env.DB.prepare("SELECT wallpaper_id,COUNT(*) count FROM events WHERE type='download' GROUP BY wallpaper_id").all(),
          env.DB.prepare('SELECT id,wallpaper_id,reason,details,status,created_at FROM reports ORDER BY created_at DESC LIMIT 500').all(),
          env.DB.prepare("SELECT day,COUNT(DISTINCT client_id) users FROM events WHERE type='active' AND day>=date('now','-30 day') GROUP BY day ORDER BY day").all(),
          env.DB.prepare("SELECT COUNT(*) eligible, SUM(CASE WHEN EXISTS(SELECT 1 FROM events e WHERE e.client_id=c.client_id AND e.type='active' AND e.day=date(c.first_day,'+7 day')) THEN 1 ELSE 0 END) retained FROM (SELECT client_id,MIN(day) first_day FROM events WHERE type='active' GROUP BY client_id HAVING first_day<=date('now','-7 day')) c").first(),
          sales(env).catch(()=>({status:"unavailable",message:"Apple sales data is temporarily unavailable."}))
        ]);
        return json({asOf:new Date().toISOString(),wallpapers,ratings:ratings.results,downloads:downloads.results,reports:reports.results,activity:activity.results,retention,
          purchases,
          definitions:{downloads:'Consenting installations downloading a wallpaper per UTC day; repeat downloads that day are deduplicated. Not total R2 requests.',retention:'Day-7 return among consenting installations, counted from first observed active day. Not all users.'}});
      }
      if(request.method==='PATCH'&&route==='admin/reports'){
        if(request.headers.get('origin')!==url.origin)return json({error:'Invalid origin'},403);
        const b=await body(request);if(!['open','reviewing','resolved','dismissed'].includes(b.status)||typeof b.id!=='string')return json({error:'Invalid report'},400);
        const r=await env.DB.prepare('UPDATE reports SET status=? WHERE id=?').bind(b.status,b.id).run();return json({updated:r.meta.changes});
      }
      return json({error:'Not found'},404);
    }
    if(!env.DB)return json({error:'Community service is not configured'},503);
    if(!await limited(request,env,'public'))return json({error:'Too many requests. Try again shortly.'},429);
    if(route==='ratings'&&request.method==='GET'){
      const rows=await env.DB.prepare('SELECT wallpaper_id id,ROUND(AVG(stars),2) average,COUNT(*) count FROM ratings GROUP BY wallpaper_id').all();return json({ratings:rows.results});
    }
    if(request.method==='DELETE'&&route==='participation'){
      const id=await client(request,env);
      await env.DB.batch(['ratings','reports','events','clients'].map(table=>env.DB.prepare(`DELETE FROM ${table} WHERE ${table==='clients'?'id':'client_id'}=?`).bind(id)));
      return json({deleted:true});
    }
    if(request.method!=='POST')return json({error:'Not found'},404);
    const b=await body(request),id=await client(request,env);
    if(!await limited(request,env,route,route==='reports'?5:30))return json({error:'Too many requests'},429);
    if(route==='events'&&b.type==='active'){
      await env.DB.prepare("INSERT OR IGNORE INTO events(client_id,type,wallpaper_id,day) VALUES(?,'active','',date('now'))").bind(id).run();return json({accepted:true});
    }
    const wallpapers=await catalog();
    if(!wallpapers.some(w=>w.id.toLowerCase()===String(b.wallpaperID).toLowerCase()))return json({error:'Wallpaper is not published'},400);
    const wallpaperID=wallpapers.find(w=>w.id.toLowerCase()===b.wallpaperID.toLowerCase()).id.toLowerCase();
    if(route==='ratings'){
      if(!Number.isInteger(b.stars)||b.stars<1||b.stars>5)return json({error:'Choose 1 to 5 stars'},400);
      await env.DB.prepare('INSERT INTO ratings(wallpaper_id,client_id,stars) VALUES(?,?,?) ON CONFLICT(wallpaper_id,client_id) DO UPDATE SET stars=excluded.stars,updated_at=CURRENT_TIMESTAMP').bind(wallpaperID,id,b.stars).run();
      return json(await env.DB.prepare('SELECT ROUND(AVG(stars),2) average,COUNT(*) count FROM ratings WHERE wallpaper_id=?').bind(wallpaperID).first());
    }
    if(route==='reports'){
      if(!reasons.includes(b.reason)||typeof b.details!=='string'||b.details.length>1000)return json({error:'Invalid report'},400);
      const reportID=crypto.randomUUID();await env.DB.prepare('INSERT INTO reports(id,wallpaper_id,client_id,reason,details) VALUES(?,?,?,?,?)').bind(reportID,wallpaperID,id,b.reason,b.details).run();return json({accepted:true,reportID},201);
    }
    if(route==='events'&&b.type==='download'){
      await env.DB.prepare("INSERT OR IGNORE INTO events(client_id,type,wallpaper_id,day) VALUES(?,'download',?,date('now'))").bind(id,wallpaperID).run();return json({accepted:true});
    }
    return json({error:'Not found'},404);
  }catch(error){return json({error:['JSON required','Body too large','Body required','Client identifier required'].includes(error.message)?error.message:'Service unavailable. Please try again.'},503);}
}
