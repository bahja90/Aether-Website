// Artist recognition (Aether 0.64): how often each artist's published wallpapers are
// downloaded and kept, an email that tells them, and a Featured Artist on the homepage.
// Downloads come from the anonymous counter (everyone, 0.64.10+) or, if larger, from installations
// that share usage; keeps only from installations that share usage.
import {json,body} from './util.js';
import {SIGNATURE} from './email.js';
import {sendEmail} from './email.js';
import {downloadTotals} from './downloads.js';

const WEEK=7*24*3600*1000;

/** Published artists with their wallpapers and the download and keep counts of each. */
export async function artistStats(env){
  const [subs,downloads,keeps]=await Promise.all([
    env.DB.prepare("SELECT author_name,author_email,author_url,title,wallpaper_id,published_at FROM submissions WHERE status='published' AND wallpaper_id!='' ORDER BY author_name,published_at").all(),
    downloadTotals(env),
    env.DB.prepare('SELECT wallpaper_id,COUNT(*) count FROM keeps GROUP BY wallpaper_id').all().catch(()=>({results:[]}))
  ]);
  const d=new Map([...downloads].map(([id,t])=>[id,t.total]));
  const k=new Map(keeps.results.map(r=>[r.wallpaper_id.toLowerCase(),r.count]));
  const artists=new Map();
  for(const s of subs.results){
    const key=s.author_email.toLowerCase();
    if(!artists.has(key))artists.set(key,{name:s.author_name,email:s.author_email,url:s.author_url,wallpapers:[],downloads:0,keeps:0});
    const a=artists.get(key),id=s.wallpaper_id.toLowerCase();
    const w={id,title:s.title,downloads:d.get(id)||0,keeps:k.get(id)||0};
    a.wallpapers.push(w);a.downloads+=w.downloads;a.keeps+=w.keeps;a.name=s.author_name;a.url=s.author_url||a.url;
  }
  return [...artists.values()].sort((x,y)=>y.keeps-x.keeps||y.downloads-x.downloads||x.name.localeCompare(y.name));
}

export function numbersEmail(a){
  const lines=a.wallpapers.map(w=>`• “${w.title}”: downloaded ${w.downloads} ${w.downloads===1?'time':'times'}, kept on a desktop by ${w.keeps} ${w.keeps===1?'person':'people'}`).join('\n');
  return {subject:'How your wallpapers are doing in Aether',text:
`Hi ${a.name},

Here is how your work is doing in Aether Engine:

${lines}

Downloads count everyone who downloaded it in Aether. "Kept" means someone had it on their desktop for a full day; it only includes people who chose to share anonymous usage, so the real number is higher.

See all your numbers, ratings and the status of every submission any time: https://aetherart.app/artist.html

Thank you for sharing your art.

${SIGNATURE}`};
}

const setting=async(env,key)=>(await env.DB.prepare('SELECT value,updated_at FROM settings WHERE key=?').bind(key).first());
const putSetting=(env,key,value)=>env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(key,value).run();

/** Admin routes: GET admin/artists, POST admin/artists/email, PUT admin/settings/featured-artist. */
export async function adminArtists(request,env,route){
  if(route==='admin/artists'&&request.method==='GET'){
    const [artists,featured,emailed]=await Promise.all([artistStats(env),setting(env,'featured_artist'),setting(env,'artists_emailed_at')]);
    return json({artists:artists.map(({email,...a})=>({...a,email})),featured:featured?.value||'',
      lastEmailed:emailed?.value||'',emailConfigured:Boolean(env.RESEND_API_KEY)});
  }
  if(route==='admin/artists/email'&&request.method==='POST'){
    if(!env.RESEND_API_KEY)return json({error:'Email is not set up.'},409);
    const last=Date.parse((await setting(env,'artists_emailed_at'))?.value||'');
    if(Number.isFinite(last)&&Date.now()-last<WEEK)return json({error:'Artists were emailed less than a week ago.'},409);
    const artists=await artistStats(env);
    let sent=0,failed=0;
    for(const a of artists){(await sendEmail(env,{to:a.email,...numbersEmail(a)}))==='sent'?sent++:failed++;}
    await putSetting(env,'artists_emailed_at',new Date().toISOString());
    return json({sent,failed});
  }
  if(route==='admin/settings/featured-artist'&&request.method==='PUT'){
    const b=await body(request);const name=typeof b.name==='string'?b.name.trim():'';
    if(name&&!(await artistStats(env)).some(a=>a.name===name))return json({error:'Choose an artist with published work.'},400);
    await putSetting(env,'featured_artist',name);
    return json({featured:name});
  }
  return json({error:'Not found'},404);
}

/** Public: the Featured Artist chosen in the admin, with up to six of their wallpapers. */
export async function featuredArtist(env,wallpapers){
  const name=(await setting(env,'featured_artist'))?.value||'';
  if(!name)return {artist:null};
  const work=wallpapers.filter(w=>w.author===name&&w.remoteAsset?.thumbnailURL).slice(0,6)
    .map(w=>({id:w.id,title:w.title,kind:w.kind}));
  if(!work.length)return {artist:null};
  const url=wallpapers.find(w=>w.author===name&&typeof w.authorURL==='string'&&w.authorURL.startsWith('https://'))?.authorURL||'';
  return {artist:{name,url,wallpapers:work}};
}
