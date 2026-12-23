// A made-up "Apple" for the tests: builds real X.509 certificates and signs purchases with them, so
// every rule in server/apple.js can be attacked. Only the root's fingerprint differs from production.
import {webcrypto as c,createHash} from 'node:crypto';

const len=n=>n<128?[n]:n<256?[0x81,n]:[0x82,n>>8,n&255];
const tlv=(tag,...parts)=>{const body=Buffer.concat(parts.map(p=>Buffer.from(p)));return Buffer.concat([Buffer.from([tag,...len(body.length)]),body]);};
const oid=h=>tlv(6,Buffer.from(h,'hex')), seq=(...p)=>tlv(0x30,...p);
const TRUE=tlv(1,[0xff]);
export const MARK={signing:'2a864886f76364060b01',intermediate:'2a864886f76364060201'};
const number=raw=>{let b=Buffer.from(raw);while(b.length>1&&b[0]===0)b=b.subarray(1);return tlv(2,b[0]&0x80?Buffer.concat([Buffer.from([0]),b]):b);};
const time=ms=>tlv(0x18,Buffer.from(new Date(ms).toISOString().replace(/[-:T]|\.\d+/g,'')));
const name=text=>seq(tlv(0x31,seq(oid('550403'),tlv(0x0c,Buffer.from(text)))));
export const keys=curve=>c.subtle.generateKey({name:'ECDSA',namedCurve:curve},true,['sign','verify']);

export async function certificate({subject,issuer,key,issuerKey,ca=false,marker,from=Date.now()-86400e3,until=Date.now()+86400e3,critical,signedWith='SHA-384'}){
  const extension=(id,value,isCritical)=>seq(oid(id),...(isCritical?[TRUE]:[]),tlv(4,value));
  const algorithm=seq(oid(signedWith==='SHA-256'?'2a8648ce3d040302':'2a8648ce3d040303'));
  const body=seq(tlv(0xa0,tlv(2,[2])),tlv(2,c.getRandomValues(new Uint8Array(8)).map((v,i)=>i?v:1)),algorithm,name(issuer),seq(time(from),time(until)),name(subject),
    Buffer.from(await c.subtle.exportKey('spki',key.publicKey)),
    tlv(0xa3,seq(extension('551d13',ca?seq(TRUE):seq(),true),extension('551d0f',tlv(3,ca?[1,0x06]:[7,0x80]),true),
      ...(marker?[extension(marker,tlv(5))]:[]),...(critical?[extension(critical,tlv(5),true)]:[]))));
  const raw=Buffer.from(await c.subtle.sign({name:'ECDSA',hash:signedWith},issuerKey.privateKey,body)), half=raw.length/2;
  return seq(body,algorithm,tlv(3,[0],seq(number(raw.subarray(0,half)),number(raw.subarray(half)))));
}
const url=x=>Buffer.from(x).toString('base64url');
export async function sign(payload,key,x5c,header={}){
  const text=`${url(JSON.stringify({alg:'ES256',x5c:x5c.map(d=>d.toString('base64')),...header}))}.${url(JSON.stringify(payload))}`;
  return `${text}.${url(Buffer.from(await c.subtle.sign({name:'ECDSA',hash:'SHA-256'},key.privateKey,Buffer.from(text))))}`;
}

/** An App Store with its own root: `purchase(changes)` is a signed purchase, `options` makes the server trust it. */
export async function store({signing={},intermediate={}}={}){
  const [rootKey,middleKey,leafKey]=await Promise.all([keys('P-384'),keys('P-384'),keys('P-256')]);
  const root=await certificate({subject:'Root',issuer:'Root',key:rootKey,issuerKey:rootKey,ca:true});
  const middle=await certificate({subject:'Middle',issuer:'Root',key:middleKey,issuerKey:rootKey,ca:true,marker:MARK.intermediate,...intermediate});
  const leaf=await certificate({subject:'Leaf',issuer:'Middle',key:leafKey,issuerKey:middleKey,marker:MARK.signing,...signing});
  const chain=[leaf,middle,root];
  const transaction=(changes={})=>({transactionId:'2000000123',originalTransactionId:'2000000123',bundleId:'com.bahja90.aether',productId:'com.bahja90.aether.removeWatermark',
    type:'Non-Consumable',inAppOwnershipType:'PURCHASED',environment:'Production',signedDate:Date.now(),purchaseDate:Date.now()-1000,...changes});
  return {rootKey,middleKey,leafKey,root,middle,leaf,chain,transaction,options:{root:createHash('sha256').update(root).digest('hex')},
    sign:(payload,header,key=leafKey,x5c=chain)=>sign(payload,key,x5c,header),purchase:changes=>sign(transaction(changes),leafKey,chain),
    async notice(type,changes={},{bundleId='com.bahja90.aether',signedDate=Date.now()}={}){
      return sign({notificationType:type,version:'2.0',signedDate,data:{bundleId,environment:'Production',signedTransactionInfo:await sign(transaction(changes),leafKey,chain)}},leafKey,chain);}};
}
