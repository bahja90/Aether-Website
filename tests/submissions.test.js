import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {handle} from '../server/community.js';
import {validateMetadata,validateEntry,catalogEntry,signatureMatches} from '../server/submissions.js';

const originalFetch=globalThis.fetch;
function db(){const sql=new DatabaseSync(':memory:');for(const f of ['0001-community.sql','0002-submissions.sql'])sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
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
}

const ORIGIN='https://aetherart.app';
const existing={id:'9E102661-4420-58D3-881D-4FB2E3C78AA9',title:'Violet Current',collection:'Aether Originals',category:'Abstract',kind:'Static',palette:{primary:'261E46',secondary:'261E46',accent:'80B6C4'},
  variants:[{id:'3E6FD2AE-F335-59C1-9498-A0616AD1C856',pixelWidth:5504,pixelHeight:3072,label:'5504 × 3072'}],isFavorite:false,playbackRate:1,contentOrigin:'catalog',
  remoteAsset:{url:'https://pub-d4eb33962237430cb93ba7ef5996bdda.r2.dev/violet-current.png',thumbnailURL:'https://pub-d4eb33962237430cb93ba7ef5996bdda.r2.dev/violet-current-preview.jpg',sha256:'a'.repeat(64),byteCount:10},tags:['Abstract'],author:'Aether'};

