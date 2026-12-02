export const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),v=>v.toString(16).padStart(2,'0')).join('');
export async function limited(request,env,scope,limit=60) {
  if(!env.RATE_LIMIT_SALT)throw new Error('Rate limiting is not configured');
  const bucket=Math.floor(Date.now()/60000), ip=request.headers.get('CF-Connecting-IP')||'unknown';
  const key=await hash(`${env.RATE_LIMIT_SALT}:${ip}:${bucket}:${scope}`);
  const result=await env.DB.prepare('INSERT INTO rate_limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count').bind(key,(bucket+2)*60).first();
  if(result.count>limit)return false;
  await env.DB.prepare('DELETE FROM rate_limits WHERE expires < ?').bind(Math.floor(Date.now()/1000)).run();
  return true;
}
export async function body(request,max=8192){
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new Error('JSON required');
  const reader=request.body?.getReader();if(!reader)throw new Error('Body required');
  let text='',length=0;const decoder=new TextDecoder();
  try{for(;;){const {value,done}=await reader.read();if(done)break;length+=value.length;if(length>max)throw new Error('Body too large');text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
  finally {await reader.cancel();}return JSON.parse(text);
}
