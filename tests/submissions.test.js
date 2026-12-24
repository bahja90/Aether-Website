import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {handle} from '../server/community.js';
import {markCopy} from './harness.js';
import {validateMetadata,validateEntry,catalogEntry,signatureMatches,LIMITS,parseSceneManifest,sanitizeScene,cleanFocus} from '../server/submissions.js';

const originalFetch=globalThis.fetch;
function db(){const sql=new DatabaseSync(':memory:');for(const f of ['0001-community.sql','0002-submissions.sql','0003-multipart-uploads.sql','0005-focus-point.sql','0006-artist-access.sql','0007-artist-agreement.sql','0008-artist-accounts.sql','0009-clean-files.sql'])sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  return {sql,prepare(query){const st=sql.prepare(query);const api=args=>({async first(){return st.get(...args)||null;},async all(){return {results:st.all(...args)};},async run(){const r=st.run(...args);return {meta:{changes:r.changes}};}});return {bind:(...a)=>api(a),...api([])};}};}

async function bytesOf(body){
  if(body instanceof Uint8Array)return body;
  if(typeof body==='string')return new TextEncoder().encode(body);
  if(body instanceof ArrayBuffer)return new Uint8Array(body);
  return new Uint8Array(await new Response(body).arrayBuffer());
}
class Bucket{
  constructor(){this.objects=new Map();}
  async put(key,body,options={}){const bytes=await bytesOf(body);
    if(options.sha256&&createHash('sha256').update(bytes).digest('hex')!==options.sha256)throw new Error('sha256 mismatch');
    this.objects.set(key,{bytes,httpMetadata:options.httpMetadata||{}});}
  async get(key,options={}){const o=this.objects.get(key);if(!o)return null;
    const bytes=options.range?o.bytes.slice(options.range.offset,options.range.offset+options.range.length):o.bytes;
    return {size:o.bytes.length,httpMetadata:o.httpMetadata,body:new Response(bytes).body,async text(){return new TextDecoder().decode(bytes);},async arrayBuffer(){return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length);}};}
  async delete(keys){for(const k of [].concat(keys))this.objects.delete(k);}
  async list({prefix='',cursor}={}){const keys=[...this.objects.keys()].filter(k=>k.startsWith(prefix)).sort();return {objects:keys.map(key=>({key})),truncated:false};}
  async createMultipartUpload(key,options={}){const uploadId='u'+Math.random();(this.uploads??=new Map()).set(uploadId,{key,parts:new Map(),httpMetadata:options.httpMetadata});return {uploadId,key};}
  resumeMultipartUpload(key,uploadId){const bucket=this,u=this.uploads?.get(uploadId);
    return {async uploadPart(n,body){const bytes=await bytesOf(body);u.parts.set(n,bytes);return {partNumber:n,etag:'e'+n};},
      async complete(parts){const chunks=parts.map(p=>u.parts.get(p.partNumber));if(chunks.some(c=>!c))throw new Error('missing part');
        const all=new Uint8Array(chunks.reduce((a,c)=>a+c.length,0));let o=0;for(const c of chunks){all.set(c,o);o+=c.length;}
        bucket.objects.set(key,{bytes:all,httpMetadata:u.httpMetadata});bucket.uploads.delete(uploadId);},
      async abort(){bucket.uploads.delete(uploadId);}};}
}

const ORIGIN='https://aetherart.app';
const existing={id:'9E102661-4420-58D3-881D-4FB2E3C78AA9',title:'Violet Current',collection:'Aether Originals',category:'Abstract',kind:'Static',palette:{primary:'261E46',secondary:'261E46',accent:'80B6C4'},
  variants:[{id:'3E6FD2AE-F335-59C1-9498-A0616AD1C856',pixelWidth:5504,pixelHeight:3072,label:'5504 × 3072'}],isFavorite:false,playbackRate:1,contentOrigin:'catalog',
  remoteAsset:{url:'https://pub-d4eb33962237430cb93ba7ef5996bdda.r2.dev/violet-current.png',thumbnailURL:'https://pub-d4eb33962237430cb93ba7ef5996bdda.r2.dev/violet-current-preview.jpg',sha256:'a'.repeat(64),byteCount:10},tags:['Abstract'],author:'Aether'};

function png(size){const b=new Uint8Array(size);b.set([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]);for(let i=8;i<size;i++)b[i]=i%251;return b;}
const jpeg=()=>{const b=new Uint8Array(500);b.set([0xFF,0xD8,0xFF,0xE0]);return b;};
const sha=b=>createHash('sha256').update(b).digest('hex');
const meta=(file,extra={})=>({authorName:'Lina Artist',authorEmail:'lina@example.com',authorURL:'https://lina.example',title:'Quiet Harbour',category:'Nature',
  tags:['Sea','Night','sea'],description:'Painted in Krita.',aiTools:'no',rights:true,agreement:'2026-12-23',extension:'png',byteCount:file.length,sha256:sha(file),pixelWidth:3840,pixelHeight:2160,
  palette:{primary:'102030',secondary:'405060',accent:'A0B0C0'},...extra});

async function adminSetup(){
  const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
  const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'k'};
  const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const unsigned=enc({alg:'RS256',kid:'k'})+'.'+enc({iss:'https://test.cloudflareaccess.com',aud:['aud'],email:'contact@aetherart.app',exp:Date.now()/1000+600});
  const token=unsigned+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(unsigned))).toString('base64url');
  return {jwk,token};
}

