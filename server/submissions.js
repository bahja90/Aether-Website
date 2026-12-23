// Artist submissions: upload → pending review → approve (publish to the catalog) or refuse (with reason).
// Bindings: DB (D1), SUBMISSIONS (private R2 bucket), CATALOG (public R2 bucket aether-storage).
import {json,hash,randomHex,limited,visitor,body,readBytes,plainText,hasLink,rangeOf,BadRequest,DAY} from './util.js';
import {sendEmail,templates} from './email.js';
import {sessionArtist} from './artist-portal.js';
import {originalKey,markedKey,markedCopy} from './originals.js';

// The categories artists choose from are the app's sidebar categories, in the app's order: Aether's
// WallpaperCategory.browsingCategories with their browsingTitle (Sources/Aether/Models/Wallpaper.swift),
// without Unspecified. `value` is the catalog category the app files the wallpaper under; `title` is what the app shows.
export const CATEGORY_GROUPS=[{value:'Abstract',title:'Art & Design'},{value:'Animal',title:'Animals'},{value:'Anime',title:'Anime & Animation'},{value:'Girls',title:'Characters'},{value:'Fantasy',title:'Fantasy'},{value:'Game',title:'Gaming'},{value:'Memes',title:'Humor'},{value:'Television',title:'Movies & TV'},{value:'Music',title:'Music'},{value:'Nature',title:'Nature'},{value:'Sci-Fi',title:'Sci-Fi & Technology'},{value:'Sports',title:'Sports'},{value:'Vehicle',title:'Vehicles'}];
export const CATEGORIES=CATEGORY_GROUPS.map(g=>g.value);
export const categoryTitle=value=>CATEGORY_GROUPS.find(g=>g.value===value)?.title||value;
export const FORMATS={
  png:{kind:'Static',type:'image/png'},jpg:{kind:'Static',type:'image/jpeg'},jpeg:{kind:'Static',type:'image/jpeg'},
  heic:{kind:'Static',type:'image/heic'},webp:{kind:'Static',type:'image/webp'},
  mp4:{kind:'Animated',type:'video/mp4'},mov:{kind:'Animated',type:'video/quicktime'},m4v:{kind:'Animated',type:'video/x-m4v'},
  // An Aether scene package (app 0.61+): one picture or video plus effect and clock settings, never code.
  aetherscene:{kind:'Scene',type:'application/octet-stream'}
};
// Effects every app version from 0.61 understands. Catalog entries carry them under the `scene` key,
// which older apps ignore; 0.61+ also skips unknown effects instead of rejecting the catalog.
export const SCENE_EFFECTS=['Fog','Embers','Snow','Rain','Floating Dust','Fireflies','Light Rays','Water Ripple','Heat Shimmer','Gentle Sway','Lightning','Colour Pulse','Soft Bloom','Vignette','Sound Visualiser'];
// App 0.63.3+: a mask is a 32 × 18 grid of bytes (base64), and an artist slider names one setting.
export const MASK_CELLS=32*18;
const SLIDER_SETTINGS=['Strength','Speed'];
// A Scene's optional preview clip: a few seconds of MP4/MOV, recorded by the app when exporting.
export const CLIP={extensions:['mp4','mov','m4v'],maxBytes:40*1024*1024};
const CLOCK={styles:['Thin','Bold Aurora','Rounded','Editorial'],placements:['Top','Center','Bottom Left','Bottom Right','Top Left','Top Right'],
  colors:['White','Warm White','Aurora','Sunset','Ice','Gold','Dark Ink']};
const SCENE_MAGIC='AETHERSCENE1';
// Up to 2 GB (owner's decision, 5 December 2026): Aether 0.56 and later accept 2 GiB catalog assets
// (RemoteWallpaperCatalog.maximumAssetBytes). 2,000 MiB stays just below that.
// The Artist Agreement (dist/artist-agreement.html) the form asks artists to accept. Bump both together.
export const AGREEMENT_VERSION='2026-12-23';
export const LIMITS={minLong:3840,minShort:2160,maxBytes:2000*1024*1024,partSize:50*1024*1024,appMaxBytes:2*1024*1024*1024,maxThumbnail:2*1024*1024,stagingBytes:3*1024*1024*1024,openSubmissions:100,perDay:5,catalogEntries:1000,batch:10};
// 0.54 trusts only r2.dev for assets; keep new entries there until 0.54 is retired (Packaging/R2_CATALOG.md in the app repo).
export const ASSET_BASE='https://pub-d4eb33962237430cb93ba7ef5996bdda.r2.dev';
const CATALOG_KEY='catalog.json';

const clean=(v,max)=>typeof v==='string'?v.trim().replace(/\s+/g,' ').slice(0,max+1):'';
const fail=message=>{throw new BadRequest(message);};
// Focus point (0.64.3): where the subject sits, 0…1 from the top-left. Missing or null means "not
// marked" (the app keeps the centre). Anything else must be two finite numbers from 0 to 1, because
// the app decodes the whole catalog at once and one malformed entry would hide every wallpaper.
export function cleanFocus(p){
  if(p===undefined||p===null)return null;
  const ok=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1;
  if(typeof p!=='object'||!ok(p.x)||!ok(p.y))fail('The subject position is invalid. Reset it and mark it again.');
  return {x:Math.round(p.x*1000)/1000,y:Math.round(p.y*1000)/1000};
}
const validFocus=p=>p===undefined||(p!==null&&typeof p==='object'&&Object.keys(p).length===2&&['x','y'].every(k=>typeof p[k]==='number'&&Number.isFinite(p[k])&&p[k]>=0&&p[k]<=1));

