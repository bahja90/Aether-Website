export const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",'Referrer-Policy':'no-referrer'}});
export const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),v=>v.toString(16).padStart(2,'0')).join('');
export const randomHex=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),v=>v.toString(16).padStart(2,'0')).join('');
/** Compares two hashes without revealing, through timing, how much of them matches. */
export function sameHash(a,b){
  if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;
  let difference=0;for(let i=0;i<a.length;i++)difference|=a.charCodeAt(i)^b.charCodeAt(i);
  return difference===0;
}

// ---------- Limits ----------
/**
 * Who a limit counts. One IPv4 address, or one IPv6 /64: a home or server gets a whole /64, so
 * counting single IPv6 addresses would let one person appear as billions of visitors.
 */
export function network(ip){
  const value=String(ip||'').trim().toLowerCase();
  if(!value.includes(':'))return value||'unknown';
  const mapped=value.match(/^(?:0*:)*(?::)?ffff:(\d+\.\d+\.\d+\.\d+)$/);if(mapped)return mapped[1];
  const [head,tail]=value.split('::'), left=head?head.split(':'):[], right=tail?tail.split(':'):[];
  const groups=tail===undefined?left:[...left,...Array(Math.max(0,8-left.length-right.length)).fill('0'),...right];
  return groups.slice(0,4).map(g=>g.replace(/^0+(?=.)/,'')).join(':')+'::/64';
}
export const visitor=request=>network(request.headers.get('CF-Connecting-IP'));

// Counters that already reached their limit, per database, so that a flood of refused requests is
// answered from memory instead of using up the database's daily allowance.
const full=new WeakMap();
/** Counts one more use of `name` in the current window; false once `limit` is passed. Atomic. */
export async function countUp(env,name,limit,seconds=60){
  if(!env.RATE_LIMIT_SALT)throw new Error('Rate limiting is not configured');
  const now=Math.floor(Date.now()/1000), window=Math.floor(now/seconds), ends=(window+1)*seconds;
  const key=await hash(`${env.RATE_LIMIT_SALT}:${name}:${seconds}:${window}`);
  if(!full.has(env.DB))full.set(env.DB,new Map());
  const blocked=full.get(env.DB);
  if((blocked.get(key)||0)>now)return false;
  const row=await env.DB.prepare('INSERT INTO rate_limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count').bind(key,ends+60).first();
  if(row.count>limit){
    if(blocked.size>=5000)blocked.clear();
    blocked.set(key,ends);
    return false;
  }
  // Clearing old counters reads the whole table, so only about one request in fifty does it.
  if(Math.random()<0.02)await env.DB.prepare('DELETE FROM rate_limits WHERE expires < ?').bind(now).run();
  return true;
}
/** How often `name` was counted in the current window, without counting. */
export async function counted(env,name,seconds=60){
  const key=await hash(`${env.RATE_LIMIT_SALT}:${name}:${seconds}:${Math.floor(Date.now()/1000/seconds)}`);
  return (await env.DB.prepare('SELECT count FROM rate_limits WHERE key=?').bind(key).first())?.count||0;
}
export const DAY=86400;
/** False when this visitor's network used `scope` more than `limit` times in the window. */
export const limited=(request,env,scope,limit=60,seconds=60)=>countUp(env,`visitor:${visitor(request)}:${scope}`,limit,seconds);

// ---------- Request bodies ----------
/** A problem with the request itself; the message is safe to show. */
export class BadRequest extends Error{}
/** Reads at most `max` bytes; stops there instead of loading an oversized body into memory. */
export async function readBytes(request,max){
  if(Number(request.headers.get('content-length'))>max)throw new BadRequest('Body too large');
  const reader=request.body?.getReader();if(!reader)throw new BadRequest('Body required');
  const chunks=[];let length=0;
  try{for(;;){const {value,done}=await reader.read();if(done)break;length+=value.length;if(length>max)throw new BadRequest('Body too large');chunks.push(value);}}
  finally{await reader.cancel().catch(()=>{});}
  const bytes=new Uint8Array(length);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  return bytes;
}
export async function body(request,max=8192){
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new BadRequest('JSON required');
  const text=new TextDecoder().decode(await readBytes(request,max));
  let value;try{value=JSON.parse(text);}catch{throw new BadRequest('Invalid JSON');}
  if(!value||typeof value!=='object'||Array.isArray(value))throw new BadRequest('Invalid JSON');
  return value;
}

// ---------- Text people type ----------
// Characters that hide or reorder text (a name could read differently from what it is). The joiners and
// direction marks that Arabic, Persian and emoji need stay allowed.
const hidden=/[\u0000-\u001f\u007f-\u009f\u200b\u2028-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb]/;
export const plainText=v=>!hidden.test(v);
/** Names and titles appear in our emails and in the app, so they can't carry web addresses. */
export const hasLink=v=>/:\/\/|\bwww\./i.test(v);

// ---------- Files ----------
/** The part of a file of `size` bytes that a Range header asks for; null means the whole file. */
export function rangeOf(request,size){
  const m=(request.headers.get('range')||'').match(/^bytes=(\d*)-(\d*)$/);
  if(!m||(!m[1]&&!m[2]))return null;
  let start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2])), end=m[1]&&m[2]?Number(m[2]):size-1;
  end=Math.min(end,size-1);
  return start<=end?{offset:start,length:end-start+1}:null;
}
