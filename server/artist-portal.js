// Artist accounts and portal (aetherart.app/artist.html). Since 20 December 2026 every artist has an
// account: they sign up or log in with a 6-digit code (or the one-time link in the same email), then
// submit, follow their work, edit their profile and manage their account here. Still no passwords:
// codes, links and sessions are stored only as SHA-256 hashes. Migration 0008 adds the tables.
import {json,hash,sameHash,randomHex,limited,countUp,counted,body,readBytes,plainText,hasLink,BadRequest,DAY} from './util.js';
import {sendEmail,templates,SIGNATURE} from './email.js';
import {fileKey,thumbKey,sceneKey,uploadKey,removeFromCatalog} from './submissions.js';
import {downloadTotals,weeklyDownloads} from './downloads.js';

// __Host- cookies can't be set or replaced by a subdomain or over plain http.
export const COOKIE='__Host-aether_artist', LINK_COOKIE='__Host-aether_link';
const LINK_MINUTES=15, SESSION_DAYS=30, CODES_PER_HOUR=8, MAX_ATTEMPTS=5, WRONG_CODES_PER_DAY=20, AVATAR_BYTES=1024*1024;
const randomCode=()=>String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0');
export const validEmail=e=>typeof e==='string'&&e.length<=254&&/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(e);
export const avatarKey=(id,version)=>`artists/${id}/avatar-${version}.jpg`;

export const signInEmail=(name,code,link)=>({subject:`${code} is your Aether Art code`,text:
`Hi${name?` ${name}`:''},

Your code to log in to Aether Art is:

${code}

Or open this link in the same browser: ${link}

The code and the link work once, within ${LINK_MINUTES} minutes. If you didn’t ask for them, you can ignore this email.

${SIGNATURE}`});
// Goes to an address that isn't proven yet, so it carries nothing the account holder typed.
export const changeEmailEmail=code=>({subject:`${code} confirms your new email for Aether Art`,text:
`Hi,

Enter this code on your artist page to use this address for your Aether Art account:

${code}

It works once, within ${LINK_MINUTES} minutes. If you didn’t ask for this, you can ignore this email.

${SIGNATURE}`});

export const emailChangedEmail=(name,next)=>({subject:'The email address of your Aether Art account changed',text:
`Hi${name?` ${name}`:''},

Your Aether Art account now uses ${next} instead of this address.

If this wasn’t you, reply to this email straight away and we’ll help you get your account back.

${SIGNATURE}`});

function cookieToken(request,name=COOKIE){
  const match=(request.headers.get('Cookie')||'').match(new RegExp(`(?:^|;\\s*)${name}=([0-9a-f]{64})(?:;|$)`));
  return match?match[1]:'';
}
const codeHash=(env,email,purpose,code)=>hash(`${env.RATE_LIMIT_SALT}:code:${purpose}:${email}:${code}`);
// Ties a sign-in link to the browser that asked for it. A link opened anywhere else (a mail scanner,
// or someone who was sent an attacker's own link) logs nobody in and stays unused.
const linkProof=(env,token)=>hash(`${env.RATE_LIMIT_SALT}:link:${token}`);
/** The signed-in artist's email, or ''. Used by the submission form too. */
export async function sessionEmail(request,env){
  const token=cookieToken(request);if(!token)return '';
  const row=await env.DB.prepare("SELECT email FROM artist_sessions WHERE token_hash=? AND expires_at>datetime('now')").bind(await hash(token)).first();
  return row?.email||'';
}
/** The signed-in artist's account (created on first sign-in), or null. */
export async function sessionArtist(request,env){
  const email=await sessionEmail(request,env);
  return email?await env.DB.prepare('SELECT * FROM artists WHERE email=?').bind(email).first():null;
}
const withCookie=(response,value,maxAge,name=COOKIE)=>{
  response.headers.append('Set-Cookie',`${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`);
  return response;
};
async function startSession(env,email){
  // First sign-in creates the account; the name is filled in on the welcome step.
  await env.DB.prepare('INSERT OR IGNORE INTO artists(id,email,name) VALUES(?,?,?)').bind(randomHex(16),email,'').run();
  // Blocked after the code was sent.
  if((await env.DB.prepare('SELECT status FROM artists WHERE email=?').bind(email).first())?.status==='blocked')
    return json({error:'This account is closed. Write to contact@aetherart.app if you think this is a mistake.'},403);
  const session=randomHex(32);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM artist_sessions WHERE expires_at<datetime('now')"),
    env.DB.prepare(`INSERT INTO artist_sessions(token_hash,email,expires_at) VALUES(?,?,datetime('now','+${SESSION_DAYS} days'))`).bind(await hash(session),email)
  ]);
  return withCookie(json({signedIn:true}),session,SESSION_DAYS*86400);
}