export function validateMetadata(b){
  const author_name=clean(b.authorName,100), title=clean(b.title,100), author_email=clean(b.authorEmail,254).toLowerCase();
  const description=typeof b.description==='string'?b.description.trim().slice(0,1001):'';
  const author_url=clean(b.authorURL||'',200);
  if(author_name.length<2||author_name.length>100||!plainText(author_name))fail('Enter your name (2–100 characters).');
  if(author_email.length>254||!/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(author_email))fail('Enter a valid email address.');
  if(author_url){let u;try{u=new URL(author_url);}catch{fail('Enter a full website link starting with https://, or leave it empty.');}
    if(u.protocol!=='https:'||u.username||u.password)fail('Enter a full website link starting with https://, or leave it empty.');}
  if(title.length<2||title.length>100||!plainText(title))fail('Enter a wallpaper title (2–100 characters).');
  if(hasLink(author_name)||hasLink(title))fail('Names and titles can’t contain web addresses. There is a separate field for your website.');
  if(!CATEGORIES.includes(b.category))fail('Choose a category.');
  if(!Array.isArray(b.tags)||b.tags.length>5)fail('Use up to 5 tags.');
  const seen=new Set(), tags=b.tags.map(t=>clean(t,40)).filter(t=>t&&!seen.has(t.toLowerCase())&&seen.add(t.toLowerCase()));
  if(tags.some(t=>t.length>40||!plainText(t)))fail('Each tag can have up to 40 characters.');
  if(description.length>1000)fail('The description can have up to 1,000 characters.');
  const extension=String(b.extension||'').toLowerCase(), format=FORMATS[extension];
  if(!format)fail('Use a PNG, JPEG, HEIC or WebP image, an MP4, MOV or M4V video, or an Aether scene.');
  const kind=format.kind==='Scene'?b.sceneKind:format.kind;
  if(!['Static','Animated'].includes(kind))fail('This scene does not say whether it holds a picture or a video. Export it again from Aether.');
  if(!Number.isInteger(b.byteCount)||b.byteCount<1||b.byteCount>LIMITS.maxBytes)fail('The file must be 2 GB or smaller.');
  if(typeof b.sha256!=='string'||!/^[0-9a-f]{64}$/.test(b.sha256))fail('The file fingerprint is missing. Reload the page and try again.');
  const w=b.pixelWidth,h=b.pixelHeight;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>16384||h>16384)fail('Could not read the image size.');
  // Owner rule (Dec 2026): community wallpapers are 4K or higher, landscape or portrait.
  if(Math.max(w,h)<LIMITS.minLong||Math.min(w,h)<LIMITS.minShort)fail(`This file is ${w} × ${h}. Wallpapers must be at least 3840 × 2160 (4K).`);
  const p=b.palette||{};
  if(!['primary','secondary','accent'].every(k=>/^[0-9A-F]{6}$/i.test(p[k]||'')))fail('Could not read the colours of the file.');
  if(!['no','yes'].includes(b.aiTools))fail('Tell us whether AI tools were used.');
  if(b.rights!==true)fail('Confirm that you made this work and may share it.');
  if(b.agreement!==AGREEMENT_VERSION)fail('The Artist Agreement has changed. Reload the page, read it and tick the box again.');
  const focus=cleanFocus(b.focusPoint);
  return {author_name,author_email,author_url,title,category:b.category,tags,description,ai_tools:b.aiTools,kind,extension,
    content_type:format.type,byte_count:b.byteCount,sha256:b.sha256,pixel_width:w,pixel_height:h,
    palette:{primary:p.primary.toUpperCase(),secondary:p.secondary.toUpperCase(),accent:p.accent.toUpperCase()},
    focus_x:focus?focus.x:null,focus_y:focus?focus.y:null};
}

// Magic-byte check on the stored file, so a renamed file cannot pass as an image or video.
export function signatureMatches(extension,bytes){
  const ascii=(from,to)=>String.fromCharCode(...bytes.slice(from,to));
  switch(extension){
    case 'png':return bytes[0]===0x89&&ascii(1,4)==='PNG';
    case 'jpg':case 'jpeg':return bytes[0]===0xFF&&bytes[1]===0xD8&&bytes[2]===0xFF;
    case 'webp':return ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP';
    case 'heic':return ascii(4,8)==='ftyp';
    case 'aetherscene':return bytes.length>=12&&ascii(0,12)===SCENE_MAGIC;
    default:return ['ftyp','moov','wide','mdat','free','skip'].includes(ascii(4,8));
  }
}

export const fileKey=id=>`submissions/${id}/original`, thumbKey=id=>`submissions/${id}/preview.jpg`, uploadKey=id=>`submissions/${id}/upload`;
export const sceneKey=id=>`submissions/${id}/scene.json`;
/** Everything stored for a submission that was finished uploading. */
export const stagedKeys=id=>[fileKey(id),thumbKey(id),sceneKey(id),markedKey(`submission/${id}`)];

const clamp=(v,lo,hi,d)=>typeof v==='number'&&Number.isFinite(v)?Math.min(hi,Math.max(lo,v)):d;
const UUID=/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;
// A mask survives only with exactly 32 × 18 cells; anything else means "everywhere".
export function cleanMask(mask){
  if(!mask||typeof mask.values!=='string'||mask.values.length>2048||!/^[A-Za-z0-9+/]*={0,2}$/.test(mask.values))return null;
  let bytes;try{bytes=atob(mask.values);}catch{return null;}
  return bytes.length===MASK_CELLS?{values:mask.values}:null;
}
// An artist slider keeps a short one-line label (no control characters) and a known setting.
export function cleanSlider(control){
  if(!control||typeof control!=='object'||!SLIDER_SETTINGS.includes(control.setting))return null;
  const label=typeof control.label==='string'?control.label.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,32):'';
  return {label,setting:control.setting};
}
// Only known settings survive, with safe values; anything else in the package is dropped.
export function sanitizeScene(manifest){
  const layers=(Array.isArray(manifest.layers)?manifest.layers:[]).filter(l=>l&&SCENE_EFFECTS.includes(l.kind)).slice(0,4)
    .map(l=>{
      const layer={id:UUID.test(l.id||'')?l.id.toUpperCase():crypto.randomUUID().toUpperCase(),kind:l.kind,isEnabled:l.isEnabled!==false,
        intensity:clamp(l.intensity,0,1,0.6),speed:clamp(l.speed,0.1,3,1),reactsToAudio:false};
      const mask=cleanMask(l.mask);
      if(mask)layer.mask=mask;
      const control=cleanSlider(l.artistControl);
      if(control)layer.artistControl=control;
      return layer;
    });
  const c=manifest.clock;let clock=null;
  if(c&&typeof c==='object'){
    clock={isEnabled:true,style:CLOCK.styles.includes(c.style)?c.style:'Thin',placement:CLOCK.placements.includes(c.placement)?c.placement:'Top',
      size:clamp(c.size,0.5,2,1),showsSeconds:c.showsSeconds===true,showsDate:c.showsDate!==false,behindSubject:c.behindSubject!==false,
      showsGreeting:c.showsGreeting===true,greetingName:''};
    if(CLOCK.colors.includes(c.color))clock.color=c.color;
  }
  return {layers,...(clock?{clock}:{})};
}

// Reads and checks a stored scene package: header, manifest, file list, sizes and the media's own
// magic bytes. Returns where the picture or video sits inside the package.
export function parseSceneManifest(json,totalBytes,expectedKind,manifestBytes=new TextEncoder().encode(json).length){
  let m;try{m=JSON.parse(json);}catch{fail('The scene settings are damaged.');}
  if(!m||m.format!==1)fail('This scene was made by a newer version of Aether.');
  if(!Array.isArray(m.files)||m.files.length<1||m.files.length>3)fail('The scene has an unexpected file list.');
  const headerBytes=16+manifestBytes;
  let offset=headerBytes, media=null, clip=null;
  for(const f of m.files){
    if(!f||!/^[A-Za-z0-9._-]{1,80}$/.test(f.name||'')||/^[.-]|[.-]$/.test(f.name)||!Number.isInteger(f.byteCount)||f.byteCount<1||!/^[0-9a-f]{64}$/.test(f.sha256||''))
      fail('The scene has an unexpected file list.');
    const ext=f.name.split('.').pop().toLowerCase();
    if(f.role==='media'){
      if(media||!FORMATS[ext]||FORMATS[ext].kind==='Scene')fail('A scene must hold exactly one picture or video.');
      if(FORMATS[ext].kind!==expectedKind||m.kind!==expectedKind)fail('The scene’s picture or video does not match its settings.');
      media={offset,length:f.byteCount,extension:ext,sha256:f.sha256,contentType:FORMATS[ext].type};
    }else if(f.role==='clip'){
      if(clip||!CLIP.extensions.includes(ext))fail('The scene contains a file that is not allowed.');
      if(f.byteCount>CLIP.maxBytes)fail('The preview clip in this scene is too large.');
      clip={offset,length:f.byteCount,extension:ext};
    }else if(f.role!=='preview'||!['jpg','jpeg','png'].includes(ext))fail('The scene contains a file that is not allowed.');
    offset+=f.byteCount;
  }
  if(!media)fail('A scene must hold exactly one picture or video.');
  if(offset!==totalBytes)fail('The scene file is incomplete.');
  if(media.length>LIMITS.appMaxBytes)fail('The picture or video in this scene is too large.');
  return {media,...(clip?{clip}:{}),scene:sanitizeScene(m)};
}