function harness(){
  const env={DB:db(),RATE_LIMIT_SALT:'salt',SUBMISSIONS:new Bucket(),CATALOG:new Bucket(),RESEND_API_KEY:'test-key',
    ACCESS_TEAM_DOMAIN:'test.cloudflareaccess.com',ACCESS_AUD:'aud',ADMIN_EMAIL:'contact@aetherart.app'};
  env.CATALOG.objects.set('catalog.json',{bytes:new TextEncoder().encode(JSON.stringify({version:3,wallpapers:[existing]})),httpMetadata:{contentType:'application/json'}});
  const emails=[];let admin;
  globalThis.fetch=async(url,init)=>{
    if(String(url).includes('/certs'))return Response.json({keys:[admin.jwk]});
    if(String(url)==='https://api.resend.com/emails'){emails.push(JSON.parse(init.body));return Response.json({id:'e'});}
    throw new Error('unexpected fetch '+url);
  };
  const call=(path,method='GET',payload,headers={})=>handle(new Request(`${ORIGIN}/api/${path}`,{method,headers:{'Content-Type':'application/json',Origin:ORIGIN,'CF-Connecting-IP':'192.0.2.7',...headers},
    body:payload===undefined?undefined:(payload instanceof Uint8Array?payload:JSON.stringify(payload))}),env);
  const adminCall=(path,method='GET',payload)=>call(path,method,payload,{'Cf-Access-Jwt-Assertion':admin.token});
  // The Observatory makes the watermarked copy before it approves.
  const marks=new Map(), mark=async id=>{const file=jpeg();file.set(crypto.getRandomValues(new Uint8Array(32)),100);
    marks.set(id,await markCopy((path,method,payload)=>call(path,method,payload,{'Cf-Access-Jwt-Assertion':admin.token,...(payload instanceof Uint8Array?{'Content-Length':String(payload.length)}:{})}),`submission/${id}`,file));};
  const approve=async id=>{if(!marks.has(id))await mark(id);return adminCall(`admin/submissions/${id}/approve`,'POST',{});};
  return {env,emails,call,adminCall,mark,marks,approve,async init(){admin=await adminSetup();}};
}

async function submit(h,file,extra={}){
  const created=await h.call('submissions','POST',meta(file,extra));assert.equal(created.status,201,await created.clone().text());
  const {id,token,partSize,parts}=await created.json();const t={'X-Upload-Token':token};
  for(let n=1;n<=parts;n++){const piece=file.slice((n-1)*partSize,n*partSize);
    assert.equal((await h.call(`submissions/${id}/file?part=${n}`,'PUT',piece,{...t,'Content-Length':String(piece.length)})).status,200);}
  assert.equal((await h.call(`submissions/${id}/thumbnail`,'PUT',jpeg(),{...t,'Content-Type':'image/jpeg'})).status,200);
  return {id,token,complete:()=>h.call(`submissions/${id}/complete`,'POST',{},t)};
}

test('metadata validation explains each problem',()=>{
  const file=png(4000);
  assert.deepEqual(validateMetadata(meta(file)).tags,['Sea','Night'],'tags are trimmed and de-duplicated');
  for(const [extra,pattern] of [[{authorEmail:'nope'},/email/],[{pixelWidth:2560,pixelHeight:1440},/3840 × 2160/],[{pixelWidth:3840,pixelHeight:2000},/4K/],[{rights:false},/Confirm/],[{agreement:undefined},/Artist Agreement/],[{agreement:'2026-01-01'},/Artist Agreement/],[{aiTools:undefined},/AI tools/],
    [{extension:'exe'},/PNG/],[{tags:['a','b','c','d','e','f']},/5 tags/],[{category:'Weapons'},/category/],[{category:'Landscape'},/category/],[{authorURL:'javascript:alert(1)'},/https/],[{byteCount:2001*1024*1024},/2 GB/]])
    assert.throws(()=>validateMetadata(meta(file,extra)),pattern);
});

test('file signatures must match the extension',()=>{
  assert.ok(signatureMatches('png',png(20)));assert.ok(!signatureMatches('png',jpeg()));
  const mp4=new Uint8Array(16);mp4.set(new TextEncoder().encode('ftypisom'),4);assert.ok(signatureMatches('mp4',mp4));assert.ok(!signatureMatches('mov',png(16)));
});

