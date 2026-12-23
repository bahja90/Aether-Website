// The Observatory's watermarked copies. The browser (stills) or a script on the owner's Mac (videos)
// draws the mark into the picture; this stores the result, and moves wallpapers that were published
// clean before this existed over to a public marked copy and a private original, in separate steps:
//
//   1. upload the marked copy            nothing public changes
//   2. prepare   copy the original to private storage, put the marked copy next to it in public storage
//   3. switch    one change to catalog.json for everything that is prepared (backed up first)
//   4. clean-up  delete the public original, once the catalog and the private copy are both in place
//
// Admin only: community.js checks the sign-in and the origin before calling this.
import {json,body,BadRequest} from './util.js';
import {LIMITS,FORMATS,ASSET_BASE,extensionsOf,signatureMatches,partCount,sceneKey,copyObject,readCatalog,updateCatalog,validateEntry,slug} from './submissions.js';
import {originalKey,markedKey,markedCopy} from './originals.js';

const fail=message=>{throw new BadRequest(message);};
const uploadKey=target=>`${markedKey(target)}/upload`;
const keyOf=address=>decodeURIComponent(new URL(address).pathname.slice(1));
const now=()=>new Date().toISOString().replace('T',' ').slice(0,19);
const find=(catalog,id)=>catalog.wallpapers.find(w=>typeof w.id==='string'&&w.id.toLowerCase()===id.toLowerCase());

/** What gets marked: its kind and the fingerprint of the clean file, worked out here, never sent in. */
async function subject(env,type,id){
  if(type==='submission'){
    const row=await env.DB.prepare("SELECT * FROM submissions WHERE id=? AND status IN ('pending','approved')").bind(id).first();
    if(!row)return null;
    const scene=row.extension==='aetherscene'?JSON.parse(await (await env.SUBMISSIONS.get(sceneKey(id)))?.text()||'null'):null;
    return {kind:row.kind,sha256:scene?scene.media.sha256:row.sha256};
  }
  const entry=find((await readCatalog(env)).catalog,id);
  return entry?{kind:entry.kind,sha256:entry.remoteAsset.sha256,entry}:null;
}
function described(b,about){
  if(!Number.isInteger(b.byteCount)||b.byteCount<1||b.byteCount>LIMITS.maxBytes)fail('The file must be 2 GB or smaller.');
  if(!/^[0-9a-f]{64}$/.test(b.sha256||''))fail('The file fingerprint is missing.');
  if(!extensionsOf(about.kind).includes(b.extension))fail(about.kind==='Static'?'Choose a picture.':'Choose an MP4, MOV or M4V video.');
  if(b.sha256===about.sha256)fail('This is the clean original, not a watermarked copy.');
}

async function prepare(env,id){
  const {catalog}=await readCatalog(env), entry=find(catalog,id), target=`catalog/${id}`, marked=await markedCopy(env,target);
  if(!entry)return null;
  if(entry.remoteAsset.clean)fail('This wallpaper is already protected.');
  if(!marked||marked.original_sha256!==entry.remoteAsset.sha256)fail('Make the watermarked copy first.');
  const original=keyOf(entry.remoteAsset.url), folder=original.startsWith('community/')?'community':'marked';
  const publicKey=`${folder}/${slug(entry.title)}-${id.slice(0,8)}-${marked.sha256.slice(0,8)}.${marked.extension}`;
  // R2 compares both files with their SHA-256 while copying.
  await copyObject(env.CATALOG,original,env.SUBMISSIONS,originalKey(id,entry.remoteAsset.sha256),{sha256:entry.remoteAsset.sha256});
  await copyObject(env.SUBMISSIONS,markedKey(target),env.CATALOG,publicKey,{sha256:marked.sha256});
  await env.DB.prepare('UPDATE marked_files SET prepared_at=?,public_key=?,original_public_key=? WHERE target=? AND sha256=?').bind(now(),publicKey,original,target,marked.sha256).run();
  return {prepared:entry.id};
}

