// Attacks the site must withstand. Each test plays the attack; see docs/SECURITY.md for the list.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {site,png,jpeg,meta,CATALOG_ID} from './harness.js';
import {network} from '../server/util.js';
import {LIMITS} from '../server/submissions.js';

const post=(s,path,payload,options={})=>s.call(path,{method:'POST',payload,...options});
const wrongCodes=(right,n)=>Array.from({length:n},(_,i)=>String((Number(right)+i+1)%1000000).padStart(6,'0'));

/* ---------- Taking over an account ---------- */
test('guessing codes in parallel never gets more than five tries (CVE-2026-134314 class)',async t=>{
  const s=await site(t);
  await post(s,'artist/sign-in',{email:'lina@example.com'});
  const code=s.mail.at(-1).subject.slice(0,6), guesses=[...wrongCodes(code,30),code];
  const results=await Promise.all(guesses.map((c,i)=>post(s,'artist/verify',{email:'lina@example.com',code:c},{ip:`198.51.100.${i+1}`})));
  assert.ok(results.every(r=>r.status===400),'the right code, sent 31st, must not work');
  assert.ok(s.sql.prepare('SELECT attempts FROM artist_codes').get().attempts<=5);
});
test('asking for new codes does not buy endless guesses: 20 wrong codes a day, and the email link still works',async t=>{
  const s=await site(t), email='lina@example.com';let last;
  for(let round=0;round<5;round++){
    last=await post(s,'artist/sign-in',{email},{ip:`203.0.113.${round+1}`});assert.equal(last.status,200);
    const code=s.mail.at(-1).subject.slice(0,6);
    for(const [i,c] of wrongCodes(code,4).entries())await post(s,'artist/verify',{email,code:c},{ip:`198.51.100.${round*10+i+1}`});
  }
  const mail=s.mail.at(-1), r=await post(s,'artist/verify',{email,code:mail.subject.slice(0,6)},{ip:'198.51.100.99'});
  assert.equal(r.status,429);assert.match((await r.json()).error,/link/);
  const token=mail.text.match(/#t=([0-9a-f]{64})/)[1];
  assert.equal((await post(s,'artist/session',{token},{cookie:s.cookies(last)})).status,200,'the real owner is not locked out');
});
test('limits count an IPv6 /64 as one visitor (CVE-2026-45364 class)',async t=>{
  assert.equal(network('2001:db8:1:2:aaaa::1'),network('2001:DB8:1:2:0:0:0:9'));
  assert.notEqual(network('2001:db8:1:2::1'),network('2001:db8:1:3::1'));
  assert.equal(network('::ffff:192.0.2.1'),'192.0.2.1');assert.equal(network('192.0.2.1'),'192.0.2.1');
  const s=await site(t), statuses=[];
  for(let i=0;i<12;i++)statuses.push((await post(s,'artist/verify',{email:'a@example.com',code:'000000'},{ip:`2001:db8:1:2::${i+1}`})).status);
  assert.equal(statuses.at(-1),429);
});
test('a sign-in link only works in the browser that asked for it, and trying it elsewhere does not use it up',async t=>{
  const s=await site(t), asked=await post(s,'artist/sign-in',{email:'lina@example.com'});
  const token=s.mail.at(-1).text.match(/#t=([0-9a-f]{64})/)[1];
  assert.equal((await post(s,'artist/session',{token})).status,400,'a mail scanner, or a victim sent the attacker’s own link');
  const [a,b]=await Promise.all([1,2].map(()=>post(s,'artist/session',{token},{cookie:s.cookies(asked)})));
  assert.deepEqual([a.status,b.status].sort(),[200,400],'works once, even when used twice at the same moment');
  for(const c of a.status===200?a.headers.getSetCookie():b.headers.getSetCookie())assert.match(c,/^__Host-[a-z_]+=[0-9a-f]*; Path=\/; HttpOnly; Secure; SameSite=Strict/);
});
test('a blocked artist cannot log in with a code from before the block, keep a session, or use the quick form',async t=>{
  const s=await site(t);const cookie=await s.logIn('bad@example.com');
  await post(s,'artist/sign-in',{email:'bad@example.com'});const code=s.mail.at(-1).subject.slice(0,6);
  s.sql.exec("UPDATE artists SET status='blocked'");
  assert.equal((await post(s,'artist/verify',{email:'bad@example.com',code})).status,403);
  assert.equal((await s.call('artist/me',{cookie})).status,401);
  assert.equal((await post(s,'submissions',meta(png(300),{authorEmail:'Bad@example.com'}))).status,403);
});
test('changing the email tells the old address, logs other devices out, and does not reveal who has an account',async t=>{
  const s=await site(t);await s.logIn('omar@example.com','192.0.2.51');
  const other=await s.logIn('lina@example.com','192.0.2.52'), cookie=await s.logIn('lina@example.com','192.0.2.53');
  const sent=s.mail.length, taken=await post(s,'artist/email',{email:'omar@example.com'},{cookie});
  assert.equal(taken.status,200);assert.equal(s.mail.length,sent,'nothing is sent to someone else’s account');
  const free=await post(s,'artist/email',{email:'lina@new.example'},{cookie});assert.deepEqual(await free.json(),await taken.json());
  const code=s.mail.at(-1).subject.slice(0,6);
  assert.equal((await post(s,'artist/email/verify',{email:'lina@new.example',code},{cookie})).status,200);
  assert.equal(s.mail.at(-1).to[0],'lina@example.com');assert.match(s.mail.at(-1).text,/wasn’t you/);
  assert.equal((await s.call('artist/me',{cookie:other})).status,401);assert.equal((await s.call('artist/me',{cookie})).status,200);
});
test('an artist can log out on every device',async t=>{
  const s=await site(t), a=await s.logIn('lina@example.com'), b=await s.logIn('lina@example.com');
  assert.equal((await post(s,'artist/sign-out-everywhere',{},{cookie:a})).status,200);
  for(const cookie of [a,b])assert.equal((await s.call('artist/me',{cookie})).status,401);
});

/* ---------- Email abuse ---------- */
test('the quick form cannot send an attacker’s words to a stranger, or put work in someone’s account',async t=>{
  const s=await site(t);await s.logIn('victim@example.com');s.mail.length=0;
  const {id}=await s.upload(png(400),{extra:{authorEmail:'victim@example.com',authorName:'Prize Team',title:'You won, call 555 0100'}});
  const toVictim=s.mail.find(m=>m.to[0]==='victim@example.com');
  assert.doesNotMatch(JSON.stringify(toVictim),/Prize Team|555 0100/);
  assert.equal(s.sql.prepare('SELECT artist_id FROM submissions WHERE id=?').get(id).artist_id,'');
  const list=await (await s.admin('admin/submissions')).json();assert.equal(list.submissions[0].fromAccount,false,'the reviewer sees the email is unproven');
  for(const extra of [{title:'Free art at www.evil.example'},{authorName:'https://evil.example'},{title:'abc\u202Egnp.exe'}])
    assert.equal((await post(s,'submissions',meta(png(300),extra))).status,400,JSON.stringify(extra));
  assert.equal((await post(s,'submissions',meta(png(300),{authorName:'لينا أحمد',title:'مرفأ هادئ'}),{ip:'192.0.2.77'})).status,201,'Arabic names are fine');
});
test('a confirmation to a new address never carries the account name',async t=>{
  const s=await site(t), cookie=await s.logIn('spam@example.com');
  await s.call('artist/profile',{method:'PUT',payload:{name:'Claim your prize now'},cookie});
  await post(s,'artist/email',{email:'stranger@example.com'},{cookie});
  assert.equal(s.mail.at(-1).to[0],'stranger@example.com');assert.doesNotMatch(s.mail.at(-1).text,/prize/);
});
test('sign-in codes cannot flood one inbox or use up the daily email allowance',async t=>{
  const s=await site(t);await s.logIn('known@example.com');s.mail.length=0;
  for(let i=0;i<20;i++)await post(s,'artist/sign-in',{email:'target@example.com'},{ip:`198.51.100.${i+1}`});
  assert.ok(s.mail.length<=8,`${s.mail.length} emails to one address in an hour`);
  for(let i=0;i<120;i++)await post(s,'artist/sign-in',{email:`new${i}@example.com`},{ip:`203.0.113.${i+1}`});
  assert.ok(s.mail.length<=50,'new addresses share half of the allowance');
  const before=s.mail.length;await post(s,'artist/sign-in',{email:'known@example.com'},{ip:'192.0.2.200'});
  assert.equal(s.mail.length,before+1,'existing artists can still log in');
});
test('asking for a removal again does not email the owner again',async t=>{
  const s=await site(t), cookie=await s.logIn('lina@example.com');
  await s.call('artist/profile',{method:'PUT',payload:{name:'Lina'},cookie});await s.admin('admin/settings/publishing','PUT',{value:'on'});
  const {id}=await s.upload(png(400),{cookie});await s.admin(`admin/submissions/${id}/approve`,'POST',{});s.mail.length=0;
  for(let i=0;i<4;i++)assert.equal((await post(s,`artist/submissions/${id}/request-removal`,{},{cookie})).status,200);
  assert.equal(s.mail.length,1);
});
test('artists who turned the numbers email off, and blocked ones, do not get it',async t=>{
  const s=await site(t);await s.admin('admin/settings/publishing','PUT',{value:'on'});
  for(const [i,name] of ['yes','no','blocked'].entries()){
    const cookie=await s.logIn(`${name}@example.com`,`192.0.2.${60+i}`);
    await s.call('artist/profile',{method:'PUT',payload:{name:`Artist ${name}`,notifyStats:name!=='no'},cookie});
    const {id}=await s.upload(png(400+i),{cookie,ip:`192.0.2.${60+i}`});await s.admin(`admin/submissions/${id}/approve`,'POST',{});
  }
  s.sql.exec("UPDATE artists SET status='blocked' WHERE email='blocked@example.com'");s.mail.length=0;
  assert.equal((await (await s.admin('admin/artists/email','POST',{})).json()).sent,1);assert.equal(s.mail[0].to[0],'yes@example.com');
});

/* ---------- Uploads, review and publishing ---------- */
test('announcing huge uploads without sending them does not close submissions for everyone',async t=>{
  const s=await site(t);
  for(const [i,byteCount] of [LIMITS.maxBytes,LIMITS.stagingBytes-LIMITS.maxBytes].entries())
    assert.equal((await post(s,'submissions',meta(png(300),{byteCount}),{ip:`198.51.100.${i+1}`})).status,201);
  assert.equal((await post(s,'submissions',meta(png(300)),{ip:'192.0.2.90'})).status,201);
});
test('the storage allowance holds for what is really sent',async t=>{
  const s=await site(t), original=LIMITS.stagingBytes;t.after(()=>{LIMITS.stagingBytes=original;});LIMITS.stagingBytes=1000;
  await s.upload(png(700),{complete:false});
  const file=png(300),created=await (await post(s,'submissions',meta(file))).json();
  const put=()=>s.call(`submissions/${created.id}/file?part=1`,{method:'PUT',payload:file,headers:{'X-Upload-Token':created.token,'Content-Length':'300'}});
  assert.equal((await put()).status,200);LIMITS.stagingBytes=900;assert.equal((await put()).status,503);
});
test('five submissions a day hold when they are all sent at once',async t=>{
  const s=await site(t), results=await Promise.all(Array.from({length:18},(_,i)=>post(s,'submissions',meta(png(300+i)))));
  assert.ok(results.filter(r=>r.status===201).length<=5);
});
test('large pictures are refused before they are read into memory',async t=>{
  const s=await site(t), cookie=await s.logIn('lina@example.com');let pulled=0;
  const endless=()=>new ReadableStream({pull(c){pulled+=65536;if(pulled>64*1024*1024)throw new Error('read everything');c.enqueue(jpeg(65536));}});
  const {handle}=await import('../server/community.js');
  const r=await handle(new Request('https://aetherart.app/api/artist/avatar',{method:'PUT',duplex:'half',headers:{Origin:'https://aetherart.app',Cookie:cookie},body:endless()}),s.env);
  assert.equal(r.status,400);assert.ok(pulled<4*1024*1024,`${pulled} bytes read`);
});
test('finishing an upload twice at once keeps the work and sends one email',async t=>{
  const s=await site(t), u=await s.upload(png(500),{complete:false});s.mail.length=0;
  const results=await Promise.all([u.finish(),u.finish()]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,403]);
  assert.equal(s.sql.prepare('SELECT status FROM submissions WHERE id=?').get(u.id).status,'pending');
  assert.ok(s.env.SUBMISSIONS.objects.has(`submissions/${u.id}/original`));assert.equal(s.mail.length,2,'artist and owner');
});
test('closing the account also stops an upload in progress',async t=>{
  const s=await site(t), cookie=await s.logIn('lina@example.com');await s.call('artist/profile',{method:'PUT',payload:{name:'Lina'},cookie});
  const u=await s.upload(png(500),{cookie,complete:false});
  await s.call('artist/account',{method:'DELETE',payload:{},cookie});assert.equal((await u.finish()).status,403);
  assert.equal(s.sql.prepare("SELECT COUNT(*) n FROM submissions WHERE status='pending'").get().n,0);
});
test('a name changed after approval is not published unreviewed',async t=>{
  const s=await site(t), cookie=await s.logIn('lina@example.com');await s.call('artist/profile',{method:'PUT',payload:{name:'Lina'},cookie});
  const {id}=await s.upload(png(500),{cookie});await s.admin(`admin/submissions/${id}/approve`,'POST',{});
  await s.call('artist/profile',{method:'PUT',payload:{name:'Aether Official'},cookie});
  await s.admin('admin/settings/publishing','PUT',{value:'on'});assert.equal((await s.catalog()).wallpapers.at(-1).author,'Lina');
});
test('approving several works at the same moment publishes each exactly once',async t=>{
  const s=await site(t);await s.admin('admin/settings/publishing','PUT',{value:'on'});const ids=[];
  for(let i=0;i<3;i++)ids.push((await s.upload(png(400+i),{extra:{title:`Work ${i}`}})).id);s.mail.length=0;
  const results=await Promise.all(ids.map(id=>s.admin(`admin/submissions/${id}/approve`,'POST',{})));
  assert.deepEqual(results.map(r=>r.status),[200,200,200]);
  assert.deepEqual((await s.catalog()).wallpapers.map(w=>w.title).sort(),['Violet Current','Work 0','Work 1','Work 2']);
  assert.equal(s.mail.length,3,'one email each');
  for(const w of (await s.catalog()).wallpapers.slice(1))assert.ok(s.env.CATALOG.objects.has(new URL(w.remoteAsset.url).pathname.slice(1)));
});
test('withdrawing while the owner approves never publishes a missing file',async t=>{
  const s=await site(t), cookie=await s.logIn('lina@example.com');await s.call('artist/profile',{method:'PUT',payload:{name:'Lina'},cookie});
  const {id}=await s.upload(png(500),{cookie});
  const [w,a]=await Promise.all([post(s,`artist/submissions/${id}/withdraw`,{},{cookie}),s.admin(`admin/submissions/${id}/approve`,'POST',{})]);
  assert.deepEqual([w.status,a.status].sort(),[200,409]);
  const status=s.sql.prepare('SELECT status FROM submissions WHERE id=?').get(id).status;
  assert.equal(s.env.SUBMISSIONS.objects.has(`submissions/${id}/original`),status==='approved');
});

/* ---------- Cheating the numbers ---------- */
test('invented installations cannot stuff ratings, keeps or download numbers',async t=>{
  const s=await site(t), client=i=>({'X-Aether-Client':`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`}), n=table=>s.sql.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
  for(let i=0;i<14;i++){
    const headers=client(i);
    await post(s,'ratings',{wallpaperID:CATALOG_ID,stars:5},{headers,ip:'192.0.2.1'});
    await post(s,'keeps',{wallpaperID:CATALOG_ID},{headers,ip:'192.0.2.2'});
    await post(s,'events',{type:'download',wallpaperID:CATALOG_ID},{headers,ip:'192.0.2.3'});
  }
  for(const table of ['ratings','keeps','events'])assert.equal(n(table),5,table);
  assert.equal((await post(s,'ratings',{wallpaperID:CATALOG_ID,stars:1},{headers:client(0),ip:'192.0.2.1'})).status,200,'changing your own rating always works');
  await post(s,'nonsense',{},{headers:client(99),ip:'192.0.2.9'});assert.equal(n('clients'),14,'unknown routes record nothing');
});

/* ---------- Staying up ---------- */
test('a blocked visitor costs no more database work',async t=>{
  const s=await site(t);for(let i=0;i<62;i++)await s.call('ratings');
  const before=s.env.DB.calls;for(let i=0;i<50;i++)assert.equal((await s.call('ratings')).status,429);
  assert.equal(s.env.DB.calls,before);
});
test('malformed requests get a clear 400, not a server error',async t=>{
  const s=await site(t);
  for(const body of ['{','null','[]'])assert.equal((await s.call('downloads',{method:'POST',payload:new TextEncoder().encode(body),headers:{'Content-Type':'application/json'}})).status,400,body);
});

/* ---------- Browser and build ---------- */
test('API answers cannot be framed or run as pages; page headers stay strict',async t=>{
  const s=await site(t), r=await s.call('ratings');
  assert.match(r.headers.get('Content-Security-Policy'),/default-src 'none'.*frame-ancestors 'none'/);assert.equal(r.headers.get('X-Content-Type-Options'),'nosniff');
  const headers=readFileSync(new URL('../dist/_headers',import.meta.url),'utf8'), csp=headers.match(/Content-Security-Policy: (.*)/)[1];
  assert.match(csp,/style-src 'self';/);assert.match(csp,/require-trusted-types-for 'script'/);assert.match(headers,/Cross-Origin-Opener-Policy: same-origin/);
});
test('the build trusts only exact versions of outside code',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/check.yml',import.meta.url),'utf8');
  for(const [,ref] of workflow.matchAll(/uses:\s*[^@\s]+@(\S+)/g))assert.match(ref,/^[0-9a-f]{40}$/);
  const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  assert.equal(pkg.dependencies,undefined);assert.equal(pkg.devDependencies,undefined);
});
test('security.txt says how to report a problem and has not expired',()=>{
  const text=readFileSync(new URL('../dist/.well-known/security.txt',import.meta.url),'utf8');
  assert.match(text,/^Contact: mailto:contact@aetherart\.app$/m);assert.ok(Date.parse(text.match(/^Expires: (.*)$/m)[1])>Date.now(),'renew the Expires date');
});