// ---------- Profile ----------
const LINK_HOSTS=/^(www\.)?(instagram\.com|x\.com|twitter\.com|behance\.net|artstation\.com|dribbble\.com|deviantart\.com|youtube\.com|tiktok\.com|threads\.net|bsky\.app|pixiv\.net|vimeo\.com)$/;
function cleanURL(v){
  if(typeof v!=='string'||!v.trim())return '';
  let u;try{u=new URL(v.trim());}catch{return null;}
  return u.protocol==='https:'&&!u.username&&!u.password&&u.href.length<=200?u.href:null;
}
export function cleanProfile(b){
  const name=typeof b.name==='string'?b.name.trim().replace(/\s+/g,' '):'';
  if(name.length<2||name.length>100||!plainText(name))throw new BadRequest('Enter your artist name (2–100 characters).');
  if(hasLink(name))throw new BadRequest('Your artist name can’t contain a web address. Add your website below instead.');
  const bio=typeof b.bio==='string'?b.bio.trim().slice(0,501):'';
  if(bio.length>500)throw new BadRequest('Keep your bio to 500 characters.');
  const website=cleanURL(b.website);
  if(website===null)throw new BadRequest('Enter a full website link starting with https://, or leave it empty.');
  const links=[];
  for(const v of Array.isArray(b.links)?b.links.slice(0,6):[]){
    const href=cleanURL(v);if(href===''||href===undefined)continue;
    if(href===null||!LINK_HOSTS.test(new URL(href).hostname))throw new BadRequest('Social links can point to Instagram, X, Behance, ArtStation, Dribbble, DeviantArt, YouTube, TikTok, Threads, Bluesky, Pixiv or Vimeo.');
    if(!links.includes(href))links.push(href);
  }
  return {name,bio,website,links,public_profile:b.publicProfile===true?1:0,notify_stats:b.notifyStats===false?0:1};
}
const profileOf=a=>({id:a.id,email:a.email,name:a.name,bio:a.bio,website:a.website,links:JSON.parse(a.links||'[]'),
  avatar:a.avatar?`/api/artists/${a.id}/avatar?v=${a.avatar}`:'',publicProfile:Boolean(a.public_profile),verified:Boolean(a.verified),
  blocked:a.status==='blocked',notifyStats:Boolean(a.notify_stats),memberSince:a.created_at});