function png(size){const b=new Uint8Array(size);b.set([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]);for(let i=8;i<size;i++)b[i]=i%251;return b;}
const jpeg=()=>{const b=new Uint8Array(500);b.set([0xFF,0xD8,0xFF,0xE0]);return b;};
const sha=b=>createHash('sha256').update(b).digest('hex');
const meta=(file,extra={})=>({authorName:'Lina Artist',authorEmail:'lina@example.com',authorURL:'https://lina.example',title:'Quiet Harbour',category:'Landscape',
  tags:['Sea','Night','sea'],description:'Painted in Krita.',aiTools:'no',rights:true,extension:'png',byteCount:file.length,sha256:sha(file),pixelWidth:3840,pixelHeight:2160,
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
  return {env,emails,call,adminCall,async init(){admin=await adminSetup();}};
}

async function submit(h,file,extra={}){
  const created=await h.call('submissions','POST',meta(file,extra));assert.equal(created.status,201,await created.clone().text());
  const {id,token}=await created.json();const t={'X-Upload-Token':token};
  assert.equal((await h.call(`submissions/${id}/file`,'PUT',file,{...t,'Content-Length':String(file.length),'Content-Type':'image/png'})).status,200);
  assert.equal((await h.call(`submissions/${id}/thumbnail`,'PUT',jpeg(),{...t,'Content-Type':'image/jpeg'})).status,200);
  return {id,token,complete:()=>h.call(`submissions/${id}/complete`,'POST',{},t)};
}

test('metadata validation explains each problem',()=>{
  const file=png(4000);
  assert.deepEqual(validateMetadata(meta(file)).tags,['Sea','Night'],'tags are trimmed and de-duplicated');
  for(const [extra,pattern] of [[{authorEmail:'nope'},/email/],[{pixelWidth:1280,pixelHeight:720},/1920 × 1080/],[{rights:false},/Confirm/],[{aiTools:undefined},/AI tools/],
    [{extension:'exe'},/PNG/],[{tags:['a','b','c','d','e','f']},/5 tags/],[{category:'Weapons'},/category/],[{authorURL:'javascript:alert(1)'},/https/],[{byteCount:200*1024*1024},/95 MB/]])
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
    assert.match(h.emails[0].subject,/We received “Quiet Harbour”/);
    assert.equal((await h.call(`submissions/${s.id}/complete`,'POST',{},{'X-Upload-Token':s.token})).status,403,'token is single-use');

    let list=await (await h.adminCall('admin/submissions')).json();
    assert.equal(list.publishing,'off');assert.equal(list.submissions[0].status,'pending');assert.equal(list.submissions[0].aiTools,'no');
    assert.equal(list.submissions[0].authorEmail,'lina@example.com');assert.equal('ip_hash' in list.submissions[0],false);
    const thumb=await h.adminCall(`admin/submissions/${s.id}/thumbnail`);assert.equal(thumb.headers.get('content-type'),'image/jpeg');
    const part=await h.adminCall(`admin/submissions/${s.id}/file`);assert.equal(part.status,200);assert.equal(part.headers.get('accept-ranges'),'bytes');
    assert.equal((await h.adminCall(`admin/submissions/${s.id}`,'PATCH',{title:'Quiet Harbour at Night',tags:['Sea']})).status,200);

    const approved=await (await h.adminCall(`admin/submissions/${s.id}/approve`,'POST',{})).json();
    assert.equal(approved.waiting,true);
    let catalog=JSON.parse(await (await h.env.CATALOG.get('catalog.json')).text());assert.equal(catalog.wallpapers.length,1,'nothing published while off');
    assert.equal(h.emails.length,2,'no live email yet');

    const on=await (await h.adminCall('admin/settings/publishing','PUT',{value:'on'})).json();
    assert.equal(on.published,1);assert.equal(on.remaining,0);
    catalog=JSON.parse(await (await h.env.CATALOG.get('catalog.json')).text());
    const entry=catalog.wallpapers[1];
    assert.equal(catalog.wallpapers[0].id,existing.id,'existing entries kept in order');
    assert.equal(entry.title,'Quiet Harbour at Night');assert.equal(entry.author,'Lina Artist');assert.deepEqual(entry.tags,['Sea']);assert.equal(entry.category,'Landscape');
    assert.equal(entry.remoteAsset.sha256,sha(file));assert.equal(entry.remoteAsset.byteCount,file.length);
    assert.match(entry.remoteAsset.url,/^https:\/\/pub-d4eb33962237430cb93ba7ef5996bdda\.r2\.dev\/community\/quiet-harbour-at-night-[0-9a-f]{8}\.png$/);
    assert.ok(validateEntry(entry));
    const path=u=>new URL(u).pathname.slice(1);
    assert.deepEqual(h.env.CATALOG.objects.get(path(entry.remoteAsset.url)).bytes,file);
    assert.ok(h.env.CATALOG.objects.has(path(entry.remoteAsset.thumbnailURL)));
    assert.ok([...h.env.CATALOG.objects.keys()].some(k=>k.startsWith('catalog-backups/')),'previous catalog backed up');
    assert.equal(h.env.CATALOG.objects.get('catalog.json').httpMetadata.cacheControl,'public, max-age=60');
    assert.equal(h.env.SUBMISSIONS.objects.size,0,'staging emptied');
    assert.match(h.emails[2].subject,/is now live in Aether/);assert.equal(h.emails[2].to[0],'lina@example.com');
    list=await (await h.adminCall('admin/submissions')).json();assert.equal(list.submissions[0].status,'published');assert.equal(list.submissions[0].wallpaperID,entry.id);
    assert.equal((await h.adminCall(`admin/submissions/${s.id}/thumbnail`)).status,200,'published preview served from public bucket');

    // With publishing on, approval publishes straight away.
    const second=await submit(h,png(5000),{title:'Second Light'});await second.complete();
    const r=await (await h.adminCall(`admin/submissions/${second.id}/approve`,'POST',{})).json();
    assert.equal(r.status,'published');assert.equal(JSON.parse(await (await h.env.CATALOG.get('catalog.json')).text()).wallpapers.length,3);
    assert.equal((await h.adminCall(`admin/submissions/${second.id}/approve`,'POST',{})).status,409,'cannot decide twice');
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
    assert.equal((await h.call(`submissions/${created.id}/file`,'PUT',file,{'X-Upload-Token':'0'.repeat(64),'Content-Length':String(file.length)})).status,403,'wrong token');
    assert.equal((await h.call(`submissions/${created.id}/file`,'PUT',png(2047),{'X-Upload-Token':created.token,'Content-Length':'2047'})).status,400,'wrong size');
    const tampered=png(2048);tampered[100]^=1;
    assert.equal((await h.call(`submissions/${created.id}/file`,'PUT',tampered,{'X-Upload-Token':created.token,'Content-Length':'2048'})).status,400,'checksum mismatch');
    assert.equal((await h.call(`submissions/${created.id}/complete`,'POST',{},{'X-Upload-Token':created.token})).status,400,'incomplete upload');

    const fake=jpeg();const disguised=new Uint8Array(2048);disguised.set(fake);
    const s=await submit(h,disguised);
    assert.equal((await s.complete()).status,400,'JPEG bytes named .png are rejected');
    assert.equal(h.env.DB.sql.prepare('SELECT count(*) n FROM submissions WHERE id=?').get(s.id).n,0);

    for(let i=0;i<4;i++)assert.equal((await h.call('submissions','POST',meta(png(100+i)))).status,201);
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
  const e=catalogEntry(row,'ABCDEF12-0000-0000-0000-000000000000','V');
  assert.ok(validateEntry(e));assert.match(e.remoteAsset.url,/community\/unicode-title-abcdef12\.mov$/);
  assert.ok(!validateEntry({...e,remoteAsset:{...e.remoteAsset,url:'https://evil.example/x.mov'}}));
  assert.ok(!validateEntry({...e,kind:'Static'}));
});
