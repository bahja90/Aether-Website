import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handle} from '../server/community.js';
import {artistStats,numbersEmail,featuredArtist,adminArtists} from '../server/artists.js';

const W1='11111111-1111-1111-1111-111111111111', W2='22222222-2222-2222-2222-222222222222';
function db(){
  const sql=new DatabaseSync(':memory:');
  for(const m of ['0001-community.sql','0002-submissions.sql','0003-multipart-uploads.sql','0004-keeps.sql','0005-focus-point.sql','0006-artist-access.sql','0007-artist-agreement.sql','0008-artist-accounts.sql'])
    sql.exec(readFileSync(new URL('../migrations/'+m,import.meta.url),'utf8'));
  const wrap=statement=>({bind(...args){return {async first(){return statement.get(...args)||null;},async all(){return {results:statement.all(...args)};},async run(){const r=statement.run(...args);return {meta:{changes:r.changes}};}}},
    async all(){return {results:statement.all()};},async first(){return statement.get()||null;},async run(){const r=statement.run();return {meta:{changes:r.changes}};}});
  return {sql,prepare:q=>wrap(sql.prepare(q)),async batch(list){sql.exec('BEGIN');try{for(const s of list)await s.run();sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}}};
}
function publish(sql,{name,email,title,wallpaper}){
  sql.prepare(`INSERT INTO submissions(id,status,author_name,author_email,title,category,kind,extension,content_type,byte_count,sha256,pixel_width,pixel_height,palette,upload_token_hash,rights_confirmed_at,ip_hash,wallpaper_id)
    VALUES(?,'published',?,?,?,'Abstract','Static','jpg','image/jpeg',1,'x',3840,2160,'{}','x','x','x',?)`).run(crypto.randomUUID(),name,email,title,wallpaper);
}
const client=(path,method='GET',payload,id='00000000-0000-0000-0000-0000000000aa')=>new Request('https://aetherart.app/api/'+path,{method,
  headers:{'Content-Type':'application/json','X-Aether-Client':id,'CF-Connecting-IP':'192.0.2.9'},body:payload?JSON.stringify(payload):undefined});
const catalog={version:3,wallpapers:[
  {id:W1,title:'Dune',kind:'Static',author:'Lina',authorURL:'https://lina.example',remoteAsset:{thumbnailURL:'https://cdn.aetherart.app/t/1.jpg'}},
  {id:W2,title:'Tide',kind:'Animated',author:'Omar',remoteAsset:{thumbnailURL:'https://cdn.aetherart.app/t/2.jpg'}}]};

test('a keep is stored once per installation, counted publicly and deleted with participation',async()=>{
  const originalFetch=globalThis.fetch;globalThis.fetch=async()=>Response.json(catalog);
  try{
    const env={DB:db(),RATE_LIMIT_SALT:'salt'};
    for(let i=0;i<2;i++)assert.equal((await handle(client('keeps','POST',{wallpaperID:W1}),env)).status,200);
    await handle(client('keeps','POST',{wallpaperID:W1},'00000000-0000-0000-0000-0000000000bb'),env);
    assert.equal((await handle(client('keeps','POST',{wallpaperID:'33333333-3333-3333-3333-333333333333'}),env)).status,400,'only published wallpapers');
    const data=await (await handle(client('ratings'),env)).json();
    assert.deepEqual(data.keeps,[{id:W1.toLowerCase(),count:2}]);
    assert.equal((await handle(client('participation','DELETE'),env)).status,200);
    assert.equal(env.DB.sql.prepare('SELECT count(*) n FROM keeps').get().n,1,'only the other installation remains');
  }finally{globalThis.fetch=originalFetch;}
});

test('artist numbers add up downloads and keeps per published wallpaper, and the email says so plainly',async()=>{
  const DB=db();
  publish(DB.sql,{name:'Lina',email:'lina@example.com',title:'Dune',wallpaper:W1});
  publish(DB.sql,{name:'Omar',email:'omar@example.com',title:'Tide',wallpaper:W2});
  DB.sql.exec("INSERT INTO clients(id) VALUES('a'),('b')");
  DB.sql.exec(`INSERT INTO keeps VALUES('a','${W1}','2026-12-05'),('b','${W1}','2026-12-05')`);
  DB.sql.exec(`INSERT INTO events VALUES('a','download','${W2}','2026-12-05')`);
  const stats=await artistStats({DB});
  assert.deepEqual(stats.map(a=>[a.name,a.keeps,a.downloads]),[['Lina',2,0],['Omar',0,1]]);
  const mail=numbersEmail(stats[0]);
  assert.match(mail.text,/kept on a desktop by 2 people/);
  assert.match(mail.text,/downloaded 0 times/);
});

test('featured artist: only an artist with published work, shown with their wallpapers; emails at most weekly',async()=>{
  const DB=db();publish(DB.sql,{name:'Lina',email:'lina@example.com',title:'Dune',wallpaper:W1});
  const put=name=>adminArtists(new Request('https://aetherart.app/api/admin/settings/featured-artist',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})}),{DB},'admin/settings/featured-artist');
  assert.equal((await put('Nobody')).status,400);
  assert.equal((await put('Lina')).status,200);
  const shown=await featuredArtist({DB},catalog.wallpapers);
  assert.equal(shown.artist.name,'Lina');assert.equal(shown.artist.url,'https://lina.example');
  assert.deepEqual(shown.artist.wallpapers.map(w=>w.title),['Dune']);
  assert.equal((await put('')).status,200);
  assert.deepEqual(await featuredArtist({DB},catalog.wallpapers),{artist:null});
  const email=()=>adminArtists(new Request('https://aetherart.app/api/admin/artists/email',{method:'POST'}),{DB},'admin/artists/email');
  assert.equal((await email()).status,409,'no email service, no sending');
});

test('artist accounts in the Observatory: listed with counts, verified, and blocked (which logs them out)',async()=>{
  const DB=db();
  DB.sql.prepare("INSERT INTO artists(id,email,name) VALUES(lower(hex(randomblob(16))),'nora@example.com','Nora')").run();
  const id=DB.sql.prepare("SELECT id FROM artists").get().id;
  publish(DB.sql,{name:'Nora',email:'nora@example.com',title:'Aurora',wallpaper:W1});
  DB.sql.prepare('UPDATE submissions SET artist_id=?').run(id);
  DB.sql.prepare("INSERT INTO artist_sessions(token_hash,email,expires_at) VALUES('h','nora@example.com',datetime('now','+1 day'))").run();
  const call=(route,method='GET',payload)=>adminArtists(new Request('https://aetherart.app/api/'+route,{method,headers:{'Content-Type':'application/json'},body:payload?JSON.stringify(payload):undefined}),{DB},route);
  let list=await (await call('admin/accounts')).json();
  assert.equal(list.accounts.length,1);
  assert.equal(list.accounts[0].published,1);assert.equal(list.accounts[0].verified,false);
  assert.equal((await call(`admin/accounts/${id}`,'PATCH',{verified:true})).status,200);
  assert.equal((await call(`admin/accounts/${id}`,'PATCH',{blocked:true})).status,200);
  list=await (await call('admin/accounts')).json();
  assert.equal(list.accounts[0].verified,true);assert.equal(list.accounts[0].blocked,true);
  assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM artist_sessions').get().n,0,'blocked artists are logged out');
  assert.equal((await call('admin/accounts/'+'0'.repeat(32),'PATCH',{verified:true})).status,404);
});