/** Everything the artist page shows. */
export async function artistOverview(env,email){
  const artist=await env.DB.prepare('SELECT * FROM artists WHERE email=?').bind(email).first();
  const subs=(await env.DB.prepare(`SELECT id,status,author_name,title,kind,palette,refusal_reason,wallpaper_id,created_at,submitted_at,decided_at,published_at
    FROM submissions WHERE (lower(author_email)=? OR (artist_id!='' AND artist_id=?)) AND status!='uploading' ORDER BY COALESCE(NULLIF(submitted_at,''),created_at) DESC`).bind(email,artist?.id||'-').all()).results;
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
      reason:s.status==='refused'||removed(s)?s.refusal_reason:'',canWithdraw:s.status==='pending',canRemove:s.status==='published'};
    if(s.status==='published'&&s.wallpaper_id){
      const id=s.wallpaper_id.toLowerCase(), d=downloads.get(id)||{total:0,recent:0}, rating=r.get(id);
      Object.assign(item,{wallpaperID:id,downloads:d.total,downloads30:d.recent,keeps:k.get(id)||0,
        rating:rating?{average:rating.average,count:rating.count}:{average:0,count:0},weekly:weekly.get(id)});
    }
    return item;
  });
  const published=items.filter(i=>i.wallpaperID);
  const rated=published.reduce((n,i)=>n+i.rating.count,0);
  return {name:artist?.name||subs[0]?.author_name||'',email,profile:artist?profileOf(artist):null,needsProfile:!artist?.name,items,totals:{
    submitted:items.length,published:published.length,
    downloads:published.reduce((n,i)=>n+i.downloads,0),keeps:published.reduce((n,i)=>n+i.keeps,0),
    ratings:rated,average:rated?Math.round(published.reduce((n,i)=>n+i.rating.average*i.rating.count,0)/rated*100)/100:0}};
}

// Sign-in emails share the email plan with review results, so they never use all of it, and addresses
// without an account get at most half: strangers' addresses can't use up the day for real artists.
const mailPerDay=env=>Number(env.EMAILS_PER_DAY)||100;
const NEW_MAIL='mail:new-addresses', SIGN_IN_MAIL='mail:sign-in';
const newMailLimit=env=>Math.floor(mailPerDay(env)*0.5), signInMailLimit=env=>Math.floor(mailPerDay(env)*0.8);

/** Stores a code (and, for logging in, a link) for `email` and sends them. Returns the link's token. */
async function sendCode(env,{email,purpose,artistID='',name=''},url){
  const code=randomCode(), token=randomHex(32), codes=env.DB.prepare(`INSERT INTO artist_codes(email,purpose,code_hash,artist_id,expires_at) VALUES(?,?,?,?,datetime('now','+${LINK_MINUTES} minutes'))
      ON CONFLICT(email,purpose) DO UPDATE SET code_hash=excluded.code_hash,artist_id=excluded.artist_id,attempts=0,created_at=CURRENT_TIMESTAMP,expires_at=excluded.expires_at`)
      .bind(email,purpose,await codeHash(env,email,purpose,code),artistID);
  await env.DB.batch([
    codes,
    // Used and expired codes and links hold email addresses, so they don't stay around.
    env.DB.prepare("DELETE FROM artist_codes WHERE expires_at<datetime('now','-1 day')"),
    env.DB.prepare("DELETE FROM artist_links WHERE expires_at<datetime('now','-1 day')"),
    ...(purpose==='sign-in'?[env.DB.prepare(`INSERT INTO artist_links(token_hash,email,expires_at) VALUES(?,?,datetime('now','+${LINK_MINUTES} minutes'))`).bind(await hash(token),email)]:[])
  ]);
  await sendEmail(env,{to:email,...(purpose==='sign-in'?signInEmail(name,code,`${url.origin}/artist.html#t=${token}`):changeEmailEmail(code))});
  return token;
}
/**
 * Uses a code up. The try is counted in the same statement that reads the code, so guesses sent at the
 * same moment can't share one count. Returns the row, null (wrong) or 'locked' (too many wrong today).
 */
