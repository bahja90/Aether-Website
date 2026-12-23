// Checks what Apple signed: a purchase ("transaction") from the Mac app, and Apple's own messages about
// refunds. Both are JWS texts that carry three certificates: the signing certificate, Apple's
// intermediate and Apple's root. Nothing in them is believed until the whole chain ends at the one
// root certificate named below. No npm packages (docs/SECURITY.md), so the few certificate fields that
// matter are read here and every signature is checked by Web Crypto.
//
// The rules follow Apple's App Store Server Library: exactly three certificates, ES256 only, validity
// checked for the moment of signing, and Apple's two marker extensions required, because Apple's root
// also signs certificates that have nothing to do with purchases.

/** SHA-256 of "Apple Root CA - G3" (https://www.apple.com/certificateauthority/). */
export const APPLE_ROOT_SHA256='63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179';
/** The app and its one purchase. The variables are only needed if the app is registered under a new ID. */
export const appID=env=>env.APP_BUNDLE_ID||'com.bahja90.aether';
export const productID=env=>env.APP_PRODUCT_ID||'com.bahja90.aether.removeWatermark';

/** Not signed by Apple, or not for this purchase. The reason is for tests and logs, never for the caller. */
export class NotApple extends Error{}
const refuse=reason=>{throw new NotApple(reason);};
const MAX_CLOCK_DIFFERENCE=5*60*1000;

// ---------- Bytes ----------
const fromBase64=text=>{
  if(typeof text!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(text))refuse('base64');
  try{return Uint8Array.from(atob(text),c=>c.charCodeAt(0));}catch{return refuse('base64');}
};
const fromBase64URL=text=>/^[A-Za-z0-9_-]+$/.test(text)?fromBase64(text.replace(/-/g,'+').replace(/_/g,'/')):refuse('base64url');
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);

// ---------- Certificates (X.509, DER) ----------
/** One DER element at `at`: its tag, its content and the whole element. Refuses anything malformed. */
function element(bytes,at,end=bytes.length){
  if(at+2>end)refuse('der');
  const tag=bytes[at];let length=bytes[at+1], start=at+2;
  if((tag&0x1f)===0x1f)refuse('der');
  if(length&0x80){
    const count=length&0x7f;if(count<1||count>3||start+count>end)refuse('der');
    length=0;for(let i=0;i<count;i++)length=length*256+bytes[start+i];
    if(length<0x80||(count>1&&bytes[start]===0))refuse('der');
    start+=count;
  }
  if(start+length>end)refuse('der');
  return {tag,content:bytes.subarray(start,start+length),whole:bytes.subarray(at,start+length),end:start+length};
}
function children(bytes){const list=[];for(let at=0;at<bytes.length;){const e=element(bytes,at);list.push(e);at=e.end;}return list;}
const expect=(e,tag)=>e&&e.tag===tag?e:refuse('der');

const SEQUENCE=0x30, OID=0x06, BIT_STRING=0x03, OCTET_STRING=0x04, INTEGER=0x02, BOOLEAN=0x01;
const ECDSA_SHA256='2a8648ce3d040302', ECDSA_SHA384='2a8648ce3d040303', EC_KEY='2a8648ce3d0201';
const CURVES={'2a8648ce3d030107':{name:'P-256',size:32},'2b81040022':{name:'P-384',size:48}};
const BASIC_CONSTRAINTS='551d13', KEY_USAGE='551d0f';
// 1.2.840.113635.100.6.11.1 (App Store receipt signing) and 1.2.840.113635.100.6.2.1 (its intermediate).
export const SIGNING_MARKER='2a864886f76364060b01', INTERMEDIATE_MARKER='2a864886f76364060201';

function time(e){
  const text=String.fromCharCode(...e.content);
  const m=e.tag===0x17?text.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/):e.tag===0x18?text.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/):null;
  if(!m)refuse('der');
  const year=e.tag===0x17?(Number(m[1])<50?2000:1900)+Number(m[1]):Number(m[1]);
  return Date.UTC(year,m[2]-1,m[3],m[4],m[5],m[6]);
}
export function readCertificate(der){
  const outer=expect(element(der,0),SEQUENCE);if(outer.end!==der.length)refuse('der');
  const [body,algorithm,signature,extra]=children(outer.content);
  expect(body,SEQUENCE);expect(algorithm,SEQUENCE);expect(signature,BIT_STRING);if(extra||signature.content[0]!==0)refuse('der');
  const fields=children(body.content);
  if(fields[0]?.tag!==0xa0)refuse('not a version 3 certificate');
  const [,,inner,issuer,validity,subject,key]=fields;
  for(const f of [inner,issuer,validity,subject,key])expect(f,SEQUENCE);
  if(!same(inner.whole,algorithm.whole))refuse('two signature algorithms');
  const signedWith=hex(expect(children(algorithm.content)[0],OID).content);
  const [from,until]=children(validity.content);if(!from||!until)refuse('der');
  const [keyType,point]=children(key.content);
  const [keyOID,curve]=children(expect(keyType,SEQUENCE).content);
  if(hex(expect(keyOID,OID).content)!==EC_KEY)refuse('not an elliptic curve key');
  expect(point,BIT_STRING);
  const extensions=new Map(), list=fields.find(f=>f.tag===0xa3);
  if(list)for(const e of children(expect(children(list.content)[0],SEQUENCE).content)){
    const parts=children(expect(e,SEQUENCE).content), oid=hex(expect(parts[0],OID).content);
    const critical=parts.length===3&&expect(parts[1],BOOLEAN).content[0]!==0;
    if(extensions.has(oid))refuse('repeated extension');
    extensions.set(oid,{critical,value:expect(parts.at(-1),OCTET_STRING).content});
  }
  return {body:body.whole,signature:signature.content.subarray(1),signedWith,issuer:issuer.whole,subject:subject.whole,
    from:time(from),until:time(until),key:key.whole,curve:CURVES[hex(expect(curve,OID).content)]||refuse('curve'),extensions};
}
const publicKey=certificate=>crypto.subtle.importKey('spki',certificate.key,{name:'ECDSA',namedCurve:certificate.curve.name},false,['verify']);

