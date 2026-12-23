// Clean wallpapers only for supporters: every way around the purchase check that we could think of.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {site,png,jpeg,CATALOG_ID} from './harness.js';
import {store,certificate,keys,sign,MARK} from './apple-stand-in.js';
import {checkChain,openPurchase,openSigned,NotApple} from '../server/apple.js';
import {cleanPass,cleanFile,appleNotification,originalKey,DAILY} from '../server/originals.js';

const sha=b=>createHash('sha256').update(b).digest('hex');
const real=JSON.parse(readFileSync(new URL('./apple-real-chain.json',import.meta.url),'utf8'));
const refused=(work,why)=>assert.rejects(work,error=>{assert.ok(error instanceof NotApple,`${error?.stack}`);if(why)assert.match(error.message,why);return true;});
const post=(path,payload,ip='192.0.2.7')=>new Request(`https://aetherart.app/api/${path}`,{method:'POST',headers:{'Content-Type':'application/json','CF-Connecting-IP':ip},body:JSON.stringify(payload)});
const get=(id,pass,{ip='192.0.2.7',range}={})=>new Request(`https://aetherart.app/api/clean/${id}`,{headers:{'CF-Connecting-IP':ip,...(pass?{Authorization:`Bearer ${pass}`}:{}),...(range?{Range:range}:{})}});

/** A site whose catalog wallpaper is protected, and an Apple stand-in it trusts. */
async function protectedSite(t){
  const s=await site(t), apple=await store(), file=png(5000), id=CATALOG_ID;
  const catalog=await s.catalog();
  Object.assign(catalog.wallpapers[0].remoteAsset,{clean:{sha256:sha(file),byteCount:file.length,extension:'png'}});
  await s.env.CATALOG.put('catalog.json',JSON.stringify(catalog));
  await s.env.SUBMISSIONS.put(originalKey(id,sha(file)),file);
  const list=async()=>(await s.catalog()).wallpapers;
  return {...s,apple,file,id,
    pass:async(jws,ip)=>cleanPass(post('clean/pass',{transaction:jws},ip),s.env,apple.options),
    good:async(changes,ip)=>(await (await cleanPass(post('clean/pass',{transaction:await apple.purchase(changes)},ip),s.env,apple.options)).json()).pass,
    fetch:(pass,options,wanted=id)=>cleanFile(get(wanted,pass,options),s.env,wanted,list),
    notice:async(...a)=>appleNotification(post('apple/notifications',{signedPayload:await apple.notice(...a)}),s.env,apple.options)};
}

