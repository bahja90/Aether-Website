// The clean wallpapers. They live in the private bucket (SUBMISSIONS, under originals/); the public
// bucket only holds copies with the watermark inside the picture. A clean file leaves here for one
// reason: the app sent the purchase that Apple signed, and this server checked it (server/apple.js).
//
//   POST /api/clean/pass           {transaction}  → {pass, expiresIn}   a pass for one hour
//   GET  /api/clean/<wallpaper id> Authorization: Bearer <pass>         the clean file
//   POST /api/apple/notifications  {signedPayload}                      Apple's messages about refunds
import {json,hash,randomHex,body,limited,countUp,rangeOf,BadRequest,DAY} from './util.js';
import {openPurchase,openSigned,appID,NotApple} from './apple.js';

export const PASS_SECONDS=3600;
// 150 a day is the whole library three times: plenty for two Macs, useless for sharing one purchase
// with a crowd. Sandbox purchases are free for every tester, so they get less, also all together.
export const DAILY={downloads:150,sandboxDownloads:60,sandboxTogether:600,passes:60};

export const originalKey=(wallpaperID,sha256)=>`originals/${wallpaperID.toLowerCase()}/${sha256}`;
export const markedKey=target=>`marked/${target}`;
export const markedCopy=(env,target)=>env.DB.prepare('SELECT * FROM marked_files WHERE target=?').bind(target).first();

const purchaseHash=(env,p)=>hash(`${env.RATE_LIMIT_SALT}:purchase:${p.environment}:${p.number}`);
const notConfirmed=()=>json({error:'This purchase could not be confirmed.'},403);
const seconds=()=>Math.floor(Date.now()/1000);

export async function cleanPass(request,env,apple){
  if(!env.RATE_LIMIT_SALT)return json({error:'Not configured'},503);
  // Before any certificate is read: checking signatures is the expensive part.
  if(!await limited(request,env,'clean-pass',10)||!await limited(request,env,'clean-pass-day',200,DAY))return json({error:'Too many requests. Try again later.'},429);
  const b=await body(request,16384);
  let purchase;
  try{purchase=await openPurchase(b.transaction,env,apple);}
  catch(error){if(error instanceof NotApple)return notConfirmed();throw error;}
  if(purchase.refunded||purchase.upgraded)return notConfirmed();
  const owner=await purchaseHash(env,purchase);
  if(!await countUp(env,`clean-passes:${owner}`,DAILY.passes,DAY))return json({error:'Too many requests. Try again tomorrow.'},429);
  const pass=randomHex(32);
  // One statement looks for a refund and writes the pass, so a refund arriving now can't be missed.
  const added=await env.DB.prepare('INSERT INTO clean_passes(token_hash,purchase,sandbox,expires) SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM refunds WHERE purchase=? AND refunded=1)')
    .bind(await hash(pass),owner,purchase.sandbox?1:0,seconds()+PASS_SECONDS,owner).run();
  if(!added.meta.changes)return notConfirmed();
  if(Math.random()<0.05)await env.DB.prepare('DELETE FROM clean_passes WHERE expires<?').bind(seconds()).run();
  return json({pass,expiresIn:PASS_SECONDS});
}

/** `catalog` returns the published wallpapers, so a wallpaper that was taken down can't be downloaded. */
export async function cleanFile(request,env,id,catalog){
  if(!env.SUBMISSIONS)return json({error:'Not configured'},503);
  if(!await limited(request,env,'clean-file',120))return json({error:'Too many requests. Try again in a minute.'},429);
  const pass=(request.headers.get('Authorization')||'').match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  const row=pass&&await env.DB.prepare('SELECT purchase,sandbox FROM clean_passes WHERE token_hash=? AND expires>? AND purchase NOT IN (SELECT purchase FROM refunds WHERE refunded=1)').bind(await hash(pass),seconds()).first();
  if(!row)return json({error:'This pass has expired.'},401);
  const clean=(await catalog()).find(w=>w.id.toLowerCase()===id.toLowerCase())?.remoteAsset?.clean;
  if(!clean||!/^[0-9a-f]{64}$/.test(clean.sha256))return json({error:'Not found'},404);
  // Every request counts, whatever part of the file it asks for, so splitting a file up gains nothing.
  if(!await countUp(env,`clean-downloads:${row.purchase}`,row.sandbox?DAILY.sandboxDownloads:DAILY.downloads,DAY)
    ||(row.sandbox&&!await countUp(env,'clean-downloads:sandbox',DAILY.sandboxTogether,DAY)))return json({error:'Today’s download limit is reached. Try again tomorrow.'},429);
  const range=rangeOf(request,clean.byteCount);
  const object=await env.SUBMISSIONS.get(originalKey(id,clean.sha256),range?{range}:{});
  if(!object||object.size!==clean.byteCount){console.error('clean file missing',id);return json({error:'Service unavailable. Please try again.'},503);}
  const headers={'Cache-Control':'private, no-store','Content-Type':'application/octet-stream','Content-Disposition':'attachment','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; sandbox",'Accept-Ranges':'bytes','Content-Length':String(range?range.length:clean.byteCount)};
  if(range)headers['Content-Range']=`bytes ${range.offset}-${range.offset+range.length-1}/${clean.byteCount}`;
  return new Response(object.body,{status:range?206:200,headers});
}

const REFUND={REFUND:1,REVOKE:1,REFUND_REVERSED:0};
/** App Store Server Notifications, version 2. Anyone can post here; only what Apple signed counts. */
export async function appleNotification(request,env,apple){
  if(!env.RATE_LIMIT_SALT)return json({error:'Not configured'},503);
  if(!await limited(request,env,'apple-notification',300))return json({error:'Too many requests'},429);
  const b=await body(request,65536);
  try{
    const message=await openSigned(b.signedPayload,apple);
    const refunded=REFUND[message.notificationType];
    if(refunded===undefined)return json({received:true});
    if(message.data?.bundleId!==appID(env))throw new NotApple('another app');
    const purchase=await openPurchase(message.data.signedTransactionInfo,env,apple), owner=await purchaseHash(env,purchase);
    await env.DB.prepare('INSERT INTO refunds(purchase,refunded,signed_at) VALUES(?,?,?) ON CONFLICT(purchase) DO UPDATE SET refunded=excluded.refunded,signed_at=excluded.signed_at WHERE excluded.signed_at>refunds.signed_at')
      .bind(owner,refunded,message.signedDate).run();
    await env.DB.prepare('DELETE FROM clean_passes WHERE purchase IN (SELECT purchase FROM refunds WHERE purchase=? AND refunded=1)').bind(owner).run();
    return json({received:true});
  }catch(error){
    if(error instanceof NotApple)throw new BadRequest('Not signed by Apple for this app.');
    throw error;
  }
}