async function checkStoredScene(env,id,row){
  const head=await env.SUBMISSIONS.get(fileKey(id),{range:{offset:0,length:16}});
  const bytes=new Uint8Array(await head.arrayBuffer());
  const length=((bytes[12]<<24)|(bytes[13]<<16)|(bytes[14]<<8)|bytes[15])>>>0;
  if(length<2||length>256*1024||16+length>row.byte_count)fail('The scene settings are damaged.');
  const json=await (await env.SUBMISSIONS.get(fileKey(id),{range:{offset:16,length}})).text();
  const parsed=parseSceneManifest(json,row.byte_count,row.kind,length);
  const magic=await env.SUBMISSIONS.get(fileKey(id),{range:{offset:parsed.media.offset,length:16}});
  if(!signatureMatches(parsed.media.extension,new Uint8Array(await magic.arrayBuffer())))fail('The picture or video inside the scene is not valid.');
  if(parsed.clip){
    const clipHead=await env.SUBMISSIONS.get(fileKey(id),{range:{offset:parsed.clip.offset,length:16}});
    // A clip that isn't a real video is left out; the scene itself is still accepted.
    if(!signatureMatches(parsed.clip.extension,new Uint8Array(await clipHead.arrayBuffer())))delete parsed.clip;
  }
  await env.SUBMISSIONS.put(sceneKey(id),JSON.stringify(parsed),{httpMetadata:{contentType:'application/json'}});
  return parsed;
}
async function storedScene(env,id){
  const object=await env.SUBMISSIONS.get(sceneKey(id));
  return object?JSON.parse(await object.text()):null;
}
export const partCount=bytes=>Math.ceil(bytes/LIMITS.partSize);
const partLength=(bytes,n)=>n<partCount(bytes)?LIMITS.partSize:bytes-(partCount(bytes)-1)*LIMITS.partSize;
const now=()=>new Date().toISOString().replace('T',' ').slice(0,19);
const sameOrigin=(request,url)=>request.headers.get('origin')===url.origin;

async function cleanupAbandoned(env){
  const old=await env.DB.prepare("SELECT id,upload_id FROM submissions WHERE status='uploading' AND created_at < datetime('now','-1 day') LIMIT 10").all();
  for(const {id,upload_id} of old.results){
    if(upload_id)try{await env.SUBMISSIONS.resumeMultipartUpload(uploadKey(id),upload_id).abort();}catch{}
    await env.SUBMISSIONS.delete([fileKey(id),thumbKey(id),uploadKey(id),sceneKey(id)]);
    await env.DB.prepare("DELETE FROM submissions WHERE id=? AND status='uploading'").bind(id).run();
  }
}

async function authorized(request,env,id){
  const token=request.headers.get('X-Upload-Token')||'';
  if(!/^[0-9a-f]{64}$/.test(token))return null;
  const row=await env.DB.prepare('SELECT * FROM submissions WHERE id=?').bind(id).first();
  return row&&row.status==='uploading'&&row.upload_token_hash===await hash(token)?row:null;
}

// The old open form (name and email typed in) can be switched off in the Observatory; artists then
// submit from their account. Settings row 'open_form'; missing means on.
export const openFormOn=async env=>(await env.DB.prepare("SELECT value FROM settings WHERE key='open_form'").first())?.value!=='off';

// What the review queue really holds: finished uploads in full, unfinished ones only as far as they
// arrived. Announcing a large file and never sending it takes up nothing.
const received=`CASE WHEN status='uploading' THEN MIN(byte_count,json_array_length(parts)*?) ELSE byte_count END`;
const staged=(env,except='')=>env.DB.prepare(`SELECT COUNT(*) n,COALESCE(SUM(${received}),0) bytes FROM submissions
  WHERE id!=? AND (status IN ('pending','approved') OR (status='uploading' AND (parts!='[]' OR created_at>datetime('now','-1 hour'))))`).bind(LIMITS.partSize,except).first();
const latestParts=json=>[...new Map(JSON.parse(json).map(p=>[p.partNumber,p])).values()].sort((x,y)=>x.partNumber-y.partNumber);