/* ---------- Apple's signature ---------- */
test('Apple’s real certificates are accepted, at a time when they were valid',async()=>{
  assert.equal((await checkChain(real.x5c,real.signedAt)).curve.name,'P-256');
  await refused(checkChain(real.x5c,Date.UTC(2020,0,1)),/not valid/);
  await refused(checkChain(real.x5c,Date.UTC(2030,0,1)),/not valid/);
  await refused(checkChain(real.x5c.slice(0,2),real.signedAt));
  await refused(checkChain([real.x5c[0],real.x5c[2],real.x5c[2]],real.signedAt));
  await refused(checkChain([real.x5c[1],real.x5c[1],real.x5c[2]],real.signedAt));
});
test('any changed byte in the certificates is noticed',async()=>{
  for(const which of [0,1,2])for(let i=0;i<25;i++){
    const files=real.x5c.map(x=>Buffer.from(x,'base64')), f=files[which];f[Math.floor(i*f.length/25)]^=1+i;
    await refused(checkChain(files.map(x=>x.toString('base64')),real.signedAt));
  }
});
test('a good purchase is read, and everything about it must be right',async()=>{
  const a=await store(), open=async changes=>openPurchase(await a.purchase(changes),{},a.options);
  assert.equal((await open()).number,'2000000123');assert.equal((await open({environment:'Sandbox'})).sandbox,true);
  assert.equal((await open({revocationDate:Date.now()})).refunded,true);
  for(const wrong of [{bundleId:'com.evil.app'},{productId:'com.bahja90.aether.other'},{type:'Consumable'},{environment:'Xcode'},{environment:'LocalTesting'},{environment:undefined},
    {originalTransactionId:''},{originalTransactionId:"1' OR 1=1"},{originalTransactionId:42},{signedDate:Date.now()+86400e3},{signedDate:undefined},{signedDate:'now'}])await refused(open(wrong));
  await refused(openPurchase(await a.purchase(),{APP_BUNDLE_ID:'com.new.aether'},a.options),/another product/);
});
test('a purchase signed by anyone but Apple is refused',async()=>{
  const a=await store(), evil=await store(), t=a.transaction(), open=jws=>openSigned(jws,a.options);
  await open(await a.sign(t));
  await refused(openSigned(await a.sign(t)),/root/);                                        // production trusts only the real root
  await refused(open(await evil.sign(t)),/root/);                                          // their own complete chain
  await refused(open(await evil.sign(t,{},evil.leafKey,[evil.leaf,evil.middle,a.root])));   // their chain under the right root
  await refused(open(await evil.sign(t,{},evil.leafKey,[evil.leaf,a.middle,a.root])));      // their leaf under the right intermediate
  await refused(open(await evil.sign(t,{},evil.leafKey,a.chain)),/signature/);              // the right certificates, the wrong key
  await refused(open(await a.sign(t,{},a.leafKey,[a.leaf])));                               // Xcode sends a single certificate
  await refused(open(await a.sign(t,{alg:'none'})),/algorithm/);await refused(open(await a.sign(t,{alg:'HS256'})),/algorithm/);
  await refused(open(await a.sign(t,{x5c:undefined})));await refused(open(await a.sign(t,{x5c:'text'})));await refused(open(await a.sign(t,{crit:['b64'],b64:false})));
  const [h,p,s]=(await a.sign(t)).split('.'), other=Buffer.from(JSON.stringify({...t,originalTransactionId:'9'})).toString('base64url');
  await refused(open(`${h}.${other}.${s}`),/signature/);await refused(open(`${h}.${p}.`));await refused(open(`${h}.${p}.${Buffer.alloc(64).toString('base64url')}`));
  for(const junk of [undefined,null,42,{},'','a.b','a.b.c','a.b.c.d','..'])await refused(open(junk));
});
test('Apple’s root also signs certificates for other things; those don’t count',async()=>{
  for(const broken of [{signing:{marker:undefined}},{intermediate:{marker:undefined}},{signing:{marker:MARK.intermediate}},{intermediate:{ca:false}},{signing:{ca:true}},
    {signing:{critical:'551d1e'}},{signing:{issuer:'Somebody else'}},{signing:{until:Date.now()-1000}},{intermediate:{from:Date.now()+3600e3}}]){
    const a=await store(broken);await refused(openSigned(await a.purchase(),a.options));
  }
  // A leaf certificate may not be used to issue another one.
  const a=await store(), key=await keys('P-256');
  const fake=await certificate({subject:'Fake',issuer:'Leaf',key,issuerKey:a.leafKey,marker:MARK.signing,signedWith:'SHA-256'});
  await refused(openSigned(await sign(a.transaction(),key,[fake,a.leaf,a.root]),a.options));
});