async function checkCode(env,email,purpose,code,artistID=''){
  const wrong=`wrong-code:${purpose}:${artistID||email}`;
  if(await counted(env,wrong,DAY)>=WRONG_CODES_PER_DAY)return 'locked';
  const row=await env.DB.prepare("UPDATE artist_codes SET attempts=attempts+1 WHERE email=? AND purpose=? AND artist_id=? AND attempts<? AND expires_at>datetime('now') RETURNING code_hash,artist_id")
    .bind(email,purpose,artistID,MAX_ATTEMPTS).first();
  if(!row||!/^\d{6}$/.test(code)||!sameHash(await codeHash(env,email,purpose,code),row.code_hash)){await countUp(env,wrong,WRONG_CODES_PER_DAY,DAY);return null;}
  const used=await env.DB.prepare('DELETE FROM artist_codes WHERE email=? AND purpose=? AND code_hash=?').bind(email,purpose,row.code_hash).run();
  return used.meta.changes?row:null;
}

/** Public: an artist's picture. GET /api/artists/:id/avatar */
export async function artistAvatar(env,id){
  if(!/^[0-9a-f]{32}$/.test(id))return json({error:'Not found'},404);
  const a=await env.DB.prepare("SELECT avatar FROM artists WHERE id=? AND status='active'").bind(id).first();
  const object=a?.avatar?await env.SUBMISSIONS?.get(avatarKey(id,a.avatar)):null;
  if(!object)return json({error:'Not found'},404);
  return new Response(object.body,{headers:{'Content-Type':'image/jpeg','Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'}});
}

