import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handle} from '../server/community.js';
import {requireAdmin} from '../server/access.js';
const id='00000000-0000-0000-0000-000000000001';
const originalFetch=globalThis.fetch;
function db(){const sql=new DatabaseSync(':memory:');for(const m of ['0001-community.sql','0004-keeps.sql'])sql.exec(readFileSync(new URL('../migrations/'+m,import.meta.url),'utf8'));return {sql,prepare(query){const statement=sql.prepare(query);return {bind(...args){return {async first(){return statement.get(...args)||null;},async all(){return {results:statement.all(...args)};},async run(){const result=statement.run(...args);return {meta:{changes:result.changes}};}}},async all(){return {results:statement.all()};},async first(){return statement.get()||null;}}},async batch(statements){sql.exec('BEGIN');try{const results=[];for(const s of statements)results.push(await s.run());sql.exec('COMMIT');return results;}catch(e){sql.exec('ROLLBACK');throw e;}}};}
function request(path,method='GET',payload,client=id){return new Request('https://aetherart.app/api/'+path,{method,headers:{'Content-Type':'application/json','X-Aether-Client':client,'CF-Connecting-IP':'192.0.2.1'},body:payload?JSON.stringify(payload):undefined});}
const env=()=>({DB:db(),RATE_LIMIT_SALT:'test-only-salt'});
test('admin fails closed when not configured and refuses forged identity',async()=>{await assert.rejects(()=>requireAdmin(new Request('https://aetherart.app/admin/'),{}));const r=await handle(request('admin/overview'),env());assert.equal(r.status,403);});
test('ratings upsert one vote, average correctly, reject invalid stars and unknown content; reports and deletion',async()=>{
 globalThis.fetch=async()=>Response.json({version:3,wallpapers:[{id,title:'Test',kind:'Static'}]});
 try {const e=env();for(const stars of [5,3])assert.equal((await handle(request('ratings','POST',{wallpaperID:id,stars}),e)).status,200);
 let data=await (await handle(request('ratings'),e)).json();assert.equal(data.ratings[0].count,1);assert.equal(data.ratings[0].average,3);
 assert.equal((await handle(request('ratings','POST',{wallpaperID:id,stars:6}),e)).status,400);
 assert.equal((await handle(request('ratings','POST',{wallpaperID:'missing',stars:5}),e)).status,400);
 assert.equal((await handle(request('reports','POST',{wallpaperID:id,reason:'Broken playback',details:'Example'}),e)).status,201);
 assert.equal(e.DB.sql.prepare('SELECT count(*) n FROM reports').get().n,1);
 assert.equal((await handle(request('participation','DELETE'),e)).status,200);
 assert.equal(e.DB.sql.prepare('SELECT count(*) n FROM ratings').get().n,0);assert.equal(e.DB.sql.prepare('SELECT count(*) n FROM reports').get().n,0);
 }finally{globalThis.fetch=originalFetch;}
});
test('downloads deduplicate per installation, wallpaper and day; no purchase ingestion',async()=>{globalThis.fetch=async()=>Response.json({version:3,wallpapers:[{id,title:'Test',kind:'Animated'}]});try{const e=env();for(let i=0;i<2;i++)assert.equal((await handle(request('events','POST',{wallpaperID:id,type:'download'}),e)).status,200);assert.equal(e.DB.sql.prepare('SELECT count(*) n FROM events').get().n,1);assert.equal((await handle(request('purchases','POST',{wallpaperID:id,purchases:999}),e)).status,404);}finally{globalThis.fetch=originalFetch;}});
test('rate limit prevents unbounded anonymous writes',async()=>{const e=env();let last;for(let i=0;i<62;i++)last=await handle(request('ratings'),e);assert.equal(last.status,429);});
test('oversized JSON fails without persisting a report',async()=>{const e=env();const r=await handle(request('reports','POST',{details:'x'.repeat(9000)}),e);assert.equal(r.status,503);assert.equal(e.DB.sql.prepare('SELECT count(*) n FROM reports').get().n,0);});
test('Access verifies signatures, expiry and audience; authorized admin overview and report moderation work',async()=>{
 const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 const jwk=await crypto.subtle.exportKey('jwk',pair.publicKey);jwk.kid='test';
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 async function token(extra={}){const unsigned=encode({alg:'RS256',kid:'test'})+'.'+encode({iss:'https://test.cloudflareaccess.com',aud:['test-aud'],email:'contact@aetherart.app',exp:Date.now()/1000+60,...extra});const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(unsigned));return unsigned+'.'+Buffer.from(sig).toString('base64url');}
 const e={...env(),ACCESS_TEAM_DOMAIN:'test.cloudflareaccess.com',ACCESS_AUD:'test-aud',ADMIN_EMAIL:'contact@aetherart.app'};
 globalThis.fetch=async url=>String(url).includes('/certs')?Response.json({keys:[jwk]}):Response.json({version:3,wallpapers:[{id,title:'Test',kind:'Static'}]});
 try{
  for(const claims of [{exp:1},{aud:['other']},{email:'other@example.com'}]){const r=new Request('https://aetherart.app/admin/',{headers:{'Cf-Access-Jwt-Assertion':await token(claims)}});await assert.rejects(()=>requireAdmin(r,e));}
  const r=new Request('https://aetherart.app/api/admin/overview',{headers:{'Cf-Access-Jwt-Assertion':await token()}});const result=await handle(r,e);assert.equal(result.status,200);const data=await result.json();assert.equal(data.wallpapers.length,1);assert.equal(data.purchases.status,'not_connected');assert.equal(data.retention.eligible,0);
  e.DB.sql.prepare("INSERT INTO clients(id) VALUES('test-client')").run();
  e.DB.sql.prepare("INSERT INTO events(client_id,type,wallpaper_id,day) VALUES('test-client','active','',date('now','-8 day')),('test-client','active','',date('now','-1 day'))").run();
  e.DB.sql.prepare("INSERT INTO reports(id,wallpaper_id,client_id,reason,details) VALUES('report-1',?,'test-client','Other','Example')").run(id);
  const headers={'Cf-Access-Jwt-Assertion':await token(),'Content-Type':'application/json','Origin':'https://aetherart.app'};
  const patch=await handle(new Request('https://aetherart.app/api/admin/reports',{method:'PATCH',headers,body:JSON.stringify({id:'report-1',status:'resolved'})}),e);assert.equal(patch.status,200);assert.equal(e.DB.sql.prepare("SELECT status FROM reports WHERE id='report-1'").get().status,'resolved');
  const cross=await handle(new Request('https://aetherart.app/api/admin/reports',{method:'PATCH',headers:{...headers,Origin:'https://other.example'},body:JSON.stringify({id:'report-1',status:'open'})}),e);assert.equal(cross.status,403);
  const cohort=await (await handle(r,e)).json();assert.equal(cohort.retention.eligible,1);assert.equal(cohort.retention.retained,1);
  const forged=new Request('https://aetherart.app/admin/',{headers:{'Cf-Access-Jwt-Assertion':(await token()).slice(0,-12)+'AAAAAAAAAAAA'}});await assert.rejects(()=>requireAdmin(forged,e));
 }finally{globalThis.fetch=originalFetch;}
});

test('catalog prefers the CDN and falls back to r2.dev',async()=>{
  const {catalog,catalogURLs}=await import('../server/community.js');
  assert.match(catalogURLs[0],/^https:\/\/cdn\.aetherart\.app\//);
  const seen=[];
  globalThis.fetch=async url=>{seen.push(String(url));return String(url).includes('cdn.aetherart.app')?new Response('down',{status:503}):Response.json({version:3,wallpapers:[{id,title:'Test',kind:'Static'}]});};
  try{const items=await catalog();assert.equal(items.length,1);assert.deepEqual(seen,catalogURLs);}
  finally{globalThis.fetch=originalFetch;}
});