/* ---------- Passes and downloads ---------- */
test('a supporter gets a pass and the clean file, whole or in parts',async t=>{
  const s=await protectedSite(t), pass=await s.good();
  const r=await s.fetch(pass);assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),Buffer.from(s.file));
  assert.equal(r.headers.get('cache-control'),'private, no-store','no cache may keep it for others');
  const part=await s.fetch(pass,{range:'bytes=4000-'});assert.equal(part.status,206);assert.equal(part.headers.get('content-range'),'bytes 4000-4999/5000');
  assert.deepEqual(Buffer.from(await part.arrayBuffer()),Buffer.from(s.file.slice(4000)));
  assert.equal((await s.fetch(pass,{},'11111111-1111-1111-1111-111111111111')).status,404);
});
test('without a real purchase there is no pass and no file',async t=>{
  const s=await protectedSite(t);
  assert.equal((await s.pass(await (await store()).purchase())).status,403);
  for(const bad of [undefined,'x',{supporter:true},['a']])assert.equal((await s.pass(bad)).status,403);
  assert.equal((await s.pass(await s.apple.purchase({revocationDate:Date.now()}),'192.0.2.8')).status,403,'refunded');
  assert.equal((await s.pass(await s.apple.purchase({isUpgraded:true}),'192.0.2.8')).status,403);
  for(const pass of [undefined,'','0'.repeat(64),"' OR 1=1 --"])assert.equal((await s.fetch(pass)).status,401);
  // The real routes trust Apple only, whatever a request says.
  assert.equal((await s.call('clean/pass',{method:'POST',payload:{transaction:await s.apple.purchase(),root:s.apple.options.root},ip:'192.0.2.9'})).status,403);
  assert.equal((await s.call(`clean/${s.id}`)).status,401);
  assert.equal((await s.call(`clean/${s.id}?pass=${await s.good()}`)).status,401,'a pass in the address would end up in logs');
  assert.equal((await s.call('apple/notifications',{method:'POST',payload:{signedPayload:await s.apple.notice('REFUND')}})).status,400);
});
test('a pass ends after an hour, and only hashes are stored',async t=>{
  const s=await protectedSite(t), pass=await s.good(), row=s.sql.prepare('SELECT * FROM clean_passes').get();
  assert.ok(!JSON.stringify(row).includes(pass)&&!JSON.stringify(row).includes('2000000123'));
  assert.ok(row.expires<=Date.now()/1000+3601);s.sql.exec('UPDATE clean_passes SET expires=expires-3600');
  assert.equal((await s.fetch(pass)).status,401);
});
test('one purchase shared with a crowd stops at the daily limit, however the requests are sent',async t=>{
  const s=await protectedSite(t), before=DAILY.downloads;t.after(()=>{DAILY.downloads=before;});DAILY.downloads=12;
  const passes=await Promise.all([1,2,3].map(i=>s.good({},`198.51.100.${i}`)));
  const results=await Promise.all(Array.from({length:60},(_,i)=>s.fetch(passes[i%3],{ip:`203.0.113.${i+1}`,range:i%2?'bytes=1-':undefined})));
  assert.equal(results.filter(r=>r.status<300).length,12);assert.equal(results.filter(r=>r.status===429).length,48);
  assert.equal((await s.fetch(await s.good({originalTransactionId:'77'},'198.51.100.9'))).status,200,'other supporters are not affected');
});
test('test purchases get less, also all together',async t=>{
  const s=await protectedSite(t), before={...DAILY};t.after(()=>Object.assign(DAILY,before));Object.assign(DAILY,{sandboxDownloads:3,sandboxTogether:5});
  const get=async n=>{const pass=await s.good({environment:'Sandbox',originalTransactionId:n},`198.51.100.${n}`);let ok=0;for(let i=0;i<5;i++)if((await s.fetch(pass)).status===200)ok++;return ok;};
  assert.deepEqual([await get('1'),await get('2'),await get('3')],[3,2,0]);assert.equal((await s.fetch(await s.good({},'198.51.100.99'))).status,200,'real purchases still work');
});
test('asking for passes is limited per network before any certificate is read',async t=>{
  const s=await protectedSite(t);let last;for(let i=0;i<12;i++)last=await s.pass('x.y.z','192.0.2.77');assert.equal(last.status,429);
});
test('a wallpaper that was taken down is gone for supporters too',async t=>{
  const s=await protectedSite(t), pass=await s.good();await s.admin(`admin/catalog/${s.id}/remove`,'POST',{});assert.equal((await s.fetch(pass)).status,404);
});

/* ---------- Refunds ---------- */
test('after a refund old passes and old purchase records stop working; a reversed refund brings them back',async t=>{
  const s=await protectedSite(t), pass=await s.good(), old=await s.apple.purchase(), at=Date.now();
  assert.equal((await s.notice('REFUND',{},{signedDate:at})).status,200);
  assert.equal((await s.fetch(pass)).status,401);assert.equal((await s.pass(old,'192.0.2.20')).status,403,'the record from before the refund');
  assert.equal((await s.notice('REFUND_REVERSED',{},{signedDate:at-5000})).status,200);
  assert.equal((await s.pass(old,'192.0.2.20')).status,403,'an older message changes nothing');
  await s.notice('REFUND_REVERSED',{},{signedDate:at+1000});assert.equal((await s.pass(old,'192.0.2.20')).status,200);
  await s.notice('REVOKE',{},{signedDate:at+2000});assert.equal((await s.pass(old,'192.0.2.20')).status,403,'family sharing ended');
});
test('nobody but Apple can take a purchase away, and other messages change nothing',async t=>{
  const s=await protectedSite(t), pass=await s.good(), evil=await store(), send=p=>appleNotification(post('apple/notifications',{signedPayload:p}),s.env,s.apple.options);
  await assert.rejects(async()=>send(await evil.notice('REFUND')));await assert.rejects(async()=>send(await s.apple.notice('REFUND',{},{bundleId:'com.evil.app'})));
  await assert.rejects(async()=>send(await s.apple.notice('REFUND',{bundleId:'com.evil.app'})));
  assert.equal((await send(await s.apple.purchase())).status,200,'a purchase is not a refund');
  assert.equal((await s.notice('TEST')).status,200);assert.equal((await s.fetch(pass)).status,200);
});