test('full flow: submit, email, approve while publishing is off, turn on, entry is live and valid',async()=>{
  const h=harness();await h.init();
  try{
    const file=png(4096);const s=await submit(h,file);
    const done=await s.complete();assert.equal(done.status,200);assert.equal((await done.json()).email,true);
    assert.deepEqual(h.emails.map(e=>e.to[0]),['lina@example.com','contact@aetherart.app']);
    assert.match(h.emails[0].subject,/sent with your email address/,'the quick form’s address is unproven');
    assert.equal((await h.call(`submissions/${s.id}/complete`,'POST',{},{'X-Upload-Token':s.token})).status,403,'token is single-use');

    let list=await (await h.adminCall('admin/submissions')).json();
    assert.equal(list.publishing,'off');assert.equal(list.submissions[0].status,'pending');assert.equal(list.submissions[0].aiTools,'no');
    assert.equal(list.submissions[0].authorEmail,'lina@example.com');assert.equal('ip_hash' in list.submissions[0],false);
    const thumb=await h.adminCall(`admin/submissions/${s.id}/thumbnail`);assert.equal(thumb.headers.get('content-type'),'image/jpeg');
    const part=await h.adminCall(`admin/submissions/${s.id}/file`);assert.equal(part.status,200);assert.equal(part.headers.get('accept-ranges'),'bytes');
    assert.equal((await h.adminCall(`admin/submissions/${s.id}`,'PATCH',{title:'Quiet Harbour at Night',tags:['Sea']})).status,200);

    assert.equal((await h.adminCall(`admin/submissions/${s.id}/approve`,'POST',{})).status,409,'not before the watermarked copy exists');
    const approved=await (await h.approve(s.id)).json(), marked=h.marks.get(s.id);
    assert.equal(approved.waiting,true);
    let catalog=JSON.parse(await (await h.env.CATALOG.get('catalog.json')).text());assert.equal(catalog.wallpapers.length,1,'nothing published while off');
    assert.equal(h.emails.length,2,'no live email yet');

    const on=await (await h.adminCall('admin/settings/publishing','PUT',{value:'on'})).json();
    assert.equal(on.published,1);assert.equal(on.remaining,0);
    catalog=JSON.parse(await (await h.env.CATALOG.get('catalog.json')).text());
    const entry=catalog.wallpapers[1];
    assert.equal(catalog.wallpapers[0].id,existing.id,'existing entries kept in order');
    assert.equal(entry.title,'Quiet Harbour at Night');assert.equal(entry.author,'Lina Artist');assert.deepEqual(entry.tags,['Sea']);assert.equal(entry.category,'Nature');
    assert.equal(entry.remoteAsset.sha256,sha(marked));assert.equal(entry.remoteAsset.byteCount,marked.length);
    assert.deepEqual(entry.remoteAsset.clean,{sha256:sha(file),byteCount:file.length,extension:'png'});
    assert.match(entry.remoteAsset.url,/^https:\/\/pub-d4eb33962237430cb93ba7ef5996bdda\.r2\.dev\/community\/quiet-harbour-at-night-[0-9a-f]{8}\.jpg$/);
    assert.ok(validateEntry(entry));
    const path=u=>new URL(u).pathname.slice(1);
    assert.deepEqual(h.env.CATALOG.objects.get(path(entry.remoteAsset.url)).bytes,marked);
    assert.ok(![...h.env.CATALOG.objects.values()].some(o=>sha(o.bytes)===sha(file)),'the clean file is nowhere in public storage');
    assert.ok(h.env.CATALOG.objects.has(path(entry.remoteAsset.thumbnailURL)));
    assert.ok([...h.env.CATALOG.objects.keys()].some(k=>k.startsWith('catalog-backups/')),'previous catalog backed up');
    assert.equal(h.env.CATALOG.objects.get('catalog.json').httpMetadata.cacheControl,'public, max-age=60');
    assert.deepEqual([...h.env.SUBMISSIONS.objects.keys()],[`originals/${entry.id.toLowerCase()}/${sha(file)}`],'staging emptied, the original kept privately');
    assert.deepEqual(h.env.SUBMISSIONS.objects.values().next().value.bytes,file);
    assert.match(h.emails[2].subject,/is live in Aether/);assert.equal(h.emails[2].to[0],'lina@example.com');
    list=await (await h.adminCall('admin/submissions')).json();assert.equal(list.submissions[0].status,'published');assert.equal(list.submissions[0].wallpaperID,entry.id);
    assert.equal((await h.adminCall(`admin/submissions/${s.id}/thumbnail`)).status,200,'published preview served from public bucket');

    // With publishing on, approval publishes straight away.
    const second=await submit(h,png(5000),{title:'Second Light'});await second.complete();
    const r=await (await h.approve(second.id)).json();
    assert.equal(r.status,'published');assert.equal(JSON.parse(await (await h.env.CATALOG.get('catalog.json')).text()).wallpapers.length,3);
    assert.equal((await h.approve(second.id)).status,409,'cannot decide twice');
  }finally{globalThis.fetch=originalFetch;}
});

test('refusing sends the reason to the author and deletes the files',async()=>{
  const h=harness();await h.init();
  try{
    const s=await submit(h,png(3000));await s.complete();
    assert.equal((await h.adminCall(`admin/submissions/${s.id}/refuse`,'POST',{reason:'ok'})).status,400,'reason required');
    const reason='The image includes a company logo.\nPlease send a version without it.';
    const r=await (await h.adminCall(`admin/submissions/${s.id}/refuse`,'POST',{reason})).json();
    assert.equal(r.status,'refused');assert.equal(r.email,'sent');
    const mail=h.emails.at(-1);assert.equal(mail.to[0],'lina@example.com');assert.ok(mail.text.includes(reason));assert.ok(mail.html.includes('company logo'));
    assert.equal(h.env.SUBMISSIONS.objects.size,0);
    assert.equal((await h.adminCall(`admin/submissions/${s.id}/file`)).status,410);
    const list=await (await h.adminCall('admin/submissions')).json();assert.equal(list.submissions[0].refusalReason,reason);
  }finally{globalThis.fetch=originalFetch;}
});