async function switchOver(env){
  const ready=new Map((await env.DB.prepare("SELECT * FROM marked_files WHERE target LIKE 'catalog/%' AND prepared_at IS NOT NULL").all()).results.map(m=>[m.target.slice(8),m]));
  const result=await updateCatalog(env,catalog=>{
    const switched=[];
    catalog.wallpapers=catalog.wallpapers.map(w=>{
      const m=ready.get(String(w.id).toLowerCase()), a=w.remoteAsset;
      if(!m||!a||a.clean||a.sha256!==m.original_sha256)return w;
      const changed={...w,remoteAsset:{...a,url:`${ASSET_BASE}/${m.public_key}`,sha256:m.sha256,byteCount:m.byte_count,
        clean:{sha256:a.sha256,byteCount:a.byteCount,extension:m.original_public_key.split('.').pop().toLowerCase()}}};
      if(!validateEntry(changed))fail(`“${w.title}” did not pass the catalog check, so nothing was changed.`);
      switched.push(w.id);return changed;
    });
    return switched.length?switched:null;
  });
  return {switched:result?.length||0};
}

async function removePublicOriginal(env,id){
  const {catalog}=await readCatalog(env), entry=find(catalog,id), marked=await markedCopy(env,`catalog/${id}`);
  if(!entry)return null;
  const clean=entry.remoteAsset.clean;
  if(!clean||!marked?.original_public_key||marked.original_sha256!==clean.sha256)fail('This wallpaper has not been switched over yet.');
  const kept=await env.SUBMISSIONS.get(originalKey(id,clean.sha256),{range:{offset:0,length:16}});
  if(!kept||kept.size!==clean.byteCount)fail('The private original is missing, so the public file was kept.');
  if(catalog.wallpapers.some(w=>[w.remoteAsset?.url,w.remoteAsset?.thumbnailURL].some(u=>u&&keyOf(u)===marked.original_public_key)))fail('The catalog still uses this file.');
  await env.CATALOG.delete(marked.original_public_key);
  await env.SUBMISSIONS.delete(markedKey(`catalog/${id}`));
  await env.DB.prepare('UPDATE marked_files SET original_removed_at=? WHERE target=?').bind(now(),`catalog/${id}`).run();
  return {removed:marked.original_public_key};
}

/** Where every catalog wallpaper stands: open (clean file public), marked, prepared, protected, done. */
async function overview(env){
  const {catalog}=await readCatalog(env);
  const files=new Map((await env.DB.prepare("SELECT * FROM marked_files WHERE target LIKE 'catalog/%'").all()).results.map(m=>[m.target.slice(8),m]));
  return {wallpapers:catalog.wallpapers.map(w=>{
    const m=files.get(w.id.toLowerCase()), a=w.remoteAsset, current=m&&m.original_sha256===(a.clean||a).sha256?m:null;
    return {id:w.id,title:w.title,kind:w.kind,extension:a.clean?.extension||keyOf(a.url).split('.').pop().toLowerCase(),
      state:a.clean?(current?.original_public_key&&!current.original_removed_at?'protected':'done'):current?(current.prepared_at?'prepared':'marked'):'open'};
  })};
}

