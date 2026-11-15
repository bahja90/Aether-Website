import {requireAdmin} from '../../server/access.js';
export async function onRequest({request,env,next}) {
  try { await requireAdmin(request,env); return next(); }
  catch { return new Response('Admin access is restricted. Sign in through the configured Cloudflare Access application.',{status:403,headers:{'Cache-Control':'no-store'}}); }
}