test('uploads are protected: origin, token, checksum, size, file type, daily limit, admin only',async()=>{
  const h=harness();await h.init();
  try{
    const file=png(2048);
    assert.equal((await h.call('submissions','POST',meta(file),{Origin:'https://evil.example'})).status,403);
    const created=await (await h.call('submissions','POST',meta(file))).json();
    assert.equal((await h.call(`submissions/${created.id}/file?part=1`,'PUT',file,{'X-Upload-Token':'0'.repeat(64),'Content-Length':String(file.length)})).status,403,'wrong token');
    assert.equal((await h.call(`submissions/${created.id}/file?part=1`,'PUT',png(2047),{'X-Upload-Token':created.token,'Content-Length':'2047'})).status,400,'wrong size');
    assert.equal((await h.call(`submissions/${created.id}/file?part=2`,'PUT',file,{'X-Upload-Token':created.token,'Content-Length':'2048'})).status,400,'part out of range');
    assert.equal((await h.call(`submissions/${created.id}/complete`,'POST',{},{'X-Upload-Token':created.token})).status,400,'incomplete upload');
    // A part damaged in transit: R2 rejects the assembled file because the SHA-256 no longer matches.
    const tampered=png(2048);tampered[100]^=1;
    assert.equal((await h.call(`submissions/${created.id}/file?part=1`,'PUT',tampered,{'X-Upload-Token':created.token,'Content-Length':'2048'})).status,200);
    assert.equal((await h.call(`submissions/${created.id}/thumbnail`,'PUT',jpeg(),{'X-Upload-Token':created.token})).status,200);
    const damaged=await h.call(`submissions/${created.id}/complete`,'POST',{},{'X-Upload-Token':created.token});
    assert.equal(damaged.status,400);assert.match((await damaged.json()).error,/damaged/);
    assert.equal(h.env.SUBMISSIONS.objects.size,0,'damaged upload removed');

    const fake=jpeg();const disguised=new Uint8Array(2048);disguised.set(fake);
    const s=await submit(h,disguised);
    assert.equal((await s.complete()).status,400,'JPEG bytes named .png are rejected');
    assert.equal(h.env.DB.sql.prepare('SELECT count(*) n FROM submissions WHERE id=?').get(s.id).n,0);

    for(let i=0;i<5;i++)assert.equal((await h.call('submissions','POST',meta(png(100+i)))).status,201);
    assert.equal((await h.call('submissions','POST',meta(png(200)))).status,429,'five per day per address');

    assert.equal((await h.call('admin/submissions')).status,403,'admin requires Access');
    assert.equal((await h.adminCall('admin/submissions/publish','POST',{})).status,409,'publishing is off by default');
  }finally{globalThis.fetch=originalFetch;}
});

test('without storage bindings the form reports it is not open',async()=>{
  const e={DB:db(),RATE_LIMIT_SALT:'s'};
  const r=await handle(new Request(`${ORIGIN}/api/submissions`,{method:'POST',headers:{'Content-Type':'application/json',Origin:ORIGIN},body:'{}'}),e);
  assert.equal(r.status,503);
});

test('catalog entries match the app validator',()=>{
  const row={title:'Ünïcode Title!',category:'Nature',kind:'Animated',extension:'mov',palette:'{"primary":"000000","secondary":"111111","accent":"FFFFFF"}',
    pixel_width:3840,pixel_height:2160,sha256:'b'.repeat(64),byte_count:99,tags:'["A"]',author_name:'X'};
  const copy={extension:'mov',sha256:'c'.repeat(64),byte_count:98};
  const e=catalogEntry(row,'ABCDEF12-0000-0000-0000-000000000000','V',copy);
  for(const clean of [{sha256:'c'.repeat(64),byteCount:99,extension:'mov'},{sha256:'x',byteCount:99,extension:'mov'},{sha256:'b'.repeat(64),byteCount:0,extension:'mov'},{sha256:'b'.repeat(64),byteCount:99,extension:'png'}])
    assert.ok(!validateEntry({...e,remoteAsset:{...e.remoteAsset,clean}}),JSON.stringify(clean));
  assert.ok(validateEntry(e));assert.match(e.remoteAsset.url,/community\/unicode-title-abcdef12\.mov$/);
  assert.ok(!validateEntry({...e,remoteAsset:{...e.remoteAsset,url:'https://evil.example/x.mov'}}));
  assert.ok(!validateEntry({...e,kind:'Static'}));
});

test('large files upload in several parts and are reassembled byte for byte',async()=>{
  const h=harness();await h.init();const original=LIMITS.partSize;LIMITS.partSize=1000;
  try{
    const file=png(4500);const s=await submit(h,file);
    assert.equal((await s.complete()).status,200);
    const stored=h.env.SUBMISSIONS.objects.get(`submissions/${s.id}/original`);
    assert.deepEqual(stored.bytes,file);assert.equal(h.env.SUBMISSIONS.objects.has(`submissions/${s.id}/upload`),false,'temporary assembly removed');
    assert.equal(validateEntry({...catalogEntry({title:'Big',category:'Nature',kind:'Static',extension:'png',palette:'{"primary":"000000","secondary":"000000","accent":"000000"}',
      pixel_width:7680,pixel_height:4320,sha256:'c'.repeat(64),byte_count:LIMITS.appMaxBytes+1,tags:'[]',author_name:'A'},'ABCDEF12-0000-0000-0000-000000000000','V',{extension:'png',sha256:'d'.repeat(64),byte_count:9})}),false,'over the app limit is never published');
  }finally{LIMITS.partSize=original;globalThis.fetch=originalFetch;}
});

// ---------- Aether scenes (0.61) ----------
function scenePackage(media,{ext='png',kind='Static',layers,clock,extraFiles=[]}={}){
  const files=[{role:'media',name:`art.${ext}`,byteCount:media.length,sha256:sha(media)},...extraFiles.map(f=>f.entry)];
  const manifest={format:1,title:'Glow',author:'Lina',kind,depth:false,createdWith:'test',
    layers:layers??[{id:'6C1F6D0E-8E38-4B8B-9F59-3F1C2B3C4D5E',kind:'Snow',isEnabled:true,intensity:0.7,speed:1,reactsToAudio:true},
      {id:'x',kind:'Run Script',isEnabled:true,intensity:1,speed:1,reactsToAudio:false}],
    clock:clock??{isEnabled:true,style:'Editorial',placement:'Bottom Left',color:'Gold',size:9,greetingName:'Secret'},files};
  const json=new TextEncoder().encode(JSON.stringify(manifest));
  const head=new Uint8Array(16);head.set(new TextEncoder().encode('AETHERSCENE1'));
  head[12]=(json.length>>>24)&255;head[13]=(json.length>>>16)&255;head[14]=(json.length>>>8)&255;head[15]=json.length&255;
  const parts=[head,json,media,...extraFiles.map(f=>f.bytes)];
  const all=new Uint8Array(parts.reduce((a,p)=>a+p.length,0));let o=0;for(const p of parts){all.set(p,o);o+=p.length;}
  return all;
}

