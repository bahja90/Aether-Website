// Anonymous download counts (Aether 0.64.10 and later). The app reports every finished download
// with the wallpaper's ID only: no installation identifier, nothing about the Mac. One count per
// network, wallpaper and day, so retries and repeat downloads don't inflate the numbers.
import {json,hash} from './util.js';

const day=()=>new Date().toISOString().slice(0,10);
// Before migration 0006 the table doesn't exist; read as empty instead of failing.
const optional=async run=>{try{return await run();}catch{return {results:[]};}};

/** POST /api/downloads {wallpaperID}. `published` is the list of catalog IDs. */
export async function countDownload(request,env,wallpaperID,published){
  const id=String(wallpaperID||'').toLowerCase();
  if(!/^[0-9a-f-]{36}$/.test(id)||!published.some(w=>w.id.toLowerCase()===id))return json({error:'Wallpaper is not published'},400);
  const ip=request.headers.get('CF-Connecting-IP')||'unknown', today=day();
  const key=await hash(`${env.RATE_LIMIT_SALT}:download:${ip}:${id}:${today}`);
  const expires=Math.floor(Date.parse(today+'T00:00:00Z')/1000)+2*86400;
  const seen=await env.DB.prepare('INSERT INTO rate_limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count').bind(key,expires).first();
  if(seen.count>1)return json({accepted:true,counted:false});
  await env.DB.prepare('INSERT INTO download_counts(wallpaper_id,day,count) VALUES(?,?,1) ON CONFLICT(wallpaper_id,day) DO UPDATE SET count=count+1').bind(id,today).run();
  return json({accepted:true,counted:true});
}

/**
 * Downloads per wallpaper: all time and the last 30 days. Anonymous counts cover everyone from
 * 0.64.10 on; before that only installations sharing usage were counted (events), so the larger
 * of the two is used for each wallpaper.
 */
export async function downloadTotals(env){
  const [counted,events]=await Promise.all([
    optional(()=>env.DB.prepare("SELECT lower(wallpaper_id) id,SUM(count) total,SUM(CASE WHEN day>=date('now','-30 day') THEN count ELSE 0 END) recent FROM download_counts GROUP BY lower(wallpaper_id)").all()),
    env.DB.prepare("SELECT lower(wallpaper_id) id,COUNT(*) total,SUM(CASE WHEN day>=date('now','-30 day') THEN 1 ELSE 0 END) recent FROM events WHERE type='download' GROUP BY lower(wallpaper_id)").all()
  ]);
  const totals=new Map();
  for(const r of [...counted.results,...events.results]){
    const t=totals.get(r.id)||{total:0,recent:0};
    totals.set(r.id,{total:Math.max(t.total,Number(r.total)||0),recent:Math.max(t.recent,Number(r.recent)||0)});
  }
  return totals;
}

/** Downloads per week for the last `weeks` weeks (oldest first) for each of `ids`. */
export async function weeklyDownloads(env,ids,weeks=12){
  const result=new Map(ids.map(id=>[id,Array(weeks).fill(0)]));
  if(!ids.length)return result;
  const rows=await optional(()=>env.DB.prepare(`SELECT lower(wallpaper_id) id,day,count FROM download_counts WHERE lower(wallpaper_id) IN (${ids.map(()=>'?').join(',')}) AND day>=date('now','-${weeks*7} day')`)
    .bind(...ids).all());
  const today=Date.parse(day()+'T00:00:00Z');
  for(const r of rows.results){
    const age=Math.floor((today-Date.parse(r.day+'T00:00:00Z'))/(7*86400000));
    if(age>=0&&age<weeks)result.get(r.id)[weeks-1-age]+=Number(r.count)||0;
  }
  return result;
}