export async function publicSubmissions(request,env,route,url){
  if(route==='submissions/status'&&request.method==='GET'){
    const artist=await sessionArtist(request,env);
    return json({open:Boolean(env.SUBMISSIONS),openForm:await openFormOn(env),signedIn:Boolean(artist),needsProfile:Boolean(artist&&!artist.name)});
  }
  if(!env.SUBMISSIONS)return json({error:'Submissions are not open yet.'},503);
  if(!sameOrigin(request,url))return json({error:'Invalid origin'},403);
  // A 2 GB file is 40 parts, so parts have their own, higher limit.
  const sendingPart=request.method==='PUT'&&route.endsWith('/file');
  if(!await limited(request,env,sendingPart?'upload-part':'submit',sendingPart?150:20))return json({error:'Too many requests. Try again in a minute.'},429);
  if(request.method==='POST'&&route==='submissions'){
    const b=await body(request,8192), artist=await sessionArtist(request,env);
    if(artist){
      // From the artist's account: name, email and website come from their profile.
      if(artist.status==='blocked')return json({error:'This account can’t send new work. Write to contact@aetherart.app if you think this is a mistake.'},403);
      if(!artist.name)return json({error:'Add your artist name on your profile first.'},400);
      Object.assign(b,{authorName:artist.name,authorEmail:artist.email,authorURL:artist.website||''});
    }else if(!await openFormOn(env))return json({error:'Log in to your artist account to send work.'},401);
    const meta=validateMetadata(b);
    if(!artist&&(await env.DB.prepare('SELECT status FROM artists WHERE email=?').bind(meta.author_email).first())?.status==='blocked')
      return json({error:'We can’t accept work from this address. Write to contact@aetherart.app if you think this is a mistake.'},403);
    const ipHash=await hash(`${env.RATE_LIMIT_SALT}:submitter:${visitor(request)}`);
    await cleanupAbandoned(env);
    const today=await env.DB.prepare("SELECT COUNT(*) n FROM submissions WHERE (ip_hash=? OR (artist_id!='' AND artist_id=?)) AND created_at > datetime('now','-1 day')").bind(ipHash,artist?.id||'').first();
    if(today.n>=LIMITS.perDay)return json({error:'You have reached today’s submission limit. Please try again tomorrow.'},429);
    const open=await staged(env);
    if(open.n>=LIMITS.openSubmissions||open.bytes+meta.byte_count>LIMITS.stagingBytes)
      return json({error:'The review queue is full right now. Please try again in a few days.'},503);
    const id=crypto.randomUUID(), token=randomHex(32);
    // One statement checks the daily limit and adds the row, so requests sent together can't all pass.
    const added=await env.DB.prepare(`INSERT INTO submissions(id,author_name,author_email,author_url,title,category,tags,description,ai_tools,kind,extension,content_type,byte_count,sha256,pixel_width,pixel_height,palette,upload_token_hash,rights_confirmed_at,ip_hash,focus_x,focus_y,agreement_version,artist_id)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
      WHERE (SELECT COUNT(*) FROM submissions WHERE ip_hash=? AND created_at > datetime('now','-1 day'))<?`).bind(id,meta.author_name,meta.author_email,meta.author_url,meta.title,meta.category,JSON.stringify(meta.tags),meta.description,meta.ai_tools,
      meta.kind,meta.extension,meta.content_type,meta.byte_count,meta.sha256,meta.pixel_width,meta.pixel_height,JSON.stringify(meta.palette),await hash(token),now(),ipHash,meta.focus_x,meta.focus_y,AGREEMENT_VERSION,
      // Only work sent while logged in belongs to an account: the quick form's email address is unproven.
      artist?.id||'',ipHash,LIMITS.perDay).run();
    if(!added.meta.changes)return json({error:'You have reached today’s submission limit. Please try again tomorrow.'},429);
    const upload=await env.SUBMISSIONS.createMultipartUpload(uploadKey(id),{httpMetadata:{contentType:meta.content_type}});
    await env.DB.prepare('UPDATE submissions SET upload_id=? WHERE id=?').bind(upload.uploadId,id).run();
    return json({id,token,partSize:LIMITS.partSize,parts:partCount(meta.byte_count)},201);
  }
  const match=route.match(/^submissions\/([0-9a-f-]{36})\/(file|thumbnail|complete)$/);
  if(!match)return json({error:'Not found'},404);
  const [,id,action]=match, row=await authorized(request,env,id);
  if(!row)return json({error:'This upload has expired. Reload the page and start again.'},403);
  if(request.method==='PUT'&&action==='file'){
    const n=Number(url.searchParams.get('part')), total=partCount(row.byte_count);
    if(!Number.isInteger(n)||n<1||n>total)return json({error:'Invalid file part.'},400);
    if(Number(request.headers.get('content-length'))!==partLength(row.byte_count,n)||!request.body)return json({error:'The file part has the wrong size.'},400);
    if(JSON.parse(row.parts).length>=total*4)return json({error:'This upload was retried too often. Reload the page and start again.'},429);
    const mine=Math.min(row.byte_count,new Set([...latestParts(row.parts).map(p=>p.partNumber),n]).size*LIMITS.partSize);
    if((await staged(env,id)).bytes+mine>LIMITS.stagingBytes)return json({error:'The review queue is full right now. Please try again in a few days.'},503);
    const part=await env.SUBMISSIONS.resumeMultipartUpload(uploadKey(id),row.upload_id).uploadPart(n,request.body);
    // Added in the database itself, so two parts arriving together are both kept. The latest copy of a part wins.
    await env.DB.prepare("UPDATE submissions SET parts=json_insert(parts,'$[#]',json(?)) WHERE id=?").bind(JSON.stringify({partNumber:part.partNumber,etag:part.etag}),id).run();
    return json({received:n,of:total});
  }
  if(request.method==='PUT'&&action==='thumbnail'){
    const bytes=await readBytes(request,LIMITS.maxThumbnail).catch(()=>new Uint8Array());
    if(bytes.length<100||!signatureMatches('jpg',bytes))return json({error:'The preview image is invalid.'},400);
    await env.SUBMISSIONS.put(thumbKey(id),bytes,{httpMetadata:{contentType:'image/jpeg'}});
    await env.DB.prepare('UPDATE submissions SET thumbnail_received=1 WHERE id=?').bind(id).run();
    return json({received:true});
  }
  if(request.method==='POST'&&action==='complete'){
    const parts=latestParts(row.parts);
    if(!row.thumbnail_received||parts.length!==partCount(row.byte_count))return json({error:'The upload is not complete yet.'},400);
    // Using up the token first means a second "complete" sent at the same moment can't disturb this one.
    const claimed=await env.DB.prepare("UPDATE submissions SET upload_token_hash='' WHERE id=? AND status='uploading' AND upload_token_hash=?").bind(id,row.upload_token_hash).run();
    if(!claimed.meta.changes)return json({error:'This upload is already being finished.'},403);
    const discard=async message=>{
      await env.SUBMISSIONS.delete([fileKey(id),thumbKey(id),uploadKey(id),sceneKey(id)]);
      await env.DB.prepare('DELETE FROM submissions WHERE id=?').bind(id).run();
      return json({error:message},400);
    };
    try{await env.SUBMISSIONS.resumeMultipartUpload(uploadKey(id),row.upload_id).complete(parts);}
    catch{return discard('The upload could not be assembled. Please try again.');}
    // R2 checks the whole file against the author's SHA-256 while copying it (no Worker CPU used).
    try{const assembled=await env.SUBMISSIONS.get(uploadKey(id));
      await env.SUBMISSIONS.put(fileKey(id),assembled.body,{sha256:row.sha256,httpMetadata:{contentType:row.content_type}});}
    catch{return discard('The file was damaged during upload. Please try again.');}
    await env.SUBMISSIONS.delete(uploadKey(id));
    const head=await env.SUBMISSIONS.get(fileKey(id),{range:{offset:0,length:16}});
    const bytes=head?new Uint8Array(await head.arrayBuffer()):new Uint8Array();
    if(!head||head.size!==row.byte_count||!signatureMatches(row.extension,bytes))return discard('The file does not look like a valid image or video.');
    if(row.extension==='aetherscene'){
      try{await checkStoredScene(env,id,row);}
      catch(error){return discard(error instanceof BadRequest?error.message:'The scene could not be checked. Please export it again.');}
    }
    // Fails if the artist closed their account, or was blocked, while the file was on its way.
    const kept=await env.DB.prepare("UPDATE submissions SET status='pending',file_received=1,submitted_at=? WHERE id=? AND status='uploading' AND (artist_id='' OR artist_id IN (SELECT id FROM artists WHERE status='active'))").bind(now(),id).run();
    if(!kept.meta.changes)return discard('This upload has expired. Reload the page and start again.');
    const received=await sendEmail(env,{to:row.author_email,...(row.artist_id?templates.received(row):templates.receivedUnverified(row))});
    await env.DB.prepare('UPDATE submissions SET received_email=? WHERE id=?').bind(received,id).run();
    if(env.ADMIN_EMAIL)await sendEmail(env,{to:env.ADMIN_EMAIL,...templates.adminNotice(row)});
    return json({status:'pending',email:received==='sent'});
  }
  return json({error:'Not found'},404);
}