test('scene metadata needs a picture or video kind, and the magic bytes identify a scene',()=>{
  const file=new Uint8Array(100);
  assert.throws(()=>validateMetadata(meta(file,{extension:'aetherscene'})),/does not say whether/);
  assert.equal(validateMetadata(meta(file,{extension:'aetherscene',sceneKind:'Animated'})).kind,'Animated');
  const head=new Uint8Array(16);head.set(new TextEncoder().encode('AETHERSCENE1'));
  assert.ok(signatureMatches('aetherscene',head));assert.ok(!signatureMatches('aetherscene',png(16)));
});

test('scene settings are cleaned: unknown effects, odd values and names are dropped',()=>{
  const media=png(300), pkg=scenePackage(media);
  const length=((pkg[12]<<24)|(pkg[13]<<16)|(pkg[14]<<8)|pkg[15])>>>0;
  const json=new TextDecoder().decode(pkg.slice(16,16+length));
  const parsed=parseSceneManifest(json,pkg.length,'Static');
  assert.equal(parsed.media.offset,16+length);assert.equal(parsed.media.length,300);assert.equal(parsed.media.extension,'png');
  assert.deepEqual(parsed.scene.layers.map(l=>l.kind),['Snow'],'only known effects survive');
  assert.equal(parsed.scene.layers[0].reactsToAudio,false,'catalog scenes never ask for the microphone');
  assert.equal(parsed.scene.clock.size,2,'size is clamped');assert.equal(parsed.scene.clock.greetingName,'','no names from the package');
  assert.throws(()=>parseSceneManifest(json,pkg.length+1,'Static'),/incomplete/);
  assert.throws(()=>parseSceneManifest(json,pkg.length,'Animated'),/does not match/);
  const bad=JSON.parse(json);bad.files[0].name='../art.png';
  assert.throws(()=>parseSceneManifest(JSON.stringify(bad),pkg.length,'Static'),/unexpected file list/);
  const script=JSON.parse(json);script.files.push({role:'plugin',name:'run.js',byteCount:1,sha256:'a'.repeat(64)});
  assert.throws(()=>parseSceneManifest(JSON.stringify(script),pkg.length+1,'Static'),/not allowed/);
  assert.deepEqual(sanitizeScene({layers:'nope',clock:'x'}),{layers:[]});
});

test('0.63.3 scenes: a preview clip, painted areas and artist sliders are kept, safely',()=>{
  const media=png(300), pkg=scenePackage(media);
  const length=((pkg[12]<<24)|(pkg[13]<<16)|(pkg[14]<<8)|pkg[15])>>>0;
  const m=JSON.parse(new TextDecoder().decode(pkg.slice(16,16+length)));
  m.files.push({role:'clip',name:'clip.mp4',byteCount:1000,sha256:'b'.repeat(64)});
  // The package size is the header, the (now longer) settings and every file.
  const total=json=>16+new TextEncoder().encode(json).length+m.files.reduce((a,f)=>a+f.byteCount,0);
  const clipJSON=JSON.stringify(m);
  const withClip=parseSceneManifest(clipJSON,total(clipJSON),'Static');
  assert.equal(withClip.clip.offset,16+new TextEncoder().encode(clipJSON).length+300);
  assert.equal(withClip.clip.length,1000);assert.equal(withClip.clip.extension,'mp4');
  const big=structuredClone(m);big.files[big.files.length-1].byteCount=41*1024*1024;
  const bigJSON=JSON.stringify(big);
  assert.throws(()=>parseSceneManifest(bigJSON,16+new TextEncoder().encode(bigJSON).length+300+41*1024*1024,'Static'),/too large/);
  const two=structuredClone(m);two.files.push({role:'clip',name:'more.mp4',byteCount:10,sha256:'c'.repeat(64)});
  const twoJSON=JSON.stringify(two);
  assert.throws(()=>parseSceneManifest(twoJSON,16+new TextEncoder().encode(twoJSON).length+1310,'Static'),/not allowed/);
  const values=Buffer.from(new Uint8Array(32*18).fill(128)).toString('base64');
  const scene=sanitizeScene({layers:[
    {kind:'Sound Visualiser',intensity:0.5,speed:1,mask:{values},artistControl:{label:'  Beat\nbars  ',setting:'Strength'}},
    {kind:'Snow',mask:{values:'AAAA'},artistControl:{label:'x',setting:'Volume'}}]});
  assert.deepEqual(scene.layers.map(l=>l.kind),['Sound Visualiser','Snow']);
  assert.equal(scene.layers[0].mask.values,values,'a 32 × 18 mask is kept');
  assert.deepEqual(scene.layers[0].artistControl,{label:'Beat bars',setting:'Strength'},'labels become one short line');
  assert.equal(scene.layers[1].mask,undefined,'a mask of the wrong size is dropped');
  assert.equal(scene.layers[1].artistControl,undefined,'an unknown slider setting is dropped');
});