/* ---------- Moving published wallpapers over ---------- */
test('switch-over: marked copy, private original, one catalog change, and only then the public original goes',async t=>{
  const s=await site(t), file=png(3000), id=CATALOG_ID, catalog=await s.catalog(), w=catalog.wallpapers[0];
  Object.assign(w,{variants:[{id:'V',pixelWidth:5504,pixelHeight:3072,label:''}],isFavorite:false});
  Object.assign(w.remoteAsset,{url:'https://pub-d4eb33962237430cb93ba7ef5996bdda.r2.dev/Elden%20Ring%20%201.png',sha256:sha(file),byteCount:file.length});
  await s.env.CATALOG.put('catalog.json',JSON.stringify(catalog));await s.env.CATALOG.put('Elden Ring  1.png',file);
  const step=(name,method='POST')=>s.admin(`admin/marked/catalog/${id}/${name}`,method,method==='POST'?{}:undefined), state=async()=>(await (await s.admin('admin/marked')).json()).wallpapers[0].state;
  assert.deepEqual(new Uint8Array(await (await step('original','GET')).arrayBuffer()),file);
  assert.equal(await state(),'open');assert.equal((await step('prepare')).status,400);assert.equal((await step('clean-up')).status,400);
  await assert.rejects(s.mark(id,'catalog',file,'png'),/clean original/);await assert.rejects(s.mark(id,'catalog',png(200),'jpg'),/valid picture/);await assert.rejects(s.mark(id,'catalog',jpeg(),'mp4'));
  const marked=await s.mark(id,'catalog');assert.equal(await state(),'marked');
  assert.deepEqual(await (await s.admin('admin/marked/switch','POST',{})).json(),{switched:0},'nothing is prepared yet');
  const before=JSON.stringify(await s.catalog());
  assert.equal((await step('prepare')).status,200);assert.equal(await state(),'prepared');assert.equal(JSON.stringify(await s.catalog()),before,'still nothing public changed');
  assert.equal((await step('clean-up')).status,400,'the catalog still uses the public original');
  assert.deepEqual(await (await s.admin('admin/marked/switch','POST',{})).json(),{switched:1});assert.equal(await state(),'protected');
  const a=(await s.catalog()).wallpapers[0].remoteAsset;
  assert.deepEqual(a.clean,{sha256:sha(file),byteCount:3000,extension:'png'});assert.equal(a.sha256,sha(marked));assert.equal(a.byteCount,marked.length);
  assert.deepEqual(s.env.CATALOG.objects.get(new URL(a.url).pathname.slice(1)).bytes,marked);
  // The public original stays while the private one is missing.
  const key=originalKey(id,sha(file)), kept=s.env.SUBMISSIONS.objects.get(key);s.env.SUBMISSIONS.objects.delete(key);
  assert.equal((await step('clean-up')).status,400);assert.ok(s.env.CATALOG.objects.has('Elden Ring  1.png'));s.env.SUBMISSIONS.objects.set(key,kept);
  assert.equal((await step('clean-up')).status,200);assert.ok(!s.env.CATALOG.objects.has('Elden Ring  1.png'));assert.equal(await state(),'done');
  assert.deepEqual(s.env.SUBMISSIONS.objects.get(key).bytes,file);
});
test('only the owner can touch watermarked copies',async t=>{
  const s=await site(t);
  for(const [path,method] of [['admin/marked','GET'],['admin/marked/switch','POST'],[`admin/marked/catalog/${CATALOG_ID}/original`,'GET'],[`admin/marked/catalog/${CATALOG_ID}`,'POST'],[`admin/marked/catalog/${CATALOG_ID}/clean-up`,'POST']])
    assert.equal((await s.call(path,{method,payload:method==='POST'?{}:undefined})).status,403,path);
});

test('the mark is where the app expects it (Release066Tests checks the same numbers)',()=>{
  const code=readFileSync(new URL('../dist/admin/mark.js',import.meta.url),'utf8').match(/export (function markRect[\s\S]*?\n\})/)[1];
  const r=new Function(`${code};return markRect;`)()(5504,3072);
  for(const [key,value] of Object.entries({x:440.32,y:2503.36,width:1238.4,height:261.44}))assert.ok(Math.abs(r[key]-value)<0.01,`${key} ${r[key]}`);
});