/** A certificate's signature is two DER numbers; Web Crypto wants them side by side at full length. */
function rawSignature(der,size){
  const outer=expect(element(der,0),SEQUENCE);if(outer.end!==der.length)refuse('der');
  const numbers=children(outer.content);if(numbers.length!==2)refuse('der');
  const raw=new Uint8Array(size*2);
  numbers.forEach((n,i)=>{
    let value=expect(n,INTEGER).content;while(value.length>1&&value[0]===0)value=value.subarray(1);
    if(value.length>size)refuse('der');
    raw.set(value,size*(i+1)-value.length);
  });
  return raw;
}
async function signedBy(certificate,issuer){
  if(!same(certificate.issuer,issuer.subject))refuse('issuer');
  const hash={[ECDSA_SHA256]:'SHA-256',[ECDSA_SHA384]:'SHA-384'}[certificate.signedWith]||refuse('signature algorithm');
  if(!await crypto.subtle.verify({name:'ECDSA',hash},await publicKey(issuer),rawSignature(certificate.signature,issuer.curve.size),certificate.body))refuse('certificate signature');
}
function mayIssue(certificate){
  const value=certificate.extensions.get(BASIC_CONSTRAINTS)?.value;if(!value)return false;
  const flag=children(expect(element(value,0),SEQUENCE).content)[0];
  const usage=certificate.extensions.get(KEY_USAGE)?.value, bits=usage&&expect(element(usage,0),BIT_STRING).content;
  return flag?.tag===BOOLEAN&&flag.content[0]!==0&&(!bits||Boolean(bits[1]&0x04)); // 0x04: may sign certificates
}
const understood=new Set([BASIC_CONSTRAINTS,KEY_USAGE,SIGNING_MARKER,INTERMEDIATE_MARKER]);

/** Checks the three certificates at the moment `when` (milliseconds) and returns the signing certificate. */
export async function checkChain(x5c,when,root=APPLE_ROOT_SHA256){
  if(!Array.isArray(x5c)||x5c.length!==3)refuse('three certificates expected');
  const files=x5c.map(fromBase64);
  // The root is known by its fingerprint, so nobody else's root is ever parsed or trusted.
  if(hex(new Uint8Array(await crypto.subtle.digest('SHA-256',files[2])))!==root)refuse('root certificate');
  const [signing,intermediate,top]=files.map(readCertificate);
  for(const c of [signing,intermediate,top]){
    if(!(when>=c.from&&when<=c.until))refuse('certificate not valid at that time');
    for(const [oid,e] of c.extensions)if(e.critical&&!understood.has(oid))refuse('unknown critical extension');
  }
  if(!mayIssue(top)||!mayIssue(intermediate)||mayIssue(signing))refuse('certificate role');
  if(!signing.extensions.has(SIGNING_MARKER)||!intermediate.extensions.has(INTERMEDIATE_MARKER))refuse('not an App Store certificate');
  await signedBy(intermediate,top);
  await signedBy(signing,intermediate);
  return signing;
}

/** The content of a JWS signed by Apple; throws NotApple for anything else. */
export async function openSigned(jws,{root=APPLE_ROOT_SHA256,now=Date.now()}={}){
  const parts=typeof jws==='string'?jws.split('.'):[];if(parts.length!==3)refuse('not a JWS');
  const read=part=>{try{const v=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(fromBase64URL(part)));if(v&&typeof v==='object'&&!Array.isArray(v))return v;}catch{}return refuse('JSON');};
  const header=read(parts[0]), content=read(parts[1]);
  if(header.alg!=='ES256'||header.crit!==undefined)refuse('algorithm');
  // The date is only used to pick the moment the certificates must have been valid; it counts for
  // nothing until the signature over it has been checked below.
  const when=content.signedDate;
  if(!Number.isFinite(when)||when>now+MAX_CLOCK_DIFFERENCE)refuse('signing date');
  const signing=await checkChain(header.x5c,when,root);
  if(signing.curve.name!=='P-256')refuse('curve');
  const signature=fromBase64URL(parts[2]);if(signature.length!==64)refuse('signature');
  if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},await publicKey(signing),signature,new TextEncoder().encode(`${parts[0]}.${parts[1]}`)))refuse('signature');
  return content;
}

/**
 * "Support this art", as Apple signed it. The same rules as PurchaseStore.grantsUnlock in the app.
 * TestFlight and App Review buy in Apple's sandbox, so that counts (with a lower limit); purchases
 * from Xcode's own test shop are signed on somebody's Mac and never get past the certificates.
 */
export async function openPurchase(jws,env,options){
  const t=await openSigned(jws,options);
  if(t.bundleId!==appID(env)||t.productId!==productID(env)||t.type!=='Non-Consumable')refuse('another product');
  if(!['Production','Sandbox'].includes(t.environment))refuse('environment');
  if(typeof t.originalTransactionId!=='string'||!/^\d{1,32}$/.test(t.originalTransactionId))refuse('purchase number');
  return {number:t.originalTransactionId,environment:t.environment,sandbox:t.environment==='Sandbox',signedDate:t.signedDate,
    refunded:t.revocationDate!==undefined&&t.revocationDate!==null,upgraded:t.isUpgraded===true};
}
