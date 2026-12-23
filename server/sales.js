// Optional official daily Apple sales reports. Credentials remain server-side.
import {productID} from './apple.js';
export async function sales(env) {
  const required=['ASC_ISSUER_ID','ASC_KEY_ID','ASC_PRIVATE_KEY','ASC_VENDOR_NUMBER'];
  if(required.some(k=>!env[k])) return {status:'not_connected',message:'Connect App Store Connect Sales and Trends to show verified daily sales.'};
  const base64url=bytes=>btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
  const encode=value=>base64url(new TextEncoder().encode(JSON.stringify(value)));
  const pem=env.ASC_PRIVATE_KEY.replace(/-----[^-]+-----/g,'').replace(/\s/g,'');
  const key=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(pem),c=>c.charCodeAt(0)),{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  const now=Math.floor(Date.now()/1000);
  const unsigned=`${encode({alg:'ES256',kid:env.ASC_KEY_ID,typ:'JWT'})}.${encode({iss:env.ASC_ISSUER_ID,iat:now,exp:now+300,aud:'appstoreconnect-v1'})}`;
  const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(unsigned));
  const day=new Date(Date.now()-86400000).toISOString().slice(0,10);
  const url=new URL('https://api.appstoreconnect.apple.com/v1/salesReports');
  for(const [k,v] of Object.entries({frequency:'DAILY',reportDate:day,reportSubType:'SUMMARY',reportType:'SALES',vendorNumber:env.ASC_VENDOR_NUMBER,version:'1_0'}))url.searchParams.set(`filter[${k}]`,v);
  const response=await fetch(url,{headers:{Authorization:`Bearer ${unsigned}.${base64url(new Uint8Array(signature))}`},signal:AbortSignal.timeout(15000)});
  if(response.status===404)return {status:'pending',date:day,message:'Apple has not made this daily report available yet.'};
  if(!response.ok)return {status:'unavailable',date:day,message:'Apple sales report could not be retrieved. Check API permissions and vendor configuration.'};
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes.length>10*1024*1024)throw new Error('Sales report too large');
  const source=new Response(bytes).body;
  const text=await new Response(bytes[0]===31&&bytes[1]===139?source.pipeThrough(new DecompressionStream('gzip')):source).text();
  if(text.length>30*1024*1024)throw new Error('Sales report too large');
  const [head,...lines]=text.trim().split(/\r?\n/),headers=head.split('\t');
  const index=name=>headers.indexOf(name);
  if(['SKU','Units','Developer Proceeds','Currency of Proceeds'].some(k=>index(k)<0))throw new Error('Unexpected Apple report format');
  let units=0;const proceeds={};
  for(const line of lines){const row=line.split('\t');if(row[index('SKU')]!==productID(env))continue;
    const quantity=Number(row[index('Units')]),amount=Number(row[index('Developer Proceeds')]),currency=row[index('Currency of Proceeds')];
    if(!Number.isFinite(quantity)||!Number.isFinite(amount)||!/^[A-Z]{3}$/.test(currency))throw new Error('Invalid Apple sales row');
    units+=quantity;proceeds[currency]=(proceeds[currency]||0)+quantity*amount;
  }
  return {status:'connected',date:day,units,proceeds,message:'Official daily Apple report. Units include adjustments/refunds; proceeds are grouped by currency, not real-time revenue.'};
}