// ---------- Publishing ----------
export const slug=v=>v.normalize('NFKD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48)||'wallpaper';

// `marked` is the public copy with the watermark inside it: the entry's address, size and fingerprint
// describe that copy. `clean` describes the original, which only supporters get (server/originals.js).
export function catalogEntry(row,wallpaperID,variantID,marked,base=ASSET_BASE,scene=null,folder='community'){
  const stem=`${folder}/${slug(row.title)}-${wallpaperID.slice(0,8).toLowerCase()}`;
  // A scene publishes its picture or video as a normal asset, plus its settings under `scene`.
  const media=scene?scene.media:{extension:row.extension,sha256:row.sha256,length:row.byte_count};
  const entry={id:wallpaperID,title:row.title,collection:'Community',category:row.category,kind:row.kind,
    palette:JSON.parse(row.palette),
    variants:[{id:variantID,pixelWidth:row.pixel_width,pixelHeight:row.pixel_height,label:`${row.pixel_width} × ${row.pixel_height}`}],
    isFavorite:false,playbackRate:1,contentOrigin:'catalog',
    remoteAsset:{url:`${base}/${stem}.${marked.extension}`,thumbnailURL:`${base}/${stem}-preview.jpg`,sha256:marked.sha256,byteCount:marked.byte_count,
      clean:{sha256:media.sha256,byteCount:media.length,extension:media.extension}},
    tags:JSON.parse(row.tags),author:row.author_name};
  if(scene&&(scene.scene.layers.length||scene.scene.clock))entry.scene=scene.scene;
  // Read by app 0.63+; older versions ignore unknown keys.
  if(row.focus_x!=null&&row.focus_y!=null)entry.focusPoint={x:row.focus_x,y:row.focus_y};
  return entry;
}

export const extensionsOf=kind=>kind==='Static'?['png','jpg','jpeg','heic','webp']:['mp4','mov','m4v'];
// Mirrors RemoteWallpaperCatalog.validate in the app: one bad entry would hide the whole catalog.
export function validateEntry(w){
  const a=w.remoteAsset, ext=u=>u.split('.').pop().toLowerCase(), host=u=>{try{const x=new URL(u);return x.protocol==='https:'&&!x.search&&!x.hash&&!x.port?x.host:'';}catch{return '';}};
  const hosts=new Set([new URL(ASSET_BASE).host,'cdn.aetherart.app']);
  return typeof w.id==='string'&&w.title.length>0&&w.title.length<=200&&w.collection.length<=200&&(w.author||'').length<=100
    &&w.contentOrigin==='catalog'&&!w.sourceURL&&!w.previewResource&&(w.tags||[]).length<=5&&(w.tags||[]).every(t=>t.length<=40)
    &&a&&hosts.has(host(a.url))&&hosts.has(host(a.thumbnailURL))&&ext(a.thumbnailURL)==='jpg'
    &&/^[0-9a-f]{64}$/.test(a.sha256)&&Number.isInteger(a.byteCount)&&a.byteCount>0&&a.byteCount<=LIMITS.appMaxBytes
    &&w.variants.length>=1&&w.variants.length<=10&&w.variants.every(v=>v.pixelWidth>=1&&v.pixelWidth<=16384&&v.pixelHeight>=1&&v.pixelHeight<=16384)
    &&extensionsOf(w.kind).includes(ext(a.url))
    &&(a.clean===undefined||(/^[0-9a-f]{64}$/.test(a.clean.sha256)&&a.clean.sha256!==a.sha256&&Number.isInteger(a.clean.byteCount)&&a.clean.byteCount>0&&a.clean.byteCount<=LIMITS.appMaxBytes&&extensionsOf(w.kind).includes(a.clean.extension)))
    &&validFocus(w.focusPoint)
    &&(w.scene===undefined||(Array.isArray(w.scene.layers)&&w.scene.layers.length<=4&&w.scene.layers.every(l=>SCENE_EFFECTS.includes(l.kind))));
}

export async function copyObject(from,fromKey,to,toKey,options={}){
  const object=await from.get(fromKey);
  if(!object)throw new Error(`Missing staged file ${fromKey}`);
  await to.put(toKey,object.body,{httpMetadata:object.httpMetadata,...options});
}

// Every change to catalog.json goes through here. `change` gets the current catalog, edits it and
// returns a result (null: leave it as it is). The write only succeeds if nobody else changed the file
// since it was read; otherwise the change is applied again to the newer catalog, so no edit is lost.
// The previous manifest is kept, so any change can be rolled back by copying it back.
export async function updateCatalog(env,change){
  for(let attempt=0;attempt<5;attempt++){
    const {text,catalog,etag}=await readCatalog(env), result=change(catalog);
    if(result===null)return null;
    await env.CATALOG.put(`catalog-backups/catalog-${new Date().toISOString().replace(/[:.]/g,'-')}.json`,text,{httpMetadata:{contentType:'application/json'}});
    const written=await env.CATALOG.put(CATALOG_KEY,JSON.stringify(catalog,null,1),{httpMetadata:{contentType:'application/json',cacheControl:'public, max-age=60'},...(etag?{onlyIf:{etagMatches:etag}}:{})});
    if(written!==null)return result;
  }
  throw new Error('The catalog is being changed by someone else. Please try again.');
}
export async function readCatalog(env){
  if(!env.CATALOG)throw new Error('The public storage bucket is not connected.');
  const current=await env.CATALOG.get(CATALOG_KEY);
  if(!current)throw new Error('catalog.json was not found in the public bucket.');
  const text=await current.text(), catalog=JSON.parse(text);
  if(catalog.version!==3||!Array.isArray(catalog.wallpapers))throw new Error('catalog.json has an unexpected format.');
  return {text,catalog,etag:current.etag};
}

// The owner marks (or clears) the subject of a wallpaper already in the catalog, from the
// Observatory's Library. Only that entry's focusPoint changes; the old catalog is backed up first.
export async function setCatalogFocus(env,wallpaperID,point){
  const focus=cleanFocus(point);
  let found=false;
  const changed=await updateCatalog(env,catalog=>{
    const entry=catalog.wallpapers.find(w=>typeof w.id==='string'&&w.id.toLowerCase()===String(wallpaperID).toLowerCase());
    found=Boolean(entry);
    if(!entry||(focus?entry.focusPoint?.x===focus.x&&entry.focusPoint?.y===focus.y:entry.focusPoint===undefined))return null;
    const updated={...entry};
    if(focus)updated.focusPoint=focus;else delete updated.focusPoint;
    if(!validateEntry(updated))fail('This wallpaper’s catalog entry did not pass the catalog check, so nothing was changed.');
    catalog.wallpapers=catalog.wallpapers.map(w=>w===entry?updated:w);
    return true;
  });
  return found?{focusPoint:focus,changed:Boolean(changed)}:null;
}

// True when another request finished publishing this work in the meantime (its staged files are gone).
const published=async(env,id)=>(await env.DB.prepare('SELECT status FROM submissions WHERE id=?').bind(id).first())?.status==='published';
// Publishes approved submissions into catalog.json, oldest first, a batch per request.
export async function publishApproved(env){
  if(!env.CATALOG)throw new Error('The public storage bucket is not connected.');
  // Without its watermarked copy a work stays in the queue: the public bucket never gets a clean file.
  const waiting=async()=>(await env.DB.prepare("SELECT COUNT(*) n,COALESCE(SUM(id NOT IN (SELECT substr(target,12) FROM marked_files WHERE target LIKE 'submission/%')),0) unmarked FROM submissions WHERE status='approved'").first());
  const rows=(await env.DB.prepare("SELECT * FROM submissions WHERE status='approved' AND id IN (SELECT substr(target,12) FROM marked_files WHERE target LIKE 'submission/%') ORDER BY decided_at LIMIT ?").bind(LIMITS.batch).all()).results;
  const report=async count=>{const {n,unmarked}=await waiting();
    return {published:count,remaining:n,...(unmarked?{error:`${unmarked} approved ${unmarked===1?'work needs its':'works need their'} watermarked copy before going live.`}:{})};};
  if(!rows.length)return report(0);
  const room=LIMITS.catalogEntries-(await readCatalog(env)).catalog.wallpapers.length;
  if(room<=0)return {published:0,remaining:rows.length,error:'The catalog is full (1,000 wallpapers).'};
  const ready=[];
  for(const row of rows.slice(0,room)){
    // The ID is settled in the database first, so publishing twice at once, or again after a crash, can't add the work twice.
    await env.DB.prepare("UPDATE submissions SET wallpaper_id=? WHERE id=? AND wallpaper_id=''").bind(crypto.randomUUID().toUpperCase(),row.id).run();
    const wallpaperID=(await env.DB.prepare('SELECT wallpaper_id FROM submissions WHERE id=?').bind(row.id).first()).wallpaper_id;
    const scene=row.extension==='aetherscene'?await storedScene(env,row.id):null;
    if(row.extension==='aetherscene'&&!scene){if(await published(env,row.id))continue;throw new Error(`“${row.title}” is missing its checked scene settings and was not published.`);}
    const marked=await markedCopy(env,`submission/${row.id}`), media=scene?scene.media:{sha256:row.sha256,contentType:row.content_type};
    if(!marked){if(await published(env,row.id))continue;throw new Error(`“${row.title}” has no watermarked copy and was not published.`);}
    const entry=catalogEntry(row,wallpaperID,crypto.randomUUID().toUpperCase(),marked,ASSET_BASE,scene);
    if(!validateEntry(entry))throw new Error(`“${row.title}” failed the catalog check and was not published.`);
    const path=u=>new URL(u).pathname.slice(1);
    if(scene){
      // Keep only the picture or video out of the package; R2 checks its SHA-256 on the way.
      const part=await env.SUBMISSIONS.get(fileKey(row.id),{range:{offset:scene.media.offset,length:scene.media.length}});
      if(!part){if(await published(env,row.id))continue;throw new Error(`Missing staged file for “${row.title}”`);}
      await env.SUBMISSIONS.put(originalKey(wallpaperID,media.sha256),part.body,{sha256:media.sha256,httpMetadata:{contentType:media.contentType}});
    }else{
      try{await copyObject(env.SUBMISSIONS,fileKey(row.id),env.SUBMISSIONS,originalKey(wallpaperID,media.sha256),{sha256:media.sha256});}
      catch(error){if(await published(env,row.id))continue;throw error;}
    }
    try{await copyObject(env.SUBMISSIONS,markedKey(`submission/${row.id}`),env.CATALOG,path(entry.remoteAsset.url),{sha256:marked.sha256});}
    catch(error){if(await published(env,row.id))continue;throw error;}
    try{await copyObject(env.SUBMISSIONS,thumbKey(row.id),env.CATALOG,path(entry.remoteAsset.thumbnailURL));}
    catch(error){if(await published(env,row.id))continue;throw error;}
    ready.push({row,entry});
  }
  if(ready.length)await updateCatalog(env,catalog=>{
    const present=new Set(catalog.wallpapers.map(w=>w.id)), added=ready.map(r=>r.entry).filter(e=>!present.has(e.id));
    if(!added.length)return null;
    if(catalog.wallpapers.length+added.length>LIMITS.catalogEntries)throw new Error('The catalog is full (1,000 wallpapers).');
    catalog.wallpapers=catalog.wallpapers.concat(added);
    return true;
  });
  let count=0;
  for(const {row,entry} of ready){
    const mine=await env.DB.prepare("UPDATE submissions SET status='published',published_at=?,public_url=? WHERE id=? AND status='approved'").bind(now(),entry.remoteAsset.url,row.id).run();
    if(!mine.meta.changes)continue;
    count++;
    const sent=await sendEmail(env,{to:row.author_email,...templates.live(row),image:entry.remoteAsset.thumbnailURL});
    await env.DB.prepare('UPDATE submissions SET decision_email=? WHERE id=?').bind(sent,row.id).run();
    await env.SUBMISSIONS.delete(stagedKeys(row.id));
    await env.DB.prepare('DELETE FROM marked_files WHERE target=?').bind(`submission/${row.id}`).run();
  }
  return report(count);
}

// ---------- Taking a wallpaper down ----------
// Removes one wallpaper from catalog.json (the old catalog is backed up first), so no app offers it
// for new downloads. Artist files under community/ are deleted too; Aether's own files are kept.
// A linked submission becomes 'withdrawn' with its published date kept, which reads as "Removed".
export async function removeFromCatalog(env,wallpaperID,{reason='',notify=false}={}){
  const id=String(wallpaperID).toLowerCase();
  const entry=await updateCatalog(env,catalog=>{
    const found=catalog.wallpapers.find(w=>typeof w.id==='string'&&w.id.toLowerCase()===id);
    if(!found)return null;
    catalog.wallpapers=catalog.wallpapers.filter(w=>w!==found);
    return found;
  });
  if(!entry)return null;
  const path=u=>{try{return new URL(u).pathname.slice(1);}catch{return '';}};
  const files=[path(entry.remoteAsset?.url||''),path(entry.remoteAsset?.thumbnailURL||'')].filter(k=>k.startsWith('community/'));
  if(files.length)await env.CATALOG.delete(files);
  const clean=entry.remoteAsset?.clean;
  if(files.length&&clean&&env.SUBMISSIONS)await env.SUBMISSIONS.delete(originalKey(id,clean.sha256));
  const row=await env.DB.prepare("SELECT * FROM submissions WHERE lower(wallpaper_id)=? AND status='published'").bind(id).first();
  let email='';
  if(row){
    if(notify)email=await sendEmail(env,{to:row.author_email,...templates.removed(row,reason)});
    await env.DB.prepare("UPDATE submissions SET status='withdrawn',refusal_reason=?,decided_at=?,decision_email=? WHERE id=?").bind(reason,now(),email||row.decision_email,row.id).run();
  }
  return {removed:entry.id,title:entry.title,submission:row?.id||null,email:email||null};
}

// ---------- Test publish ----------
// Runs every step of publishing on the real buckets without touching catalog.json: the files are
// copied to community-test/, the entry is checked with the app's rules, and catalog-test.json gets the
// live catalog plus this entry (no released app reads it). The submission stays as it is, and the
// "now live" email goes to the owner as a preview instead of to the artist.
export const TEST_FOLDER='community-test', TEST_CATALOG_KEY='catalog-test.json';
export async function testPublish(env,row){
  const {catalog}=await readCatalog(env);
  const scene=row.extension==='aetherscene'?await storedScene(env,row.id):null;
  if(row.extension==='aetherscene'&&!scene)fail('This scene is missing its checked settings.');
  // The clean file never goes to public storage, not even for a test.
  const marked=await markedCopy(env,`submission/${row.id}`);
  if(!marked)fail('Make the watermarked copy first.');
  const entry=catalogEntry(row,crypto.randomUUID().toUpperCase(),crypto.randomUUID().toUpperCase(),marked,ASSET_BASE,scene,TEST_FOLDER);
  const checks=[];
  if(!validateEntry(entry))fail('The catalog entry did not pass the app’s catalog check.');
  checks.push('Catalog entry passes the app’s check');
  const path=u=>new URL(u).pathname.slice(1);
  await copyObject(env.SUBMISSIONS,markedKey(`submission/${row.id}`),env.CATALOG,path(entry.remoteAsset.url),{sha256:marked.sha256});
  checks.push('Watermarked copy in public storage, its fingerprint matched');
  await copyObject(env.SUBMISSIONS,thumbKey(row.id),env.CATALOG,path(entry.remoteAsset.thumbnailURL));
  const copied=await env.CATALOG.get(path(entry.remoteAsset.url),{range:{offset:0,length:16}});
  if(!copied||copied.size!==entry.remoteAsset.byteCount)fail('The copied file has the wrong size.');
  checks.push('Preview copied, file size confirmed');
  await env.CATALOG.put(TEST_CATALOG_KEY,JSON.stringify({...catalog,wallpapers:catalog.wallpapers.concat(entry)},null,1),{httpMetadata:{contentType:'application/json',cacheControl:'no-store'}});
  checks.push('catalog-test.json written with the live catalog plus this wallpaper');
  let email=null;
  if(env.ADMIN_EMAIL){
    const live=templates.live(row);
    email=await sendEmail(env,{to:env.ADMIN_EMAIL,subject:`[Test] ${live.subject}`,text:`This is a preview of the email ${row.author_name} would get. The wallpaper was not published.\n\n${live.text}`,image:entry.remoteAsset.thumbnailURL});
    checks.push(email==='sent'?'Preview of the “now live” email sent to you':`Preview email not sent (${email})`);
  }
  return {entry,checks,email,catalogURL:`https://cdn.aetherart.app/${TEST_CATALOG_KEY}`};
}
// Deletes every test-published file and catalog-test.json.
export async function clearTestPublish(env){
  let removed=0,cursor;
  do{const page=await env.CATALOG.list({prefix:`${TEST_FOLDER}/`,cursor});
    const keys=page.objects.map(o=>o.key);if(keys.length){await env.CATALOG.delete(keys);removed+=keys.length;}
    cursor=page.truncated?page.cursor:undefined;}while(cursor);
  await env.CATALOG.delete(TEST_CATALOG_KEY);
  return {removed};
}

const publishingOn=async env=>(await env.DB.prepare("SELECT value FROM settings WHERE key='publishing'").first())?.value==='on';
const publicRow=r=>({id:r.id,status:r.status,marked:Boolean(r.marked),authorName:r.author_name,authorEmail:r.author_email,authorURL:r.author_url,title:r.title,
  category:r.category,tags:JSON.parse(r.tags),description:r.description,aiTools:r.ai_tools,rightsConfirmedAt:r.rights_confirmed_at,agreementVersion:r.agreement_version,kind:r.kind,extension:r.extension,byteCount:r.byte_count,
  pixelWidth:r.pixel_width,pixelHeight:r.pixel_height,refusalReason:r.refusal_reason,wallpaperID:r.wallpaper_id,
  focusPoint:r.focus_x!=null&&r.focus_y!=null?{x:r.focus_x,y:r.focus_y}:null,
  fromAccount:Boolean(r.artist_id),removed:r.status==='withdrawn'&&Boolean(r.published_at),receivedEmail:r.received_email,decisionEmail:r.decision_email,submittedAt:r.submitted_at,decidedAt:r.decided_at,publishedAt:r.published_at});

// Serves the preview clip inside a scene package under review (with range requests for <video>).
async function sceneClip(request,env,row,clip){
  const range=rangeOf(request,clip.length);
  const object=await env.SUBMISSIONS.get(fileKey(row.id),{range:range?{offset:clip.offset+range.offset,length:range.length}:{offset:clip.offset,length:clip.length}});
  if(!object)return json({error:'File not found'},404);
  const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes',
    'Content-Type':FORMATS[clip.extension].type,'Content-Security-Policy':"default-src 'none'; sandbox"};
  if(range)return new Response(object.body,{status:206,headers:{...headers,'Content-Length':String(range.length),'Content-Range':`bytes ${range.offset}-${range.offset+range.length-1}/${clip.length}`}});
  return new Response(object.body,{headers:{...headers,'Content-Length':String(clip.length)}});
}