test('a scene goes from upload to review to a catalog entry with its picture and settings',async()=>{
  const h=harness();await h.init();
  try{
    const media=png(4000), pkg=scenePackage(media);
    const s=await submit(h,pkg,{extension:'aetherscene',sceneKind:'Static'});
    assert.equal((await s.complete()).status,200,'a well-formed scene passes the stored-file checks');
    const scene=await (await h.adminCall(`admin/submissions/${s.id}/scene`)).json();
    assert.deepEqual(scene.scene.layers.map(l=>l.kind),['Snow']);assert.equal(scene.media.extension,'png');
    const file=await h.adminCall(`admin/submissions/${s.id}/file`);
    assert.equal(file.headers.get('Content-Type'),'image/png','review shows the picture, not the package');
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()),media);
    await h.adminCall('admin/settings/publishing','PUT',{value:'on'});
    const r=await (await h.approve(s.id)).json();
    assert.equal(r.status,'published');
    const catalog=JSON.parse(new TextDecoder().decode(h.env.CATALOG.objects.get('catalog.json').bytes));
    const entry=catalog.wallpapers.find(w=>w.title==='Quiet Harbour');
    assert.ok(validateEntry(entry));
    const marked=h.marks.get(s.id);
    assert.match(entry.remoteAsset.url,/\.jpg$/);assert.equal(entry.remoteAsset.sha256,sha(marked));assert.deepEqual(entry.remoteAsset.clean,{sha256:sha(media),byteCount:4000,extension:'png'});
    assert.equal(entry.scene.clock.style,'Editorial');assert.equal(entry.sceneLayers,undefined,'older apps never see unknown effect names');
    const stored=h.env.CATALOG.objects.get(new URL(entry.remoteAsset.url).pathname.slice(1));
    assert.deepEqual(stored.bytes,marked,'only the watermarked picture is published');
    assert.deepEqual(h.env.SUBMISSIONS.objects.get(`originals/${entry.id.toLowerCase()}/${sha(media)}`).bytes,media,'the picture without its package is kept privately');
    assert.ok(!h.env.SUBMISSIONS.objects.has(`submissions/${s.id}/scene.json`));
  }finally{globalThis.fetch=originalFetch;}
});

test('a scene whose picture is not really an image is refused at upload',async()=>{
  const h=harness();await h.init();
  try{
    const fake=new TextEncoder().encode('#!/bin/sh echo not a picture at all, just text pretending');
    const s=await submit(h,scenePackage(fake),{extension:'aetherscene',sceneKind:'Static'});
    const r=await s.complete();assert.equal(r.status,400);assert.match((await r.json()).error,/not valid/);
    assert.equal(h.env.SUBMISSIONS.objects.size,0,'nothing is kept');
  }finally{globalThis.fetch=originalFetch;}
});

// ---------- Focus point (0.64.3) ----------
test('focus point: only two numbers from 0 to 1, rounded, or nothing',()=>{
  const file=png(4000);
  assert.equal(validateMetadata(meta(file)).focus_x,null,'not marked');
  const marked=validateMetadata(meta(file,{focusPoint:{x:0.42345,y:0.31}}));
  assert.equal(marked.focus_x,0.423);assert.equal(marked.focus_y,0.31);
  assert.deepEqual(cleanFocus(null),null);assert.deepEqual(cleanFocus({x:0,y:1}),{x:0,y:1});
  for(const bad of [{x:1.2,y:0.5},{x:-0.1,y:0.5},{x:'0.5',y:0.5},{x:0.5},{x:NaN,y:0.5},{x:Infinity,y:0},'centre',[0.5,0.5]])
    assert.throws(()=>validateMetadata(meta(file,{focusPoint:bad})),/subject position/);
});

test('focus point: catalog entry carries it only when marked, and the check refuses bad shapes',()=>{
  const row={title:'Fox',category:'Animal',kind:'Static',extension:'png',palette:'{"primary":"000000","secondary":"000000","accent":"000000"}',
    pixel_width:3840,pixel_height:2160,sha256:'b'.repeat(64),byte_count:100,tags:'[]',author_name:'A'};
  const copy={extension:'png',sha256:'c'.repeat(64),byte_count:98};
  assert.equal('focusPoint' in catalogEntry(row,'ABCDEF12-0000-0000-0000-000000000000','V',copy),false);
  const e=catalogEntry({...row,focus_x:0.7,focus_y:0.2},'ABCDEF12-0000-0000-0000-000000000000','V',copy);
  assert.deepEqual(e.focusPoint,{x:0.7,y:0.2});assert.ok(validateEntry(e));
  for(const bad of [{x:0.7},{x:2,y:0.2},{x:'0.7',y:0.2},null,{x:0.1,y:0.2,z:1}])
    assert.equal(validateEntry({...e,focusPoint:bad}),false,JSON.stringify(bad));
});

test('focus point: artist marks it, reviewer moves it, the published entry has the reviewer’s point',async()=>{
  const h=harness();await h.init();
  try{
    const s=await submit(h,png(4096),{focusPoint:{x:0.2,y:0.8}});await s.complete();
    let list=await (await h.adminCall('admin/submissions')).json();
    assert.deepEqual(list.submissions[0].focusPoint,{x:0.2,y:0.8});
    assert.equal((await h.adminCall(`admin/submissions/${s.id}`,'PATCH',{focusPoint:{x:5,y:0}})).status,400,'bad values refused');
    assert.equal((await h.adminCall(`admin/submissions/${s.id}`,'PATCH',{title:'Renamed'})).status,200);
    list=await (await h.adminCall('admin/submissions')).json();
    assert.deepEqual(list.submissions[0].focusPoint,{x:0.2,y:0.8},'leaving the key out keeps the point');
    assert.equal((await h.adminCall(`admin/submissions/${s.id}`,'PATCH',{focusPoint:{x:0.65,y:0.4}})).status,200);
    await h.adminCall('admin/settings/publishing','PUT',{value:'on'});
    await h.approve(s.id);
    const catalog=JSON.parse(await (await h.env.CATALOG.get('catalog.json')).text());
    assert.deepEqual(catalog.wallpapers[1].focusPoint,{x:0.65,y:0.4});
    assert.equal('focusPoint' in catalog.wallpapers[0],false,'other entries untouched');

    // A reviewer can also clear it: the next submission is published without the key.
    const t=await submit(h,png(5000),{title:'Clear Sky',focusPoint:{x:0.1,y:0.1}});await t.complete();
    assert.equal((await h.adminCall(`admin/submissions/${t.id}`,'PATCH',{focusPoint:null})).status,200);
    await h.approve(t.id);
    const after=JSON.parse(await (await h.env.CATALOG.get('catalog.json')).text());
    assert.equal('focusPoint' in after.wallpapers[2],false);
  }finally{globalThis.fetch=originalFetch;}
});

