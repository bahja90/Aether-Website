import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handle} from '../server/community.js';

const W1='11111111-1111-1111-1111-111111111111', W2='22222222-2222-2222-2222-222222222222';
function db(){
  const sql=new DatabaseSync(':memory:');
  for(const m of ['0001-community.sql','0002-submissions.sql','0003-multipart-uploads.sql','0004-keeps.sql','0005-focus-point.sql','0006-artist-access.sql','0007-artist-agreement.sql','0008-artist-accounts.sql'])
    sql.exec(readFileSync(new URL('../migrations/'+m,import.meta.url),'utf8'));
  const wrap=statement=>({bind(...args){return {async first(){return statement.get(...args)||null;},async all(){return {results:statement.all(...args)};},async run(){const r=statement.run(...args);return {meta:{changes:r.changes}};}}},
    async all(){return {results:statement.all()};},async first(){return statement.get()||null;},async run(){const r=statement.run();return {meta:{changes:r.changes}};}});
  return {sql,prepare:q=>wrap(sql.prepare(q)),async batch(list){sql.exec('BEGIN');try{for(const s of list)await s.run();sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}}};
}
function submission(sql,{email='lina@example.com',name='Lina',title,status,wallpaper='',reason=''}){
  const id=crypto.randomUUID();
  sql.prepare(`INSERT INTO submissions(id,status,author_name,author_email,title,category,kind,extension,content_type,byte_count,sha256,pixel_width,pixel_height,palette,upload_token_hash,rights_confirmed_at,ip_hash,wallpaper_id,refusal_reason,submitted_at,published_at)
    VALUES(?,?,?,?,?,'Abstract','Static','jpg','image/jpeg',1,'x',3840,2160,'{"primary":"112233","secondary":"445566","accent":"778899"}','x','x','x',?,?,'2026-12-01 10:00:00',?)`)
    .run(id,status,name,email,title,wallpaper,reason,status==='published'?'2026-12-02 10:00:00':'');
  return id;
}
const catalog={version:3,wallpapers:[{id:W1,title:'Dune',kind:'Static',author:'Lina'},{id:W2,title:'Tide',kind:'Static',author:'Omar'}]};
const req=(path,{method='GET',payload,cookie,ip='192.0.2.9',origin='https://aetherart.app'}={})=>new Request('https://aetherart.app/api/'+path,{method,
  headers:{...(payload!==undefined?{'Content-Type':'application/json'}:{}),'CF-Connecting-IP':ip,...(method!=='GET'?{Origin:origin}:{}),...(cookie?{Cookie:cookie}:{})},
  body:payload!==undefined?JSON.stringify(payload):undefined});

