// Fail closed even on the pages.dev hostname; do not trust an unsigned email/header.
export async function requireAdmin(request, env) {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD || !env.ADMIN_EMAIL) throw new Error('Admin access is not configured');
  const issuer = `https://${env.ACCESS_TEAM_DOMAIN}`;
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)) throw new Error('Invalid Access domain');
  const token = request.headers.get('Cf-Access-Jwt-Assertion') || '';
  const [h, p, s, extra] = token.split('.');
  if (!h || !p || !s || extra) throw new Error('Sign in through Cloudflare Access');
  const decode = x => Uint8Array.from(atob(x.replace(/-/g,'+').replace(/_/g,'/')), c=>c.charCodeAt(0));
  const header = JSON.parse(new TextDecoder().decode(decode(h)));
  const payload = JSON.parse(new TextDecoder().decode(decode(p)));
  const now = Date.now()/1000;
  if (header.alg !== 'RS256' || payload.iss !== issuer || ![].concat(payload.aud || []).includes(env.ACCESS_AUD) ||
      !Number.isFinite(payload.exp) || payload.exp <= now || (payload.nbf && payload.nbf > now + 30) ||
      typeof payload.email !== 'string' || payload.email.toLowerCase() !== env.ADMIN_EMAIL.toLowerCase()) throw new Error('Not authorized');
  const response = await fetch(`${issuer}/cdn-cgi/access/certs`, {signal:AbortSignal.timeout(8000), cf:{cacheTtl:300}});
  if (!response.ok) throw new Error('Identity provider unavailable');
  const {keys} = await response.json();
  const jwk = keys.find(k=>k.kid===header.kid && k.kty==='RSA');
  if (!jwk) throw new Error('Unknown signing key');
  const key = await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(s),new TextEncoder().encode(`${h}.${p}`))) throw new Error('Invalid identity signature');
  return payload;
}