test('focus point: the owner marks and clears an existing catalog wallpaper from the Library',async()=>{
  const h=harness();await h.init();
  try{
    const read=async()=>JSON.parse(await (await h.env.CATALOG.get('catalog.json')).text());
    const id=existing.id.toLowerCase();
    let r=await h.adminCall(`admin/catalog/${id}/focus`,'PUT',{focusPoint:{x:0.3,y:0.6}});
    assert.equal(r.status,200);assert.deepEqual(await r.json(),{focusPoint:{x:0.3,y:0.6},changed:true});
    let c=await read();assert.deepEqual(c.wallpapers[0].focusPoint,{x:0.3,y:0.6});assert.equal(c.wallpapers[0].title,'Violet Current');
    const backups=[...h.env.CATALOG.objects.keys()].filter(k=>k.startsWith('catalog-backups/'));
    assert.equal(backups.length,1,'previous catalog backed up');
    assert.equal(JSON.parse(new TextDecoder().decode(h.env.CATALOG.objects.get(backups[0]).bytes)).wallpapers[0].focusPoint,undefined);
    r=await h.adminCall(`admin/catalog/${id}/focus`,'PUT',{focusPoint:{x:0.3,y:0.6}});
    assert.equal((await r.json()).changed,false,'saving the same point writes nothing');
    assert.equal((await h.adminCall(`admin/catalog/${id}/focus`,'PUT',{focusPoint:{x:'a',y:0}})).status,400);
    assert.equal((await h.adminCall('admin/catalog/00000000-0000-0000-0000-000000000000/focus','PUT',{focusPoint:null})).status,404);
    r=await h.adminCall(`admin/catalog/${id}/focus`,'PUT',{focusPoint:null});
    assert.equal((await r.json()).focusPoint,null);
    c=await read();assert.equal('focusPoint' in c.wallpapers[0],false,'cleared');
    assert.equal((await h.call(`admin/catalog/${id}/focus`,'PUT',{focusPoint:null})).status,403,'admins only');
    assert.equal((await h.call(`admin/catalog/${id}/focus`,'PUT',{focusPoint:null},{'Cf-Access-Jwt-Assertion':'x',Origin:'https://evil.example'})).status,403);
  }finally{globalThis.fetch=originalFetch;}
});

test('take down: the entry leaves the catalog, artist files are deleted, the artist is told, the submission reads as removed',async()=>{
  const h=harness();await h.init();
  try{
    await h.adminCall('admin/settings/publishing','PUT',{value:'on'});
    const s=await submit(h,png(4100));await s.complete();
    await h.approve(s.id);
    let catalog=JSON.parse(await (await h.env.CATALOG.get('catalog.json')).text());
    const entry=catalog.wallpapers[1];const path=u=>new URL(u).pathname.slice(1);
    assert.ok(h.env.CATALOG.objects.has(path(entry.remoteAsset.url)));
    assert.equal((await h.adminCall('admin/catalog/NOPE-1/remove','POST',{})).status,404);
    const r=await (await h.adminCall(`admin/catalog/${entry.id.toLowerCase()}/remove`,'POST',{reason:'We received a copyright report.',notify:true})).json();
    assert.equal(r.removed,entry.id);assert.equal(r.submission,s.id);assert.equal(r.email,'sent');
    catalog=JSON.parse(await (await h.env.CATALOG.get('catalog.json')).text());
    assert.deepEqual(catalog.wallpapers.map(w=>w.id),[existing.id],'only the artist entry is gone');
    assert.ok(!h.env.CATALOG.objects.has(path(entry.remoteAsset.url))&&!h.env.CATALOG.objects.has(path(entry.remoteAsset.thumbnailURL)),'artist files deleted');
    assert.ok(![...h.env.SUBMISSIONS.objects.keys()].some(k=>k.startsWith('originals/')),'and the private original');
    assert.ok([...h.env.CATALOG.objects.keys()].filter(k=>k.startsWith('catalog-backups/')).length>=2,'catalog backed up before the change');
    const mail=h.emails.at(-1);assert.match(mail.subject,/has been removed from Aether/);assert.ok(mail.text.includes('copyright report'));assert.equal(mail.to[0],'lina@example.com');
    const row=(await (await h.adminCall('admin/submissions')).json()).submissions.find(x=>x.id===s.id);
    assert.equal(row.status,'withdrawn');assert.equal(row.removed,true);assert.equal(row.refusalReason,'We received a copyright report.');
    // Aether's own wallpaper: entry removed, its files kept, nobody emailed.
    const before=h.emails.length;
    const own=await (await h.adminCall(`admin/catalog/${existing.id}/remove`,'POST',{notify:true})).json();
    assert.equal(own.submission,null);assert.equal(h.emails.length,before);
    assert.equal(JSON.parse(await (await h.env.CATALOG.get('catalog.json')).text()).wallpapers.length,0);
  }finally{globalThis.fetch=originalFetch;}
});