async function media(request,env,row,which){
  // Under review, a scene's file is its package: serve the picture or video inside it instead.
  if(which==='file'&&row.extension==='aetherscene'&&row.status!=='published'){
    const scene=await storedScene(env,row.id);
    if(!scene)return json({error:'Scene settings not found'},404);
    const m=scene.media, range=rangeOf(request,m.length);
    const object=await env.SUBMISSIONS.get(fileKey(row.id),{range:range?{offset:m.offset+range.offset,length:range.length}:{offset:m.offset,length:m.length}});
    if(!object)return json({error:'File not found'},404);
    const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes',
      'Content-Type':m.contentType,'Content-Security-Policy':"default-src 'none'; sandbox"};
    if(range)return new Response(object.body,{status:206,headers:{...headers,'Content-Length':String(range.length),'Content-Range':`bytes ${range.offset}-${range.offset+range.length-1}/${m.length}`}});
    return new Response(object.body,{headers:{...headers,'Content-Length':String(m.length)}});
  }
  const live=row.status==='published', bucket=live?env.CATALOG:env.SUBMISSIONS;
  const type=live?FORMATS[row.public_url.split('.').pop().toLowerCase()]?.type||row.content_type:row.content_type;
  const key=row.status==='published'?new URL(which==='file'?row.public_url:row.public_url.replace(/\.[a-z0-9]+$/,'-preview.jpg')).pathname.slice(1)
    :(which==='file'?fileKey(row.id):thumbKey(row.id));
  // What is public is the watermarked copy, so its size differs from the submitted file's.
  const size=live&&which==='file'?(await bucket.get(key,{range:{offset:0,length:1}}))?.size||0:row.byte_count;
  const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes',
    'Content-Type':which==='file'?type:'image/jpeg','Content-Security-Policy':"default-src 'none'; sandbox"};
  const range=which==='file'?rangeOf(request,size):null;
  const object=await bucket.get(key,range?{range}:{});
  if(!object)return json({error:'File not found'},404);
  if(range)return new Response(object.body,{status:206,headers:{...headers,'Content-Length':String(range.length),
    'Content-Range':`bytes ${range.offset}-${range.offset+range.length-1}/${size}`}});
  return new Response(object.body,{headers:{...headers,'Content-Length':String(object.size)}});
}

