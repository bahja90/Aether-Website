import {requireAdmin} from '../../server/access.js';
export async function onRequest({request,env,next}) {
  try { await requireAdmin(request,env); }
  catch { return new Response('Admin access is restricted. Sign in through the configured Cloudflare Access application.',{status:403,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}}); }
  const page=await next(), response=new Response(page.body,page);
  // Set here as well as in dist/_headers, so the Observatory never depends on that file alone.
  response.headers.set('Cache-Control','private, no-store');
  response.headers.set('X-Frame-Options','DENY');
  response.headers.set('X-Robots-Tag','noindex');
  return response;
}
