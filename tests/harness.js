// Shared stand-ins for the security tests: D1 on SQLite and R2 in memory. Unlike the simpler ones in
// the older tests, every call yields first, so requests sent together really interleave (races show up),
// and the bucket has etags and conditional writes like R2.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {handle} from '../server/community.js';

export const ORIGIN='https://aetherart.app';
export const CATALOG_ID='9e102661-4420-58d3-881d-4fb2e3c78aa9';
const tick=()=>new Promise(resolve=>setImmediate(resolve));

export function database(){
  const sql=new DatabaseSync(':memory:'), folder=new URL('../migrations/',import.meta.url);
  for(const f of readdirSync(folder).sort())sql.exec(readFileSync(new URL(f,folder),'utf8'));
  const db={sql,calls:0,prepare(query){
    const st=sql.prepare(query);
    const api=args=>({run_(){return st.run(...args);},
      async first(){db.calls++;await tick();return st.get(...args)||null;},
      async all(){db.calls++;await tick();return {results:st.all(...args)};},
      async run(){db.calls++;await tick();return {meta:{changes:st.run(...args).changes}};}});
    return {bind:(...a)=>api(a),...api([])};
  },async batch(list){db.calls++;await tick();sql.exec('BEGIN');try{const r=list.map(s=>({meta:{changes:s.run_().changes}}));sql.exec('COMMIT');return r;}catch(e){sql.exec('ROLLBACK');throw e;}}};
  return db;
}
const bytesOf=async body=>typeof body==='string'?new TextEncoder().encode(body):new Uint8Array(await new Response(body).arrayBuffer());
export class Bucket{
  objects=new Map();uploads=new Map();version=0;
  async put(key,body,options={}){
    const bytes=await bytesOf(body);await tick();
    if(options.sha256&&createHash('sha256').update(bytes).digest('hex')!==options.sha256)throw new Error('sha256 mismatch');
    if(options.onlyIf?.etagMatches&&this.objects.get(key)?.etag!==options.onlyIf.etagMatches)return null;
    const object={bytes,httpMetadata:options.httpMetadata||{},etag:`e${++this.version}`};this.objects.set(key,object);return object;
  }
  async get(key,{range}={}){
    await tick();const o=this.objects.get(key);if(!o)return null;
    const bytes=range?o.bytes.slice(range.offset,range.offset+range.length):o.bytes;
    return {size:o.bytes.length,etag:o.etag,httpMetadata:o.httpMetadata,body:new Response(bytes).body,text:async()=>new TextDecoder().decode(bytes),arrayBuffer:async()=>bytes.slice().buffer};
  }
  async delete(keys){await tick();for(const k of [].concat(keys))this.objects.delete(k);}
  async list({prefix=''}={}){return {objects:[...this.objects.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key})),truncated:false};}
  async createMultipartUpload(key,options={}){const uploadId=`u${++this.version}`;this.uploads.set(uploadId,{parts:new Map(),httpMetadata:options.httpMetadata});return {uploadId,key};}
  resumeMultipartUpload(key,uploadId){const bucket=this;return {
    async uploadPart(n,body){const bytes=await bytesOf(body);bucket.uploads.get(uploadId).parts.set(n,bytes);return {partNumber:n,etag:`p${n}`};},
    async complete(parts){await tick();const u=bucket.uploads.get(uploadId);if(!u)throw new Error('no such upload');bucket.uploads.delete(uploadId);
      bucket.objects.set(key,{bytes:new Uint8Array(Buffer.concat(parts.map(p=>u.parts.get(p.partNumber)))),httpMetadata:u.httpMetadata,etag:`e${++bucket.version}`});},
    async abort(){bucket.uploads.delete(uploadId);}};}
}

const existing={id:CATALOG_ID.toUpperCase(),title:'Violet Current',collection:'Aether Originals',category:'Abstract',kind:'Static',palette:{},author:'Aether',
  variants:[{id:'V',pixelWidth:5504,pixelHeight:3072,label:''}],contentOrigin:'catalog',tags:[],
  remoteAsset:{url:'https://cdn.aetherart.app/violet.png',thumbnailURL:'https://cdn.aetherart.app/violet-preview.jpg',sha256:'a'.repeat(64),byteCount:10}};
export const png=size=>{const b=new Uint8Array(size);b.set([0x89,0x50,0x4E,0x47]);for(let i=8;i<size;i++)b[i]=i%251;return b;};
export const jpeg=(size=500)=>{const b=new Uint8Array(size);b.set([0xFF,0xD8,0xFF,0xE0]);return b;};
export const meta=(file,extra={})=>({authorName:'Lina Artist',authorEmail:'lina@example.com',title:'Quiet Harbour',category:'Nature',tags:[],aiTools:'no',rights:true,agreement:'2026-12-11',
  extension:'png',byteCount:file.length,sha256:createHash('sha256').update(file).digest('hex'),pixelWidth:3840,pixelHeight:2160,palette:{primary:'102030',secondary:'405060',accent:'A0B0C0'},...extra});