export async function adminSubmissions(request,env,route,url){
  if(request.method!=='GET'&&!sameOrigin(request,url))return json({error:'Invalid origin'},403);
  try{
    if(route==='admin/settings/publishing'&&request.method==='PUT'){
      const b=await body(request);
      if(!['on','off'].includes(b.value))return json({error:'Invalid value'},400);
      await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('publishing',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(b.value).run();
      return json({publishing:b.value,...(b.value==='on'?await publishApproved(env):{})});
    }
    if(route==='admin/settings/open-form'&&request.method==='PUT'){
      const b=await body(request);
      if(!['on','off'].includes(b.value))return json({error:'Invalid value'},400);
      await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('open_form',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(b.value).run();
      return json({openForm:b.value});
    }
    const focusRoute=route.match(/^admin\/catalog\/([A-Za-z0-9-]{1,80})\/focus$/);
    if(focusRoute&&request.method==='PUT'){
      const b=await body(request);
      const result=await setCatalogFocus(env,focusRoute[1],b.focusPoint);
      return result?json(result):json({error:'This wallpaper is not in the catalog.'},404);
    }
    const removeRoute=route.match(/^admin\/catalog\/([A-Za-z0-9-]{1,80})\/remove$/);
    if(removeRoute&&request.method==='POST'){
      const b=await body(request,16384), reason=typeof b.reason==='string'?b.reason.trim().slice(0,2000):'';
      const result=await removeFromCatalog(env,removeRoute[1],{reason,notify:b.notify===true});
      return result?json(result):json({error:'This wallpaper is not in the catalog.'},404);
    }
    if(route==='admin/test-publish'&&request.method==='DELETE')return json(await clearTestPublish(env));
    if(route==='admin/submissions/publish'&&request.method==='POST'){
      if(!await publishingOn(env))return json({error:'Publishing is switched off.'},409);
      return json(await publishApproved(env));
    }
    if(route==='admin/submissions'&&request.method==='GET'){
      const rows=await env.DB.prepare("SELECT s.*,EXISTS(SELECT 1 FROM marked_files WHERE target='submission/'||s.id) marked FROM submissions s WHERE status!='uploading' ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, submitted_at DESC LIMIT 300").all();
      return json({publishing:await publishingOn(env)?'on':'off',openForm:await openFormOn(env)?'on':'off',emailConfigured:Boolean(env.RESEND_API_KEY),
        storageConnected:Boolean(env.SUBMISSIONS&&env.CATALOG),categories:CATEGORY_GROUPS,submissions:rows.results.map(publicRow)});
    }
    const m=route.match(/^admin\/submissions\/([0-9a-f-]{36})(?:\/(file|thumbnail|scene|clip|approve|refuse|test-publish))?$/);
    if(!m)return json({error:'Not found'},404);
    const [,id,action]=m;
    const row=await env.DB.prepare('SELECT * FROM submissions WHERE id=?').bind(id).first();
    if(!row||row.status==='uploading')return json({error:'Submission not found'},404);
    if(request.method==='GET'&&action==='scene'){
      if(row.extension!=='aetherscene')return json({error:'Not a scene'},404);
      const scene=row.status==='published'||row.status==='refused'?null:await storedScene(env,row.id);
      return json(scene?{scene:scene.scene,media:{extension:scene.media.extension,byteCount:scene.media.length},
        clip:scene.clip?{extension:scene.clip.extension,byteCount:scene.clip.length}:null}:{scene:null});
    }
    if(request.method==='GET'&&action==='clip'){
      if(row.extension!=='aetherscene'||row.status==='published'||row.status==='refused')return json({error:'No preview clip'},404);
      const scene=await storedScene(env,row.id);
      if(!scene?.clip)return json({error:'No preview clip'},404);
      return await sceneClip(request,env,row,scene.clip);
    }
    if(request.method==='GET'&&(action==='file'||action==='thumbnail')){
      if(row.status==='refused')return json({error:'The file was deleted after refusal.'},410);
      return await media(request,env,row,action);
    }
    if(request.method==='POST'&&action==='test-publish'){
      if(!['pending','approved'].includes(row.status))return json({error:'Only a submission still under review can be test-published.'},409);
      return json(await testPublish(env,row));
    }
    if(row.status!=='pending')return json({error:'This submission has already been reviewed.'},409);
    if(request.method==='PATCH'&&!action){
      const b=await body(request);
      const edited=validateMetadata({authorName:b.authorName??row.author_name,authorEmail:row.author_email,authorURL:row.author_url,
        title:b.title??row.title,category:b.category??row.category,tags:b.tags??JSON.parse(row.tags),description:b.description??row.description,
        extension:row.extension,sceneKind:row.kind,byteCount:row.byte_count,sha256:row.sha256,pixelWidth:row.pixel_width,pixelHeight:row.pixel_height,
        palette:JSON.parse(row.palette),aiTools:row.ai_tools,rights:true,agreement:AGREEMENT_VERSION}); // re-checks the edited fields only; the accepted agreement is never changed
      await env.DB.prepare("UPDATE submissions SET author_name=?,title=?,category=?,tags=?,description=? WHERE id=? AND status='pending'")
        .bind(edited.author_name,edited.title,edited.category,JSON.stringify(edited.tags),edited.description,id).run();
      // The reviewer can move or clear the artist's focus point; leaving the key out keeps it.
      if('focusPoint' in b){const focus=cleanFocus(b.focusPoint);
        await env.DB.prepare('UPDATE submissions SET focus_x=?,focus_y=? WHERE id=?').bind(focus?focus.x:null,focus?focus.y:null,id).run();}
      return json({updated:true});
    }
    if(request.method==='POST'&&action==='approve'){
      if(!await markedCopy(env,`submission/${id}`))return json({error:'Make the watermarked copy first.'},409);
      const approved=await env.DB.prepare("UPDATE submissions SET status='approved',decided_at=? WHERE id=? AND status='pending'").bind(now(),id).run();
      if(!approved.meta.changes)return json({error:'This submission was withdrawn or reviewed a moment ago.'},409);
      if(!await publishingOn(env))return json({status:'approved',waiting:true});
      const result=await publishApproved(env);
      return json({status:'published',...result});
    }
    if(request.method==='POST'&&action==='refuse'){
      const b=await body(request,16384), reason=typeof b.reason==='string'?b.reason.trim():'';
      if(reason.length<5||reason.length>2000)return json({error:'Write a reason between 5 and 2,000 characters.'},400);
      const refused=await env.DB.prepare("UPDATE submissions SET status='refused',refusal_reason=?,decided_at=? WHERE id=? AND status='pending'").bind(reason,now(),id).run();
      if(!refused.meta.changes)return json({error:'This submission was withdrawn or reviewed a moment ago.'},409);
      const sent=await sendEmail(env,{to:row.author_email,...templates.refused(row,reason)});
      await env.DB.prepare('UPDATE submissions SET decision_email=? WHERE id=?').bind(sent,id).run();
      await env.SUBMISSIONS?.delete(stagedKeys(id));
      return json({status:'refused',email:sent});
    }
    return json({error:'Not found'},404);
  }catch(error){
    if(error instanceof BadRequest)return json({error:error.message},400);
    console.error(route,error);
    return json({error:error.message||'Publishing failed.'},500);
  }
}