test('test publish: real copies and a checked entry, but the live catalog, the submission and the artist are untouched',async()=>{
  const h=harness();await h.init();
  try{
    const file=png(4200);const s=await submit(h,file);await s.complete();
    const before=await (await h.env.CATALOG.get('catalog.json')).text(), sent=h.emails.length;
    assert.equal((await h.adminCall(`admin/submissions/${s.id}/test-publish`,'POST',{})).status,400,'needs the watermarked copy');
    await h.mark(s.id);
    const r=await (await h.adminCall(`admin/submissions/${s.id}/test-publish`,'POST',{})).json();
    assert.ok(r.checks.length>=4,JSON.stringify(r));assert.match(r.entry.remoteAsset.url,/\/community-test\//);assert.ok(validateEntry(r.entry));
    const path=u=>new URL(u).pathname.slice(1);
    assert.deepEqual(h.env.CATALOG.objects.get(path(r.entry.remoteAsset.url)).bytes,h.marks.get(s.id));
    assert.ok(![...h.env.CATALOG.objects.values()].some(o=>sha(o.bytes)===sha(file)),'a test never makes the clean file public');
    assert.equal(await (await h.env.CATALOG.get('catalog.json')).text(),before,'live catalog unchanged');
    const testCatalog=JSON.parse(await (await h.env.CATALOG.get('catalog-test.json')).text());
    assert.equal(testCatalog.wallpapers.length,2);assert.equal(testCatalog.wallpapers[1].id,r.entry.id);
    assert.equal(h.emails.length,sent+1);assert.equal(h.emails.at(-1).to[0],'contact@aetherart.app');assert.match(h.emails.at(-1).subject,/^\[Test\]/);
    assert.ok(h.emails.at(-1).html.includes('<img src="https://pub-'),'preview picture in the email');
    assert.equal((await (await h.adminCall('admin/submissions')).json()).submissions[0].status,'pending');
    assert.ok(h.env.SUBMISSIONS.objects.size>0,'staged files kept for the real decision');
    const cleared=await (await h.adminCall('admin/test-publish','DELETE')).json();
    assert.equal(cleared.removed,2);assert.ok(!h.env.CATALOG.objects.has('catalog-test.json'));
    assert.ok(![...h.env.CATALOG.objects.keys()].some(k=>k.startsWith('community-test/')));
    assert.equal((await h.call(`admin/submissions/${s.id}/test-publish`,'POST',{})).status,403,'admin only');
  }finally{globalThis.fetch=originalFetch;}
});

test('emails: new wording, the review link, and only our own pictures',async()=>{
  const {templates,sendEmail}=await import('../server/email.js');
  const row={id:'x',title:'T',author_name:'A',kind:'Static',category:'Nature',pixel_width:3840,pixel_height:2160,ai_tools:'no'};
  assert.match(templates.adminNotice(row).text,/admin\/#review/);
  assert.match(templates.live(row).text,/Community section/);
  assert.doesNotMatch(templates.live(row).text,/Discover/);
  const bodies=[];globalThis.fetch=async(u,init)=>{bodies.push(JSON.parse(init.body));return Response.json({});};
  try{
    await sendEmail({RESEND_API_KEY:'k'},{to:'a@b.co',subject:'s',text:'t',image:'https://evil.example/x.jpg'});
    await sendEmail({RESEND_API_KEY:'k'},{to:'a@b.co',subject:'s',text:'t',image:'https://cdn.aetherart.app/community/x-1.jpg'});
    assert.ok(!bodies[0].html.includes('<img'));assert.ok(bodies[1].html.includes('<img src="https://cdn.aetherart.app/community/x-1.jpg"'));
  }finally{globalThis.fetch=originalFetch;}
});

test('artist accounts: work sent while logged in is credited from the profile; the open form can be switched off',async()=>{
  const h=harness();await h.init();
  try{
    const token='c'.repeat(64), id='a'.repeat(32);
    h.env.DB.sql.prepare("INSERT INTO artists(id,email,name,website) VALUES(?,?,?,?)").run(id,'mira@example.com','Mira Sol','https://mira.example');
    h.env.DB.sql.prepare("INSERT INTO artist_sessions(token_hash,email,expires_at) VALUES(?,?,datetime('now','+1 day'))").run(sha(token),'mira@example.com');
    const cookie={Cookie:`__Host-aether_artist=${token}`};
    let status=await (await h.call('submissions/status','GET',undefined,cookie)).json();
    assert.deepEqual(status,{open:true,openForm:true,signedIn:true,needsProfile:false});
    const file=png(4300);
    const created=await h.call('submissions','POST',meta(file,{authorName:'Someone Else',authorEmail:'other@example.com'}),cookie);
    assert.equal(created.status,201);const sub=await created.json();
    const row=h.env.DB.sql.prepare('SELECT author_name,author_email,author_url,artist_id FROM submissions WHERE id=?').get(sub.id);
    assert.deepEqual({...row},{author_name:'Mira Sol',author_email:'mira@example.com',author_url:'https://mira.example',artist_id:id});
    assert.equal((await h.adminCall('admin/settings/open-form','PUT',{value:'off'})).status,200);
    assert.equal((await h.call('submissions','POST',meta(png(4400)),{'CF-Connecting-IP':'192.0.2.50'})).status,401,'anonymous form is closed');
    assert.equal((await h.call('submissions','POST',meta(png(4500)),{...cookie,'CF-Connecting-IP':'192.0.2.51'})).status,201,'accounts still submit');
    status=await (await h.call('submissions/status')).json();assert.equal(status.openForm,false);assert.equal(status.signedIn,false);
    h.env.DB.sql.exec("UPDATE artists SET status='blocked'");
    assert.equal((await h.call('submissions','POST',meta(png(4600)),{...cookie,'CF-Connecting-IP':'192.0.2.52'})).status,403);
    assert.equal((await (await h.adminCall('admin/submissions')).json()).openForm,'off');
  }finally{globalThis.fetch=originalFetch;}
});