/** Uploads `file` as the watermarked copy of `target`; returns its bytes. */
export async function markCopy(send,target,file,extension='jpg'){
  const about={byteCount:file.length,sha256:createHash('sha256').update(file).digest('hex'),extension};
  const begun=await send(`admin/marked/${target}`,'POST',about);if(begun.status!==201)throw new Error(await begun.text());
  const {uploadId,partSize,parts}=await begun.json(), sent=[];
  for(let n=1;n<=parts;n++)sent.push(await (await send(`admin/marked/${target}/part?part=${n}&upload=${encodeURIComponent(uploadId)}`,'PUT',file.slice((n-1)*partSize,n*partSize))).json());
  const done=await send(`admin/marked/${target}/complete`,'POST',{...about,uploadId,parts:sent});if(done.status!==200)throw new Error(await done.text());
  return file;
}

/** A fresh site: `call` is a visitor's request, `admin` the owner's, `mail` every email sent. */
export async function site(t){
  const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
  const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'k'}, enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const unsigned=`${enc({alg:'RS256',kid:'k'})}.${enc({iss:'https://test.cloudflareaccess.com',aud:['aud'],email:'contact@aetherart.app',exp:Date.now()/1000+600})}`;
  const assertion=`${unsigned}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(unsigned))).toString('base64url')}`;
  const env={DB:database(),RATE_LIMIT_SALT:'salt',SUBMISSIONS:new Bucket(),CATALOG:new Bucket(),RESEND_API_KEY:'k',ACCESS_TEAM_DOMAIN:'test.cloudflareaccess.com',ACCESS_AUD:'aud',ADMIN_EMAIL:'contact@aetherart.app'};
  await env.CATALOG.put('catalog.json',JSON.stringify({version:3,wallpapers:[existing]}));
  const mail=[], original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
  globalThis.fetch=async(url,init)=>{
    if(String(url).includes('/certs'))return Response.json({keys:[jwk]});
    if(String(url).startsWith('https://api.resend.com')){mail.push(JSON.parse(init.body));return Response.json({id:'e'});}
    if(String(url).endsWith('/catalog.json'))return new Response((await env.CATALOG.get('catalog.json')).body);
    throw new Error('unexpected fetch '+url);
  };
  const call=(path,{method='GET',payload,ip='192.0.2.7',cookie,headers={}}={})=>handle(new Request(`${ORIGIN}/api/${path}`,{method,
    headers:{Origin:ORIGIN,'CF-Connecting-IP':ip,...(payload!==undefined&&!(payload instanceof Uint8Array)?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...headers},
    body:payload===undefined?undefined:payload instanceof Uint8Array?payload:JSON.stringify(payload)}),env);
  const admin=(path,method='GET',payload)=>call(path,{method,payload,headers:{'Cf-Access-Jwt-Assertion':assertion}});
  const cookies=r=>r.headers.getSetCookie().filter(c=>!/Max-Age=0/.test(c)).map(c=>c.split(';')[0]).join('; ');
  const logIn=async(email,ip='192.0.2.50')=>{
    const asked=await call('artist/sign-in',{method:'POST',payload:{email},ip});if(asked.status!==200)throw new Error(await asked.text());
    const code=mail.filter(m=>m.to[0]===email).at(-1).subject.slice(0,6);
    const r=await call('artist/verify',{method:'POST',payload:{email,code},ip});if(r.status!==200)throw new Error(await r.text());
    return cookies(r);
  };
  const upload=async(file,{extra,cookie,ip,complete=true}={})=>{
    const created=await call('submissions',{method:'POST',payload:meta(file,extra),cookie,ip});if(created.status!==201)throw new Error(await created.text());
    const {id,token}=await created.json(), headers={'X-Upload-Token':token};
    await call(`submissions/${id}/file?part=1`,{method:'PUT',payload:file,ip,headers:{...headers,'Content-Length':String(file.length)}});
    await call(`submissions/${id}/thumbnail`,{method:'PUT',payload:jpeg(),ip,headers});
    const finish=()=>call(`submissions/${id}/complete`,{method:'POST',payload:{},ip,headers});
    if(complete){const r=await finish();if(r.status!==200)throw new Error(await r.text());}
    return {id,token,finish,headers};
  };
  // The Observatory's watermarked copy: made by the owner before a work can be approved.
  const mark=(id,type='submission',file=jpeg(900+Math.floor(Math.random()*9000)),extension='jpg')=>markCopy((path,method,payload)=>call(path,{method,payload,
    headers:{'Cf-Access-Jwt-Assertion':assertion,...(payload instanceof Uint8Array?{'Content-Length':String(payload.length)}:{})}}),`${type}/${id}`,file,extension);
  const approve=async id=>{await mark(id);return admin(`admin/submissions/${id}/approve`,'POST',{});};
  return {mark,approve,env,sql:env.DB.sql,mail,call,admin,logIn,upload,cookies,catalog:async()=>JSON.parse(await (await env.CATALOG.get('catalog.json')).text())};
}
