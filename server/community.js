import {requireAdmin} from './access.js';
import {sales} from './sales.js';
import {json,hash,limited,body,visitor,countUp,BadRequest,DAY} from './util.js';
import {publicSubmissions,adminSubmissions} from './submissions.js';
import {adminArtists,featuredArtist} from './artists.js';
import {artistPortal,artistAvatar} from './artist-portal.js';
import {countDownload} from './downloads.js';
import {cleanPass,cleanFile,appleNotification} from './originals.js';
import {adminMarked} from './marked.js';
export {json};
// Cached custom domain first; the r2.dev development URL stays as a fallback.
export const catalogURLs=['https://cdn.aetherart.app/catalog.json','https://pub-d4eb33962237430cb93ba7ef5996bdda.r2.dev/catalog.json'];
const reasons=['Broken playback','Wrong category or tags','Inappropriate content','Copyright or ownership','Other'];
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
async function clientID(request){
  const key=request.headers.get('X-Aether-Client')||'';
  if(!/^[a-f0-9-]{36,80}$/i.test(key))throw new BadRequest('Client identifier required');
  return hash(key);
}
// An installation identifier is made up by the app, so anyone can invent more of them. Two limits keep
// invented ones from deciding what is popular: new installations per network and day, and how many
// installations of one network count for the same wallpaper on one day.
const NEW_CLIENTS_PER_DAY=50, PER_WALLPAPER=5;
async function client(request,env){
  const id=await clientID(request);
  if(await env.DB.prepare('SELECT 1 known FROM clients WHERE id=?').bind(id).first())return id;
  if(!await limited(request,env,'new-client',NEW_CLIENTS_PER_DAY,DAY))return null;
  await env.DB.prepare('INSERT OR IGNORE INTO clients(id) VALUES(?)').bind(id).run();return id;
}
const countsFor=(request,env,what,wallpaperID)=>countUp(env,`${what}:${wallpaperID}:${visitor(request)}`,PER_WALLPAPER,DAY);
const POST_ROUTES=['ratings','reports','events','keeps'];
export async function handle(request,env){
  const url=new URL(request.url),route=url.pathname.replace(/^\/api\/?/,'');
  if(request.method==='OPTIONS')return new Response(null,{status:204});
  try{
    if(route.startsWith('admin/')){
      try{await requireAdmin(request,env);}catch{return json({error:'Admin sign-in required'},403);}
      if(!env.DB)return json({error:'Database is not configured'},503);
      if(route.startsWith('admin/artists')||route.startsWith('admin/accounts')||route==='admin/settings/featured-artist'){
        if(request.method!=='GET'&&request.headers.get('origin')!==url.origin)return json({error:'Invalid origin'},403);
        return await adminArtists(request,env,route);
      }
      if(route==='admin/marked'||route.startsWith('admin/marked/')){
        if(request.method!=='GET'&&request.headers.get('origin')!==url.origin)return json({error:'Invalid origin'},403);
        return await adminMarked(request,env,route,url);
      }
      if(route.startsWith('admin/submissions')||route.startsWith('admin/settings')||route.startsWith('admin/catalog/')||route==='admin/test-publish')return await adminSubmissions(request,env,route,url);
      if(request.method==='GET'&&route==='admin/overview'){
        const wallpapers=await catalog();
        const [ratings,downloads,reports,activity,retention,purchases,keeps]=await Promise.all([
          env.DB.prepare('SELECT wallpaper_id, AVG(stars) average, COUNT(*) count FROM ratings GROUP BY wallpaper_id').all(),
          env.DB.prepare("SELECT wallpaper_id,COUNT(*) count FROM events WHERE type='download' GROUP BY wallpaper_id").all(),
          env.DB.prepare('SELECT id,wallpaper_id,reason,details,status,created_at FROM reports ORDER BY created_at DESC LIMIT 500').all(),
          env.DB.prepare("SELECT day,COUNT(DISTINCT client_id) users FROM events WHERE type='active' AND day>=date('now','-30 day') GROUP BY day ORDER BY day").all(),
          env.DB.prepare("SELECT COUNT(*) eligible, SUM(CASE WHEN EXISTS(SELECT 1 FROM events e WHERE e.client_id=c.client_id AND e.type='active' AND e.day=date(c.first_day,'+7 day')) THEN 1 ELSE 0 END) retained FROM (SELECT client_id,MIN(day) first_day FROM events WHERE type='active' GROUP BY client_id HAVING first_day<=date('now','-7 day')) c").first(),
          sales(env).catch(()=>({status:"unavailable",message:"Apple sales data is temporarily unavailable."})),
          env.DB.prepare('SELECT wallpaper_id,COUNT(*) count FROM keeps GROUP BY wallpaper_id').all().catch(()=>({results:[]}))
        ]);
        return json({asOf:new Date().toISOString(),wallpapers,ratings:ratings.results,downloads:downloads.results,keeps:keeps.results,reports:reports.results,activity:activity.results,retention,
          purchases,
          definitions:{downloads:'Consenting installations downloading a wallpaper per UTC day; repeat downloads that day are deduplicated. Not total R2 requests.',keeps:'Consenting installations that had a wallpaper on screen for 24 hours in total, counted once each.',retention:'Day-7 return among consenting installations, counted from first observed active day. Not all users.'}});
      }
      const thumb=route.match(/^admin\/catalog-thumbnail\/([A-Za-z0-9-]{1,80})$/);
      if(request.method==='GET'&&thumb){
        // Same-origin proxy so the admin CSP can stay img-src 'self'. Only catalog hosts, only JPEG previews.
        const w=(await catalog()).find(x=>x.id.toLowerCase()===thumb[1].toLowerCase());
        const src=w?.remoteAsset?.thumbnailURL;
        const hosts=new Set(catalogURLs.map(u=>new URL(u).host));
        let u=null;try{u=new URL(src);}catch{}
        if(!u||u.protocol!=='https:'||!hosts.has(u.host)||!u.pathname.toLowerCase().endsWith('.jpg'))return json({error:'Not found'},404);
        const r=await fetch(u,{signal:AbortSignal.timeout(10000),cf:{cacheTtl:3600}});
        if(!r.ok)return json({error:'Not found'},404);
        return new Response(r.body,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'}});
      }
      if(request.method==='PATCH'&&route==='admin/reports'){
        if(request.headers.get('origin')!==url.origin)return json({error:'Invalid origin'},403);
        const b=await body(request);if(!['open','reviewing','resolved','dismissed'].includes(b.status)||typeof b.id!=='string')return json({error:'Invalid report'},400);
        const r=await env.DB.prepare('UPDATE reports SET status=? WHERE id=?').bind(b.status,b.id).run();return json({updated:r.meta.changes});
      }
      return json({error:'Not found'},404);
    }
    if(!env.DB)return json({error:'Community service is not configured'},503);
    if(route==='submissions'||route.startsWith('submissions/'))return await publicSubmissions(request,env,route,url);
    if(route.startsWith('artist/'))return await artistPortal(request,env,route,url);
    const avatar=route.match(/^artists\/([0-9a-f]{32})\/avatar$/);
    if(avatar&&request.method==='GET')return await artistAvatar(env,avatar[1]);
    // Clean files for supporters (Aether 0.66): the purchase is checked here, never taken on trust.
    if(route==='clean/pass'&&request.method==='POST')return await cleanPass(request,env);
    if(route==='apple/notifications'&&request.method==='POST')return await appleNotification(request,env);
    const clean=route.match(/^clean\/([A-Za-z0-9-]{1,80})$/);
    if(clean&&request.method==='GET')return await cleanFile(request,env,clean[1],catalog);
    if(!await limited(request,env,'public'))return json({error:'Too many requests. Try again shortly.'},429);
    if(route==='ratings'&&request.method==='GET'){
      const [rows,keeps]=await Promise.all([
        env.DB.prepare('SELECT wallpaper_id id,ROUND(AVG(stars),2) average,COUNT(*) count FROM ratings GROUP BY wallpaper_id').all(),
        env.DB.prepare('SELECT wallpaper_id id,COUNT(*) count FROM keeps GROUP BY wallpaper_id').all().catch(()=>({results:[]}))
      ]);
      return json({ratings:rows.results,keeps:keeps.results});
    }
    if(route==='featured-artist'&&request.method==='GET')return json(await featuredArtist(env,await catalog()));
    const thumb=route.match(/^catalog-thumbnail\/([A-Za-z0-9-]{1,80})$/);
    if(request.method==='GET'&&thumb){
      // Same-origin copy of a catalog preview for the homepage's Featured Artist (CSP img-src 'self').
      const w=(await catalog()).find(x=>x.id.toLowerCase()===thumb[1].toLowerCase());
      const hosts=new Set(catalogURLs.map(u=>new URL(u).host));
      let u=null;try{u=new URL(w?.remoteAsset?.thumbnailURL);}catch{}
      if(!u||u.protocol!=='https:'||!hosts.has(u.host)||!u.pathname.toLowerCase().endsWith('.jpg'))return json({error:'Not found'},404);
      const r=await fetch(u,{signal:AbortSignal.timeout(10000),cf:{cacheTtl:3600}});
      if(!r.ok)return json({error:'Not found'},404);
      return new Response(r.body,{headers:{'Content-Type':'image/jpeg','Cache-Control':'public, max-age=3600','X-Content-Type-Options':'nosniff'}});
    }
    if(request.method==='DELETE'&&route==='participation'){
      const id=await clientID(request);
      await env.DB.batch(['ratings','reports','events','keeps','clients'].map(table=>env.DB.prepare(`DELETE FROM ${table} WHERE ${table==='clients'?'id':'client_id'}=?`).bind(id)));
      return json({deleted:true});
    }
    // Anonymous: no installation identifier (0.64.10 and later count every finished download).
    if(request.method==='POST'&&route==='downloads'){const b=await body(request);return await countDownload(request,env,b.wallpaperID,await catalog());}
    if(request.method!=='POST'||!POST_ROUTES.includes(route))return json({error:'Not found'},404);
    const b=await body(request);
    if(!await limited(request,env,route,route==='reports'?5:30)||(route==='reports'&&!await limited(request,env,'reports-day',30,DAY)))return json({error:'Too many requests'},429);
    const id=await client(request,env);
    if(!id)return json({error:'Too many requests'},429);
    if(route==='events'&&b.type==='active'){
      await env.DB.prepare("INSERT OR IGNORE INTO events(client_id,type,wallpaper_id,day) VALUES(?,'active','',date('now'))").bind(id).run();return json({accepted:true});
    }
    const wallpapers=await catalog();
    const wallpaperID=String(b.wallpaperID).toLowerCase();
    if(!wallpapers.some(w=>w.id.toLowerCase()===wallpaperID))return json({error:'Wallpaper is not published'},400);
    if(route==='ratings'){
      if(!Number.isInteger(b.stars)||b.stars<1||b.stars>5)return json({error:'Choose 1 to 5 stars'},400);
      const voted=await env.DB.prepare('SELECT 1 voted FROM ratings WHERE wallpaper_id=? AND client_id=?').bind(wallpaperID,id).first();
      if(!voted&&!await countsFor(request,env,'rating',wallpaperID))return json({error:'Too many ratings from this network today.'},429);
      await env.DB.prepare('INSERT INTO ratings(wallpaper_id,client_id,stars) VALUES(?,?,?) ON CONFLICT(wallpaper_id,client_id) DO UPDATE SET stars=excluded.stars,updated_at=CURRENT_TIMESTAMP').bind(wallpaperID,id,b.stars).run();
      return json(await env.DB.prepare('SELECT ROUND(AVG(stars),2) average,COUNT(*) count FROM ratings WHERE wallpaper_id=?').bind(wallpaperID).first());
    }
    if(route==='reports'){
      if(!reasons.includes(b.reason)||typeof b.details!=='string'||b.details.length>1000)return json({error:'Invalid report'},400);
      const reportID=crypto.randomUUID();await env.DB.prepare('INSERT INTO reports(id,wallpaper_id,client_id,reason,details) VALUES(?,?,?,?,?)').bind(reportID,wallpaperID,id,b.reason,b.details).run();return json({accepted:true,reportID},201);
    }
    if(route==='keeps'){
      if(!await countsFor(request,env,'keep',wallpaperID))return json({accepted:true,counted:false});
      await env.DB.prepare("INSERT OR IGNORE INTO keeps(client_id,wallpaper_id,day) VALUES(?,?,date('now'))").bind(id,wallpaperID).run();return json({accepted:true});
    }
    if(route==='events'&&b.type==='download'){
      if(!await countsFor(request,env,'download-event',wallpaperID))return json({accepted:true,counted:false});
      await env.DB.prepare("INSERT OR IGNORE INTO events(client_id,type,wallpaper_id,day) VALUES(?,'download',?,date('now'))").bind(id,wallpaperID).run();return json({accepted:true});
    }
    return json({error:'Not found'},404);
  }catch(error){
    if(error instanceof BadRequest)return json({error:error.message},400);
    console.error(route,error);
    return json({error:'Service unavailable. Please try again.'},503);
  }
}