function setup(){
  const sent=[], deleted=[];
  const env={DB:db(),RATE_LIMIT_SALT:'salt',RESEND_API_KEY:'test',SUBMISSIONS:{async delete(keys){deleted.push(...keys);}}};
  const original=globalThis.fetch;
  globalThis.fetch=async(url,options)=>{
    if(String(url).startsWith('https://api.resend.com')){sent.push(JSON.parse(options.body));return Response.json({id:'e'});}
    return Response.json(catalog);
  };
  return {env,sent,deleted,restore:()=>{globalThis.fetch=original;}};
}
async function signIn(env,sent,email='lina@example.com'){
  const asked=await handle(req('artist/sign-in',{method:'POST',payload:{email}}),env);
  const token=sent.at(-1).text.match(/#t=([0-9a-f]{64})/)[1], link=asked.headers.get('Set-Cookie').split(';')[0];
  const r=await handle(req('artist/session',{method:'POST',payload:{token},cookie:link}),env);
  assert.equal(r.status,200);
  const cookie=r.headers.get('Set-Cookie');
  assert.match(cookie,/HttpOnly/);assert.match(cookie,/Secure/);assert.match(cookie,/SameSite=Strict/);
  return {cookie:cookie.split(';')[0],token,link};
}

test('anyone can sign up: a code and a link by email, the same answer every time, nothing for a blocked account',async()=>{
  const {env,sent,restore}=setup();
  try{
    submission(env.DB.sql,{title:'Dune',status:'pending'});
    const fresh=await handle(req('artist/sign-in',{method:'POST',payload:{email:'new.artist@example.com'}}),env);
    const known=await handle(req('artist/sign-in',{method:'POST',payload:{email:'Lina@Example.com'}}),env);
    assert.deepEqual(await fresh.json(),await known.json());
    assert.deepEqual(sent.map(m=>m.to[0]),['new.artist@example.com','lina@example.com']);
    assert.match(sent[1].subject,/^\d{6} is your Aether Art code$/);
    assert.match(sent[1].text,/https:\/\/aetherart\.app\/artist\.html#t=[0-9a-f]{64}/);
    const code=sent[1].subject.slice(0,6);
    assert.ok(!JSON.stringify(env.DB.sql.prepare('SELECT * FROM artist_codes').all()).includes(code),'only the hash is stored');
    assert.equal((await handle(req('artist/sign-in',{method:'POST',payload:{email:'not an email'}}),env)).status,400);
    assert.equal((await handle(req('artist/sign-in',{method:'POST',payload:{email:'lina@example.com'},origin:'https://evil.example'}),env)).status,403);
    env.DB.sql.exec("INSERT INTO artists(id,email,name,status) VALUES('"+'b'.repeat(32)+"','lina@example.com','Lina','blocked')");
    const before=sent.length;
    assert.equal((await handle(req('artist/sign-in',{method:'POST',payload:{email:'lina@example.com'},ip:'192.0.2.11'}),env)).status,200);
    assert.equal(sent.length,before,'a blocked account gets no code');
  }finally{restore();}
});

test('the 6-digit code logs in once, wrong codes lock it after five tries, and a new artist starts without a name',async()=>{
  const {env,sent,restore}=setup();
  try{
    await handle(req('artist/sign-in',{method:'POST',payload:{email:'mira@example.com'}}),env);
    const code=sent.at(-1).subject.slice(0,6), wrong=code==='000000'?'111111':'000000';
    const verify=(c,ip='192.0.2.20')=>handle(req('artist/verify',{method:'POST',payload:{email:'mira@example.com',code:c},ip}),env);
    assert.equal((await verify(wrong)).status,400);
    const ok=await verify(code);assert.equal(ok.status,200);
    const cookie=ok.headers.get('Set-Cookie').split(';')[0];assert.match(ok.headers.get('Set-Cookie'),/^__Host-.*Path=\/;/);
    assert.equal((await verify(code)).status,400,'used once');
    const me=await (await handle(req('artist/me',{cookie}),env)).json();
    assert.equal(me.needsProfile,true);assert.equal(me.profile.email,'mira@example.com');assert.deepEqual(me.items,[]);
    await handle(req('artist/sign-in',{method:'POST',payload:{email:'mira@example.com'},ip:'192.0.2.21'}),env);
    const next=sent.at(-1).subject.slice(0,6), bad=next==='000000'?'111111':'000000';
    for(let i=0;i<5;i++)await verify(bad,`192.0.2.${30+i}`);
    assert.equal((await verify(next,'192.0.2.40')).status,400,'locked after five wrong tries');
  }finally{restore();}
});

test('profile: name, bio, links and picture are checked and saved; work in review takes the new name',async()=>{
  const {env,sent,restore}=setup();
  try{
    const pending=submission(env.DB.sql,{title:'Waiting',status:'pending'});
    const stored=new Map();env.SUBMISSIONS={async put(k,b){stored.set(k,b);},async get(k){return stored.has(k)?{body:new Response(stored.get(k)).body}:null;},async delete(keys){for(const k of [].concat(keys))stored.delete(k);}};
    const {cookie}=await signIn(env,sent);
    env.DB.sql.exec("UPDATE submissions SET artist_id=(SELECT id FROM artists WHERE email='lina@example.com')");
    const put=(payload)=>handle(req('artist/profile',{method:'PUT',payload,cookie}),env);
    assert.equal((await put({name:'L'})).status,400);
    assert.equal((await put({name:'Lina Ortiz',links:['https://evil.example/me']})).status,400,'only known social sites');
    assert.equal((await put({name:'Lina Ortiz',website:'javascript:alert(1)'})).status,400);
    const saved=await (await put({name:'Lina Ortiz',bio:'Painter of quiet seas.',website:'https://lina.example',links:['https://www.instagram.com/lina','https://www.instagram.com/lina'],publicProfile:true})).json();
    assert.deepEqual(saved.profile.links,['https://www.instagram.com/lina']);assert.equal(saved.profile.publicProfile,true);
    assert.equal(env.DB.sql.prepare('SELECT author_name FROM submissions WHERE id=?').get(pending).author_name,'Lina Ortiz');
    const jpeg=new Uint8Array(500);jpeg.set([0xFF,0xD8,0xFF,0xE0]);
    const pic=await handle(new Request('https://aetherart.app/api/artist/avatar',{method:'PUT',headers:{Origin:'https://aetherart.app',Cookie:cookie},body:jpeg}),env);
    assert.equal(pic.status,200);const url=(await pic.json()).avatar;
    const served=await handle(new Request('https://aetherart.app'+url),env);assert.equal(served.status,200);assert.equal(served.headers.get('content-type'),'image/jpeg');
    const png=new Uint8Array(500);png.set([0x89,0x50,0x4E,0x47]);
    assert.equal((await handle(new Request('https://aetherart.app/api/artist/avatar',{method:'PUT',headers:{Origin:'https://aetherart.app',Cookie:cookie},body:png}),env)).status,400);
  }finally{restore();}
});

test('changing email needs a code sent to the new address, and moves the submissions and session with it',async()=>{
  const {env,sent,restore}=setup();
  try{
    const id=submission(env.DB.sql,{title:'Waiting',status:'pending'});
    const {cookie}=await signIn(env,sent);
    assert.equal((await handle(req('artist/email',{method:'POST',payload:{email:'lina@example.com'},cookie}),env)).status,400);
    assert.equal((await handle(req('artist/email',{method:'POST',payload:{email:'lina@new.example'},cookie}),env)).status,200);
    assert.equal(sent.at(-1).to[0],'lina@new.example');const code=sent.at(-1).subject.slice(0,6);
    const ok=await handle(req('artist/email/verify',{method:'POST',payload:{email:'lina@new.example',code},cookie}),env);
    assert.equal(ok.status,200);
    assert.equal(env.DB.sql.prepare('SELECT author_email FROM submissions WHERE id=?').get(id).author_email,'lina@new.example');
    const me=await (await handle(req('artist/me',{cookie}),env)).json();assert.equal(me.email,'lina@new.example');assert.equal(me.items.length,1);
  }finally{restore();}
});

test('closing an account withdraws work in review, can take published work down, and signs out',async()=>{
  const {env,sent,deleted,restore}=setup();
  try{
    const pending=submission(env.DB.sql,{title:'Waiting',status:'pending'});
    submission(env.DB.sql,{title:'Dune',status:'published',wallpaper:W1});
    const {cookie}=await signIn(env,sent);
    const exported=await handle(req('artist/export',{cookie}),env);
    assert.match(exported.headers.get('content-disposition'),/attachment/);assert.equal((await exported.json()).submissions.length,2);
    const r=await handle(req('artist/account',{method:'DELETE',payload:{takeDown:false},cookie}),env);
    assert.equal(r.status,200);assert.match(r.headers.get('Set-Cookie'),/Max-Age=0/);
    assert.equal(env.DB.sql.prepare('SELECT status FROM submissions WHERE id=?').get(pending).status,'withdrawn');
    assert.ok(deleted.some(k=>k.includes(pending)));
    assert.equal(env.DB.sql.prepare("SELECT count(*) n FROM artists WHERE email='lina@example.com'").get().n,0);
    assert.equal(env.DB.sql.prepare("SELECT status FROM submissions WHERE title='Dune'").get().status,'published','kept live, credited');
    assert.equal((await handle(req('artist/me',{cookie}),env)).status,401);
  }finally{restore();}
});

test('asking for a live wallpaper to be removed tells the owner',async()=>{
  const {env,sent,restore}=setup();
  try{
    env.ADMIN_EMAIL='contact@aetherart.app';
    const live=submission(env.DB.sql,{title:'Dune',status:'published',wallpaper:W1});
    const pending=submission(env.DB.sql,{title:'Waiting',status:'pending'});
    const {cookie}=await signIn(env,sent);
    assert.equal((await handle(req(`artist/submissions/${pending}/request-removal`,{method:'POST',payload:{},cookie}),env)).status,404);
    assert.equal((await handle(req(`artist/submissions/${live}/request-removal`,{method:'POST',payload:{},cookie}),env)).status,200);
    assert.equal(sent.at(-1).to[0],'contact@aetherart.app');assert.match(sent.at(-1).subject,/Removal request: “Dune”/);
  }finally{restore();}
});

test('a sign-in link works once, and without email set up sign-in says so',async()=>{
  const {env,sent,restore}=setup();
  try{
    submission(env.DB.sql,{title:'Dune',status:'pending'});
    const {token,link}=await signIn(env,sent);
    assert.equal((await handle(req('artist/session',{method:'POST',payload:{token},cookie:link}),env)).status,400,'used once');
    assert.equal((await handle(req('artist/me'),env)).status,401,'no cookie, no page');
    delete env.RESEND_API_KEY;
    assert.equal((await handle(req('artist/sign-in',{method:'POST',payload:{email:'lina@example.com'},ip:'192.0.2.10'}),env)).status,503);
  }finally{restore();}
});

test('the page shows every submission, its status and the numbers of published ones',async()=>{
  const {env,sent,restore}=setup();
  try{
    const sql=env.DB.sql;
    submission(sql,{title:'Dune',status:'published',wallpaper:W1});
    submission(sql,{title:'Rough Sketch',status:'refused',reason:'The picture is smaller than 4K.'});
    submission(sql,{title:'Waiting',status:'pending'});
    submission(sql,{email:'omar@example.com',name:'Omar',title:'Tide',status:'published',wallpaper:W2});
    sql.exec("INSERT INTO clients(id) VALUES('a'),('b'),('c')");
    sql.exec(`INSERT INTO ratings(wallpaper_id,client_id,stars) VALUES('${W1}','a',5),('${W1}','b',4),('${W2}','c',1)`);
    sql.exec(`INSERT INTO keeps VALUES('a','${W1}','2026-12-05')`);
    sql.exec(`INSERT INTO download_counts VALUES('${W1}',date('now'),7),('${W1}',date('now','-20 day'),3),('${W1}',date('now','-60 day'),5)`);
    const {cookie}=await signIn(env,sent);
    const me=await (await handle(req('artist/me',{cookie}),env)).json();
    assert.equal(me.name,'Lina');
    assert.deepEqual(me.items.map(i=>[i.title,i.statusLabel]).sort(),[['Dune','Published'],['Rough Sketch','Not accepted'],['Waiting','In review']]);
    const dune=me.items.find(i=>i.title==='Dune');
    assert.equal(dune.downloads,15);assert.equal(dune.downloads30,10);assert.equal(dune.keeps,1);
    assert.deepEqual(dune.rating,{average:4.5,count:2});
    assert.equal(dune.weekly.length,12);assert.equal(dune.weekly.at(-1),7);assert.equal(dune.weekly.reduce((a,b)=>a+b,0),15);
    assert.equal(me.items.find(i=>i.title==='Rough Sketch').reason,'The picture is smaller than 4K.');
    assert.equal(me.items.find(i=>i.title==='Waiting').canWithdraw,true);
    assert.deepEqual(me.totals,{submitted:3,published:1,downloads:15,keeps:1,ratings:2,average:4.5});
    assert.ok(!JSON.stringify(me).includes('Tide'),"another artist's work never shows");
  }finally{restore();}
});

test('only a pending submission of your own can be withdrawn, and its files are deleted',async()=>{
  const {env,sent,deleted,restore}=setup();
  try{
    const pending=submission(env.DB.sql,{title:'Waiting',status:'pending'});
    const live=submission(env.DB.sql,{title:'Dune',status:'published',wallpaper:W1});
    const other=submission(env.DB.sql,{email:'omar@example.com',name:'Omar',title:'Tide',status:'pending'});
    const {cookie}=await signIn(env,sent);
    const post=id=>handle(req(`artist/submissions/${id}/withdraw`,{method:'POST',payload:{},cookie}),env);
    assert.equal((await post(other)).status,404);
    assert.equal((await post(live)).status,409);
    assert.equal((await post(pending)).status,200);
    assert.equal(env.DB.sql.prepare('SELECT status FROM submissions WHERE id=?').get(pending).status,'withdrawn');
    assert.ok(deleted.some(k=>k.includes(pending)));
    assert.match(sent.at(-1).subject,/“Waiting” has been withdrawn/);assert.equal(sent.at(-1).to[0],'lina@example.com');
    const out=await handle(req('artist/sign-out',{method:'POST',payload:{},cookie}),env);
    assert.match(out.headers.get('Set-Cookie'),/Max-Age=0/);
    assert.equal((await handle(req('artist/me',{cookie}),env)).status,401,'signed out');
  }finally{restore();}
});

test('downloads are counted anonymously, once per network, wallpaper and day',async()=>{
  const {env,restore}=setup();
  try{
    const post=(id,ip)=>handle(req('downloads',{method:'POST',payload:{wallpaperID:id},ip}),env);
    assert.deepEqual(await (await post(W1,'192.0.2.1')).json(),{accepted:true,counted:true});
    assert.deepEqual(await (await post(W1,'192.0.2.1')).json(),{accepted:true,counted:false});
    await post(W1,'192.0.2.2');
    assert.equal((await post('33333333-3333-3333-3333-333333333333','192.0.2.1')).status,400,'only published wallpapers');
    assert.equal(env.DB.sql.prepare('SELECT SUM(count) n FROM download_counts').get().n,2);
    assert.equal(env.DB.sql.prepare('SELECT count(*) n FROM clients').get().n,0,'no installation is recorded');
  }finally{restore();}
});

test('the artist sees their own preview while in review, and a taken-down wallpaper reads as removed with the note',async()=>{
  const {env,sent,restore}=setup();
  try{
    const pending=submission(env.DB.sql,{title:'Waiting',status:'pending'});
    const other=submission(env.DB.sql,{email:'omar@example.com',name:'Omar',title:'Tide',status:'pending'});
    const gone=submission(env.DB.sql,{title:'Gone',status:'published',wallpaper:W1});
    env.DB.sql.prepare("UPDATE submissions SET status='withdrawn',refusal_reason='Copyright report.' WHERE id=?").run(gone);
    const jpeg=new Uint8Array([0xFF,0xD8,0xFF,0xE0,1,2,3]);
    env.SUBMISSIONS.get=async key=>key.includes(pending)||key.includes(other)?{body:new Response(jpeg).body}:null;
    const {cookie}=await signIn(env,sent);
    const me=await (await handle(req('artist/me',{cookie}),env)).json();
    assert.equal(me.items.find(i=>i.title==='Waiting').preview,true);
    const removed=me.items.find(i=>i.title==='Gone');assert.equal(removed.status,'removed');assert.equal(removed.statusLabel,'Removed');assert.equal(removed.reason,'Copyright report.');
    const mine=await handle(req(`artist/submissions/${pending}/thumbnail`,{cookie}),env);
    assert.equal(mine.status,200);assert.equal(mine.headers.get('content-type'),'image/jpeg');
    assert.equal((await handle(req(`artist/submissions/${other}/thumbnail`,{cookie}),env)).status,404,"never another artist's file");
    assert.equal((await handle(req(`artist/submissions/${pending}/thumbnail`),env)).status,401);
  }finally{restore();}
});