/** Routes under /api/artist/. */
export async function artistPortal(request,env,route,url){
  if(request.method!=='GET'&&request.headers.get('origin')!==url.origin)return json({error:'Invalid origin'},403);
  if(route==='artist/sign-in'&&request.method==='POST'){
    if(!await limited(request,env,'artist-sign-in',5))return json({error:'Too many requests. Try again in a minute.'},429);
    if(!await limited(request,env,'artist-sign-in-day',30,DAY))return json({error:'Too many codes were asked for from your network today. Try again tomorrow.'},429);
    if(!env.RESEND_API_KEY)return json({error:'Sign-in emails are not available yet. Please write to contact@aetherart.app.'},503);
    const b=await body(request), email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
    if(!validEmail(email))return json({error:'Enter a valid email address.'},400);
    // Every answer is the same with and without an account, so the form can't be used to find out who has one.
    if(!await countUp(env,`codes:${email}`,CODES_PER_HOUR,3600))return json({error:'Too many codes were asked for this address. Use the newest one, or try again in an hour.'},429);
    const busy=await counted(env,NEW_MAIL,DAY)>=newMailLimit(env);
    const artist=await env.DB.prepare('SELECT name,status FROM artists WHERE email=?').bind(email).first();
    const allowed=artist?artist.status!=='blocked':await countUp(env,NEW_MAIL,newMailLimit(env),DAY);
    const token=allowed&&await countUp(env,SIGN_IN_MAIL,signInMailLimit(env),DAY)?await sendCode(env,{email,purpose:'sign-in',name:artist?.name||''},url):randomHex(32);
    return withCookie(json({sent:true,busy}),await linkProof(env,token),LINK_MINUTES*60,LINK_COOKIE);
  }
  if(route==='artist/verify'&&request.method==='POST'){
    if(!await limited(request,env,'artist-verify',10))return json({error:'Too many tries. Try again in a minute.'},429);
    const b=await body(request), email=typeof b.email==='string'?b.email.trim().toLowerCase():'', code=String(b.code||'').replace(/\s/g,'');
    const checked=validEmail(email)?await checkCode(env,email,'sign-in',code):null;
    if(checked==='locked')return json({error:'Too many wrong codes were entered for this address today. Open the link in the newest email instead.'},429);
    if(!checked)return json({error:'That code is not right or has expired. Check the latest email, or ask for a new code.'},400);
    return await startSession(env,email);
  }
  if(route==='artist/session'&&request.method==='POST'){
    if(!await limited(request,env,'artist-session',20))return json({error:'Too many tries. Try again in a minute.'},429);
    const b=await body(request), token=typeof b.token==='string'?b.token:'';
    const expired=json({error:'This sign-in link has expired or was already used. Ask for a new code below.'},400);
    if(!/^[0-9a-f]{64}$/.test(token))return expired;
    if(!sameHash(cookieToken(request,LINK_COOKIE),await linkProof(env,token)))
      return json({error:'Open this link in the browser where you asked for it, or type the 6-digit code from the same email.'},400);
    const link=await env.DB.prepare("UPDATE artist_links SET used_at=CURRENT_TIMESTAMP WHERE token_hash=? AND used_at IS NULL AND expires_at>datetime('now') RETURNING email").bind(await hash(token)).first();
    if(!link)return expired;
    await env.DB.prepare("DELETE FROM artist_codes WHERE email=? AND purpose='sign-in'").bind(link.email).run();
    return withCookie(await startSession(env,link.email),'',0,LINK_COOKIE);
  }
  if(route==='artist/sign-out'&&request.method==='POST'){
    const token=cookieToken(request);
    if(token)await env.DB.prepare('DELETE FROM artist_sessions WHERE token_hash=?').bind(await hash(token)).run();
    return withCookie(json({signedIn:false}),'',0);
  }
  if(!await limited(request,env,'artist',120))return json({error:'Too many requests. Try again in a minute.'},429);
  const email=await sessionEmail(request,env);
  if(!email)return json({error:'Log in to see your art.'},401);
  const artist=await env.DB.prepare('SELECT * FROM artists WHERE email=?').bind(email).first();
  if(!artist||artist.status==='blocked')return json({error:'Log in to see your art.'},401);
  if(route==='artist/sign-out-everywhere'&&request.method==='POST'){
    await env.DB.prepare('DELETE FROM artist_sessions WHERE email=?').bind(email).run();
    return withCookie(json({signedIn:false}),'',0);
  }
  if(route==='artist/me'&&request.method==='GET')return json(await artistOverview(env,email));

  if(route==='artist/profile'&&request.method==='PUT'){
    const p=cleanProfile(await body(request,8192));
    await env.DB.prepare('UPDATE artists SET name=?,bio=?,website=?,links=?,public_profile=?,notify_stats=?,updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .bind(p.name,p.bio,p.website,JSON.stringify(p.links),p.public_profile,p.notify_stats,artist.id).run();
    // Work still in review is credited with the new name; approved and published work keeps the name
    // that was reviewed.
    await env.DB.prepare("UPDATE submissions SET author_name=? WHERE artist_id=? AND status IN ('uploading','pending')").bind(p.name,artist.id).run();
    return json({profile:profileOf(await env.DB.prepare('SELECT * FROM artists WHERE id=?').bind(artist.id).first())});
  }
  if(route==='artist/avatar'&&request.method==='PUT'){
    const bytes=await readBytes(request,AVATAR_BYTES).catch(()=>new Uint8Array());
    if(bytes.length<100||bytes[0]!==0xFF||bytes[1]!==0xD8||bytes[2]!==0xFF)return json({error:'Use a JPEG picture under 1 MB.'},400);
    if(!env.SUBMISSIONS)return json({error:'Storage is not connected.'},503);
    const version=randomHex(6);
    await env.SUBMISSIONS.put(avatarKey(artist.id,version),bytes,{httpMetadata:{contentType:'image/jpeg'}});
    await env.DB.prepare('UPDATE artists SET avatar=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(version,artist.id).run();
    if(artist.avatar)await env.SUBMISSIONS.delete(avatarKey(artist.id,artist.avatar));
    return json({avatar:`/api/artists/${artist.id}/avatar?v=${version}`});
  }
  if(route==='artist/avatar'&&request.method==='DELETE'){
    if(artist.avatar)await env.SUBMISSIONS?.delete(avatarKey(artist.id,artist.avatar));
    await env.DB.prepare("UPDATE artists SET avatar='',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(artist.id).run();
    return json({avatar:''});
  }
  if(route==='artist/email'&&request.method==='POST'){
    if(!await limited(request,env,'artist-email',5))return json({error:'Too many requests. Try again in a minute.'},429);
    const b=await body(request), next=typeof b.email==='string'?b.email.trim().toLowerCase():'';
    if(!validEmail(next))return json({error:'Enter a valid email address.'},400);
    if(next===email)return json({error:'That is already your email address.'},400);
    if(!await countUp(env,`change-email:${artist.id}`,5,DAY)||!await countUp(env,`codes:${next}`,CODES_PER_HOUR,3600)||!await countUp(env,SIGN_IN_MAIL,signInMailLimit(env),DAY))
      return json({error:'Too many codes were asked for. Try again tomorrow.'},429);
    // An address that already has an account gets no email, and the answer doesn't say so.
    if(!await env.DB.prepare('SELECT 1 FROM artists WHERE email=?').bind(next).first())await sendCode(env,{email:next,purpose:'change-email',artistID:artist.id},url);
    return json({sent:true});
  }
  if(route==='artist/email/verify'&&request.method==='POST'){
    if(!await limited(request,env,'artist-verify',10))return json({error:'Too many tries. Try again in a minute.'},429);
    const b=await body(request), next=typeof b.email==='string'?b.email.trim().toLowerCase():'', code=String(b.code||'').replace(/\s/g,'');
    const row=validEmail(next)?await checkCode(env,next,'change-email',code,artist.id):null;
    if(!row||row==='locked')return json({error:'That code is not right or has expired.'},400);
    if(await env.DB.prepare('SELECT 1 FROM artists WHERE email=?').bind(next).first())return json({error:'Another account uses that email address.'},409);
    await env.DB.batch([
      env.DB.prepare('UPDATE artists SET email=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(next,artist.id),
      env.DB.prepare('UPDATE submissions SET author_email=? WHERE artist_id=? OR lower(author_email)=?').bind(next,artist.id,email),
      // This device stays logged in; every other one has to log in again with the new address.
      env.DB.prepare('DELETE FROM artist_sessions WHERE email=? AND token_hash!=?').bind(email,await hash(cookieToken(request))),
      env.DB.prepare('UPDATE artist_sessions SET email=? WHERE email=?').bind(next,email)
    ]);
    await sendEmail(env,{to:email,...emailChangedEmail(artist.name,next)});
    return json({email:next});
  }
  if(route==='artist/export'&&request.method==='GET'){
    const subs=(await env.DB.prepare(`SELECT id,status,title,category,tags,description,ai_tools,kind,pixel_width,pixel_height,agreement_version,rights_confirmed_at,
      refusal_reason,submitted_at,decided_at,published_at FROM submissions WHERE artist_id=? OR lower(author_email)=? ORDER BY created_at`).bind(artist.id,email).all()).results;
    const {id,email:e,name,bio,website,links,public_profile,created_at}=artist;
    return new Response(JSON.stringify({exportedAt:new Date().toISOString(),account:{id,email:e,name,bio,website,links:JSON.parse(links),publicProfile:Boolean(public_profile),createdAt:created_at},submissions:subs},null,2),
      {headers:{'Content-Type':'application/json','Content-Disposition':'attachment; filename="aether-art-account.json"','Cache-Control':'no-store'}});
  }
  if(route==='artist/account'&&request.method==='DELETE'){
    const b=await body(request);
    const mine=(await env.DB.prepare("SELECT * FROM submissions WHERE (artist_id=? OR lower(author_email)=?) AND status IN ('uploading','pending','approved','published')").bind(artist.id,email).all()).results;
    for(const s of mine){
      if(s.status==='published'){if(b.takeDown===true&&s.wallpaper_id)await removeFromCatalog(env,s.wallpaper_id,{reason:'The artist closed their account.'});continue;}
      // An upload in progress can't be finished any more; the daily clean-up would only find it as 'uploading'.
      if(s.status==='uploading'&&s.upload_id)try{await env.SUBMISSIONS?.resumeMultipartUpload(uploadKey(s.id),s.upload_id).abort();}catch{}
      await env.DB.prepare(s.status==='uploading'?'DELETE FROM submissions WHERE id=?':"UPDATE submissions SET status='withdrawn',decided_at=CURRENT_TIMESTAMP WHERE id=?").bind(s.id).run();
      await env.SUBMISSIONS?.delete([fileKey(s.id),thumbKey(s.id),sceneKey(s.id)]);
    }
    if(artist.avatar)await env.SUBMISSIONS?.delete(avatarKey(artist.id,artist.avatar));
    // Submission records stay: they hold the Artist Agreement each work was sent under.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM artist_sessions WHERE email=?').bind(email),
      env.DB.prepare('DELETE FROM artist_codes WHERE email=? OR artist_id=?').bind(email,artist.id),
      env.DB.prepare('DELETE FROM artist_links WHERE email=?').bind(email),
      env.DB.prepare('DELETE FROM artists WHERE id=?').bind(artist.id)
    ]);
    return withCookie(json({deleted:true}),'',0);
  }

  const withdraw=route.match(/^artist\/submissions\/([0-9a-f-]{36})\/withdraw$/);
  if(withdraw&&request.method==='POST'){
    const row=await env.DB.prepare('SELECT id,status,title,author_name,author_email FROM submissions WHERE id=? AND (lower(author_email)=? OR artist_id=?)').bind(withdraw[1],email,artist.id).first();
    if(!row)return json({error:'Not found'},404);
    // The status decides who wins if the owner approves at the same moment; files go only after that.
    const done=row.status==='pending'?await env.DB.prepare("UPDATE submissions SET status='withdrawn',decided_at=? WHERE id=? AND status='pending'").bind(new Date().toISOString(),row.id).run():null;
    if(!done?.meta.changes)return json({error:'Only a submission that is still in review can be withdrawn.'},409);
    await env.SUBMISSIONS?.delete([fileKey(row.id),thumbKey(row.id),sceneKey(row.id)]);
    await sendEmail(env,{to:row.author_email,...templates.withdrawn(row)});
    return json({status:'withdrawn'});
  }
  // Asking for a published wallpaper to come down: the owner is told and acts within 14 days (Artist Agreement §6).
  const removal=route.match(/^artist\/submissions\/([0-9a-f-]{36})\/request-removal$/);
  if(removal&&request.method==='POST'){
    const row=await env.DB.prepare("SELECT id,title,author_name FROM submissions WHERE id=? AND (lower(author_email)=? OR artist_id=?) AND status='published'").bind(removal[1],email,artist.id).first();
    if(!row)return json({error:'Not found'},404);
    // Asked again on the same day: the owner already knows.
    if(env.ADMIN_EMAIL&&await countUp(env,`removal:${row.id}`,1,DAY))await sendEmail(env,{to:env.ADMIN_EMAIL,subject:`Removal request: “${row.title}” by ${row.author_name}`,
      text:`${row.author_name} (${email}) asked for “${row.title}” to be removed from Aether. The Artist Agreement promises removal within 14 days.\n\nTake it down in the Observatory: https://aetherart.app/admin/#review`});
    return json({requested:true});
  }
  // The artist's own preview while their work is in review (published work uses the public preview).
  const preview=route.match(/^artist\/submissions\/([0-9a-f-]{36})\/thumbnail$/);
  if(preview&&request.method==='GET'){
    const row=await env.DB.prepare("SELECT id FROM submissions WHERE id=? AND (lower(author_email)=? OR artist_id=?) AND status IN ('pending','approved')").bind(preview[1],email,artist.id).first();
    const object=row?await env.SUBMISSIONS?.get(thumbKey(row.id)):null;
    if(!object)return json({error:'Not found'},404);
    return new Response(object.body,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff'}});
  }
  return json({error:'Not found'},404);
}