export async function adminMarked(request,env,route,url){
  if(!env.SUBMISSIONS||!env.CATALOG)return json({error:'Storage is not connected.'},503);
  try{
    if(route==='admin/marked'&&request.method==='GET')return json(await overview(env));
    if(route==='admin/marked/switch'&&request.method==='POST')return json(await switchOver(env));
    const m=route.match(/^admin\/marked\/(submission|catalog)\/([A-Za-z0-9-]{1,80})(?:\/(original|part|complete|prepare|clean-up))?$/);
    if(!m)return json({error:'Not found'},404);
    const [,type,given,action]=m, id=given.toLowerCase(), target=`${type}/${id}`;
    if(type==='catalog'&&request.method==='POST'&&(action==='prepare'||action==='clean-up')){
      const result=await (action==='prepare'?prepare:removePublicOriginal)(env,id);
      return result?json(result):json({error:'This wallpaper is not in the catalog.'},404);
    }
    const about=await subject(env,type,id);
    if(!about)return json({error:'Not found'},404);
    if(type==='catalog'&&about.entry.remoteAsset.clean)fail('This wallpaper is already protected.');
    if(type==='catalog'&&action==='original'&&request.method==='GET'){
      const key=keyOf(about.entry.remoteAsset.url), object=await env.CATALOG.get(key);
      if(!object)return json({error:'File not found'},404);
      return new Response(object.body,{headers:{'Content-Type':FORMATS[key.split('.').pop().toLowerCase()]?.type||'application/octet-stream','Cache-Control':'private, no-store',
        'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
    }
    if(request.method==='POST'&&!action){
      const b=await body(request);described(b,about);
      const upload=await env.SUBMISSIONS.createMultipartUpload(uploadKey(target),{httpMetadata:{contentType:FORMATS[b.extension].type}});
      return json({uploadId:upload.uploadId,partSize:LIMITS.partSize,parts:partCount(b.byteCount)},201);
    }
    if(request.method==='PUT'&&action==='part'){
      const n=Number(url.searchParams.get('part')), uploadId=url.searchParams.get('upload')||'';
      if(!Number.isInteger(n)||n<1||n>partCount(LIMITS.maxBytes)||!uploadId||!request.body||!(Number(request.headers.get('content-length'))<=LIMITS.partSize))fail('Invalid file part.');
      const part=await env.SUBMISSIONS.resumeMultipartUpload(uploadKey(target),uploadId).uploadPart(n,request.body);
      return json({partNumber:part.partNumber,etag:part.etag});
    }
    if(request.method==='POST'&&action==='complete'){
      const b=await body(request,16384);described(b,about);
      if(typeof b.uploadId!=='string'||!Array.isArray(b.parts)||b.parts.length!==partCount(b.byteCount)||!b.parts.every((p,i)=>p?.partNumber===i+1&&typeof p.etag==='string'))fail('The upload is not complete yet.');
      await env.SUBMISSIONS.resumeMultipartUpload(uploadKey(target),b.uploadId).complete(b.parts.map(p=>({partNumber:p.partNumber,etag:p.etag})));
      try{
        // Checked before it takes the place of an earlier copy; R2 compares the SHA-256 while copying.
        const head=await env.SUBMISSIONS.get(uploadKey(target),{range:{offset:0,length:16}});
        if(head.size!==b.byteCount||!signatureMatches(b.extension,new Uint8Array(await head.arrayBuffer())))fail('The file does not look like a valid picture or video.');
        try{await copyObject(env.SUBMISSIONS,uploadKey(target),env.SUBMISSIONS,markedKey(target),{sha256:b.sha256});}
        catch{fail('The file was damaged during upload. Please try again.');}
      }finally{await env.SUBMISSIONS.delete(uploadKey(target));}
      await env.DB.prepare(`INSERT INTO marked_files(target,extension,byte_count,sha256,original_sha256) VALUES(?,?,?,?,?) ON CONFLICT(target) DO UPDATE SET extension=excluded.extension,
        byte_count=excluded.byte_count,sha256=excluded.sha256,original_sha256=excluded.original_sha256,original_public_key='',public_key='',prepared_at=NULL,original_removed_at=NULL,created_at=CURRENT_TIMESTAMP`)
        .bind(target,b.extension,b.byteCount,b.sha256,about.sha256).run();
      return json({marked:true});
    }
    return json({error:'Not found'},404);
  }catch(error){
    if(error instanceof BadRequest)return json({error:error.message},400);
    console.error(route,error);
    return json({error:error.message||'This step failed.'},500);
  }
}
