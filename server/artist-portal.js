// "Your Art" (aetherart.app/artist.html, Aether 0.64): artists sign in with a one-time emailed link
// and see every submission, its status, and how each published wallpaper is doing. No passwords
// and no accounts; the email they submitted with is the key. Tokens are kept only as hashes.
import {json,hash,limited,body} from './util.js';
import {sendEmail,templates,SIGNATURE} from './email.js';
import {fileKey,thumbKey,sceneKey} from './submissions.js';
import {downloadTotals,weeklyDownloads} from './downloads.js';

export const COOKIE='aether_artist';
const LINK_MINUTES=15, SESSION_DAYS=30, LINKS_PER_HOUR=3;
const randomHex=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),v=>v.toString(16).padStart(2,'0')).join('');
const validEmail=e=>typeof e==='string'&&e.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

export const signInEmail=(name,link)=>({subject:'Your sign-in link for Aether Art',text:
`Hi ${name},

Here’s your sign-in link for your artist page, where you can see every wallpaper you’ve sent and how each one is doing:

${link}

It works once, within ${LINK_MINUTES} minutes. If you didn’t ask for it, you can ignore this email.

${SIGNATURE}`});

function cookieToken(request){
  const match=(request.headers.get('Cookie')||'').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})`));
  return match?match[1]:'';
}
async function sessionEmail(request,env){
  const token=cookieToken(request);if(!token)return '';
  const row=await env.DB.prepare("SELECT email FROM artist_sessions WHERE token_hash=? AND expires_at>datetime('now')").bind(await hash(token)).first();
  return row?.email||'';
}
const withCookie=(response,value,maxAge)=>{
  response.headers.append('Set-Cookie',`${COOKIE}=${value}; Path=/api/artist; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`);
  return response;
};

/** Everything the artist page shows for one email. */
export async function artistOverview(env,email){
  const subs=(await env.DB.prepare(`SELECT id,status,author_name,title,kind,palette,refusal_reason,wallpaper_id,created_at,submitted_at,decided_at,published_at
    FROM submissions WHERE lower(author_email)=? AND status!='uploading' ORDER BY COALESCE(NULLIF(submitted_at,''),created_at) DESC`).bind(email).all()).results;
  const ids=subs.filter(s=>s.status==='published'&&s.wallpaper_id).map(s=>s.wallpaper_id.toLowerCase());
  const marks=ids.map(()=>'?').join(',');
  const [downloads,weekly,keeps,ratings]=await Promise.all([
    downloadTotals(env),
    weeklyDownloads(env,ids),
    ids.length?env.DB.prepare(`SELECT lower(wallpaper_id) id,COUNT(*) count FROM keeps WHERE lower(wallpaper_id) IN (${marks}) GROUP BY lower(wallpaper_id)`).bind(...ids).all().catch(()=>({results:[]})):{results:[]},
    ids.length?env.DB.prepare(`SELECT lower(wallpaper_id) id,ROUND(AVG(stars),2) average,COUNT(*) count FROM ratings WHERE lower(wallpaper_id) IN (${marks}) GROUP BY lower(wallpaper_id)`).bind(...ids).all():{results:[]}
  ]);
  const k=new Map(keeps.results.map(r=>[r.id,r.count])), r=new Map(ratings.results.map(x=>[x.id,x]));
  const status={pending:'In review',approved:'Approved',published:'Published',refused:'Not accepted',withdrawn:'Withdrawn'};
  // A published wallpaper that was taken down is stored as withdrawn with its published date kept.
  const removed=s=>s.status==='withdrawn'&&Boolean(s.published_at);
  const items=subs.map(s=>{
    let palette={};try{palette=JSON.parse(s.palette);}catch{}
    const item={id:s.id,title:s.title,kind:s.kind,status:removed(s)?'removed':s.status,statusLabel:removed(s)?'Removed':status[s.status]||s.status,palette,
      preview:['pending','approved'].includes(s.status),
      submittedAt:s.submitted_at||s.created_at,decidedAt:s.decided_at,publishedAt:s.published_at,
      reason:s.status==='refused'||removed(s)?s.refusal_reason:'',canWithdraw:s.status==='pending'};
    if(s.status==='published'&&s.wallpaper_id){
      const id=s.wallpaper_id.toLowerCase(), d=downloads.get(id)||{total:0,recent:0}, rating=r.get(id);
      Object.assign(item,{wallpaperID:id,downloads:d.total,downloads30:d.recent,keeps:k.get(id)||0,
        rating:rating?{average:rating.average,count:rating.count}:{average:0,count:0},weekly:weekly.get(id)});
    }
    return item;
  });
  const published=items.filter(i=>i.wallpaperID);
  const rated=published.reduce((n,i)=>n+i.rating.count,0);
  return {name:subs[0]?.author_name||'',email,items,totals:{
    submitted:items.length,published:published.length,
    downloads:published.reduce((n,i)=>n+i.downloads,0),keeps:published.reduce((n,i)=>n+i.keeps,0),
    ratings:rated,average:rated?Math.round(published.reduce((n,i)=>n+i.rating.average*i.rating.count,0)/rated*100)/100:0}};
}

/** Routes under /api/artist/. */
export async function artistPortal(request,env,route,url){
  if(request.method!=='GET'&&request.headers.get('origin')!==url.origin)return json({error:'Invalid origin'},403);
  if(route==='artist/sign-in'&&request.method==='POST'){
    if(!await limited(request,env,'artist-sign-in',5))return json({error:'Too many requests. Try again in a minute.'},429);
    if(!env.RESEND_API_KEY)return json({error:'Sign-in emails are not available yet. Please write to contact@aetherart.app.'},503);
    const b=await body(request), email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
    if(!validEmail(email))return json({error:'Enter the email address you submitted your art with.'},400);
    const artist=await env.DB.prepare("SELECT author_name FROM submissions WHERE lower(author_email)=? AND status!='uploading' ORDER BY created_at DESC LIMIT 1").bind(email).first();
    if(artist){
      const recent=await env.DB.prepare("SELECT COUNT(*) n FROM artist_links WHERE email=? AND created_at>datetime('now','-1 hour')").bind(email).first();
      if(recent.n<LINKS_PER_HOUR){
        const token=randomHex(32);
        await env.DB.prepare(`INSERT INTO artist_links(token_hash,email,expires_at) VALUES(?,?,datetime('now','+${LINK_MINUTES} minutes'))`).bind(await hash(token),email).run();
        await sendEmail(env,{to:email,...signInEmail(artist.author_name,`${url.origin}/artist.html#t=${token}`)});
      }
    }
    // The same answer whether or not this email has sent art, so the form can't be used to find artists.
    return json({sent:true});
  }
  if(route==='artist/session'&&request.method==='POST'){
    const b=await body(request), token=typeof b.token==='string'?b.token:'';
    const expired=json({error:'This sign-in link has expired or was already used. Ask for a new one below.'},400);
    if(!/^[0-9a-f]{64}$/.test(token))return expired;
    const tokenHash=await hash(token);
    const link=await env.DB.prepare("SELECT email FROM artist_links WHERE token_hash=? AND used_at IS NULL AND expires_at>datetime('now')").bind(tokenHash).first();
    if(!link)return expired;
    const session=randomHex(32);
    await env.DB.batch([
      env.DB.prepare('UPDATE artist_links SET used_at=CURRENT_TIMESTAMP WHERE token_hash=?').bind(tokenHash),
      env.DB.prepare("DELETE FROM artist_links WHERE expires_at<datetime('now','-1 day')"),
      env.DB.prepare("DELETE FROM artist_sessions WHERE expires_at<datetime('now')"),
      env.DB.prepare(`INSERT INTO artist_sessions(token_hash,email,expires_at) VALUES(?,?,datetime('now','+${SESSION_DAYS} days'))`).bind(await hash(session),link.email)
    ]);
    return withCookie(json({signedIn:true}),session,SESSION_DAYS*86400);
  }
  if(route==='artist/sign-out'&&request.method==='POST'){
    const token=cookieToken(request);
    if(token)await env.DB.prepare('DELETE FROM artist_sessions WHERE token_hash=?').bind(await hash(token)).run();
    return withCookie(json({signedIn:false}),'',0);
  }
  const email=await sessionEmail(request,env);
  if(!email)return json({error:'Sign in to see your art.'},401);
  if(route==='artist/me'&&request.method==='GET')return json(await artistOverview(env,email));
  const withdraw=route.match(/^artist\/submissions\/([0-9a-f-]{36})\/withdraw$/);
  if(withdraw&&request.method==='POST'){
    const row=await env.DB.prepare('SELECT id,status,title,author_name,author_email FROM submissions WHERE id=? AND lower(author_email)=?').bind(withdraw[1],email).first();
    if(!row)return json({error:'Not found'},404);
    if(row.status!=='pending')return json({error:'Only a submission that is still in review can be withdrawn.'},409);
    await env.SUBMISSIONS?.delete([fileKey(row.id),thumbKey(row.id),sceneKey(row.id)]);
    await env.DB.prepare("UPDATE submissions SET status='withdrawn',decided_at=? WHERE id=? AND status='pending'").bind(new Date().toISOString(),row.id).run();
    await sendEmail(env,{to:row.author_email,...templates.withdrawn(row)});
    return json({status:'withdrawn'});
  }
  // The artist's own preview while their work is in review (published work uses the public preview).
  const preview=route.match(/^artist\/submissions\/([0-9a-f-]{36})\/thumbnail$/);
  if(preview&&request.method==='GET'){
    const row=await env.DB.prepare("SELECT id FROM submissions WHERE id=? AND lower(author_email)=? AND status IN ('pending','approved')").bind(preview[1],email).first();
    const object=row?await env.SUBMISSIONS?.get(thumbKey(row.id)):null;
    if(!object)return json({error:'Not found'},404);
    return new Response(object.body,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff'}});
  }
  return json({error:'Not found'},404);
}
