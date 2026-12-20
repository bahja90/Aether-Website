// Scene Studio on the web: artists without a Mac add Aether's effects and a clock to a picture or
// video, see a live preview, and get an .aetherscene package built in their browser (nothing is
// uploaded until they choose to send it for review). The package matches Aether's SceneArchive:
// "AETHERSCENE1", a 4-byte big-endian manifest length, the JSON manifest, then the files in order.
import {startScene} from './scene-preview.js?v=2';
import {hashFile} from './sha256.js?v=3';

const $=id=>document.getElementById(id);
const el=(tag,attrs={},...children)=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(attrs))k==='class'?e.className=v:e.setAttribute(k,v);for(const c of children)if(c!=null)e.append(c);return e;};
const STILL={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',heic:'image/heic',webp:'image/webp'};
const VIDEO={mp4:'video/mp4',mov:'video/quicktime',m4v:'video/x-m4v'};
// Aether's effects (raw values as the app saves them). "picture" effects move the picture itself:
// Aether draws them with Metal, so the browser shows a note instead, and they need a still.
const EFFECTS=[
  ['Fog','Slow mist drifting across the lower half'],['Embers','Glowing sparks rising'],['Snow','Falling snow'],
  ['Rain','Fine rain streaks'],['Floating Dust','Tiny lit specks floating in the air'],['Fireflies','Soft lights that wander and pulse'],
  ['Light Rays','Sunbeams from the top-left corner'],['Lightning','Occasional distant flashes'],['Vignette','Darker edges draw the eye to the centre'],
  ['Sound Visualiser','Bars along the bottom that move with music','Sound Visualizer'],
  ['Water Ripple','Water in the lower third ripples gently',null,true],['Heat Shimmer','The picture shimmers like hot air',null,true],
  ['Gentle Sway','The top of the picture sways as if in wind',null,true],['Colour Pulse','Brightness and colour breathe slowly','Color Pulse',true],
  ['Soft Bloom','Bright areas glow softly',null,true]
].map(([kind,summary,title,picture])=>({kind,summary,title:title||kind,picture:Boolean(picture)}));
const LIMIT=4;
const CLOCK={styles:['Thin','Bold Aurora','Rounded','Editorial'],colors:['','White','Warm White','Aurora','Sunset','Ice','Gold','Dark Ink'],
  placements:['Top','Center','Bottom Left','Bottom Right','Top Left','Top Right']};

let media=null;            // {file, kind:'Static'|'Animated', ext, width, height, url}
let layers=[];             // [{id, kind, intensity, speed}]
let clock=null;            // null = no clock
let stop=null;

const uuid=()=>crypto.randomUUID().toUpperCase();
const sceneNow=()=>({layers:layers.map(l=>({...l,isEnabled:true})),clock});

function restart(){
  stop?.();stop=null;
  if(!media)return;
  stop=startScene($('studio-canvas'),sceneNow(),{reduced:matchMedia('(prefers-reduced-motion: reduce)').matches});
  const hidden=layers.filter(l=>EFFECTS.find(e=>e.kind===l.kind)?.picture);
  $('studio-note').textContent=hidden.length?`${hidden.map(l=>EFFECTS.find(e=>e.kind===l.kind).title).join(', ')} ${hidden.length===1?'moves':'move'} the picture itself, so ${hidden.length===1?'it shows':'they show'} in Aether, not in this preview.`:'';
}

function say(text,error=false){const s=$('studio-status');s.textContent=text;s.className=error?'status error':'status';}

async function loadMedia(file){
  if(!file)return;
  const ext=file.name.split('.').pop().toLowerCase(), kind=STILL[ext]?'Static':VIDEO[ext]?'Animated':null;
  if(!kind)return say('Use a PNG, JPEG, HEIC or WebP picture, or an MP4, MOV or M4V video.',true);
  if(file.size>2000*1024*1024)return say('This file is larger than 2 GB. Export a smaller version first.',true);
  if(media)URL.revokeObjectURL(media.url);
  const url=URL.createObjectURL(file), stage=$('studio-stage');
  let node;
  try{
    node=await new Promise((resolve,reject)=>{
      if(kind==='Static'){const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(new Error('This browser cannot open the picture. Try a PNG or JPEG.'));i.src=url;}
      else{const v=document.createElement('video');Object.assign(v,{muted:true,loop:true,playsInline:true,autoplay:true});
        v.onloadeddata=()=>resolve(v);v.onerror=()=>reject(new Error('This video cannot be played here. Export it as an H.264 or HEVC MP4.'));v.src=url;}
    });
  }catch(err){URL.revokeObjectURL(url);return say(err.message,true);}
  const width=kind==='Static'?node.naturalWidth:node.videoWidth, height=kind==='Static'?node.naturalHeight:node.videoHeight;
  media={file,kind,ext,width,height,url,node};
  node.className='studio-media';node.setAttribute('alt','');
  stage.querySelector('.studio-media')?.remove();stage.prepend(node);
  if(kind==='Animated')node.play().catch(()=>{});
  $('studio-empty').hidden=true;$('studio-editor').hidden=false;
  // Effects that move the picture need a still.
  if(kind==='Animated')layers=layers.filter(l=>!EFFECTS.find(e=>e.kind===l.kind).picture);
  const small=Math.max(width,height)<3840||Math.min(width,height)<2160;
  $('studio-file').textContent=`${file.name} · ${kind==='Static'?'Still':'Video'} · ${width} × ${height}${small?' · smaller than 4K: fine for your own Mac, but Aether needs 3840 × 2160 or larger to publish it':''}`;
  $('studio-file').className=small?'fine warn':'fine';
  if(!$('studio-title').value)$('studio-title').value=file.name.replace(/\.[^.]+$/,'').replace(/[-_]+/g,' ').slice(0,100);
  say('');renderEffects();restart();
}

function renderEffects(){
  const list=$('studio-effects');list.replaceChildren();
  for(const e of EFFECTS){
    const on=layers.find(l=>l.kind===e.kind), blocked=e.picture&&media?.kind==='Animated';
    const full=!on&&layers.length>=LIMIT;
    const toggle=el('button',{type:'button',class:'effect'+(on?' on':''),'aria-pressed':String(Boolean(on)),title:blocked?'Needs a still picture':e.summary},
      el('strong',{},e.title),el('span',{},blocked?'Needs a still picture':e.summary));
    if(blocked||full)toggle.disabled=true;
    if(full)toggle.title=`Up to ${LIMIT} effects`;
    toggle.addEventListener('click',()=>{
      layers=on?layers.filter(l=>l!==on):[...layers,{id:uuid(),kind:e.kind,intensity:0.6,speed:1}];
      renderEffects();restart();
    });
    const item=el('li',{},toggle);
    if(on){
      const slider=(label,key,min,max,step)=>{
        const input=el('input',{type:'range',min,max,step,value:String(on[key])});
        const out=el('output',{},key==='speed'?`${on[key].toFixed(1)}×`:`${Math.round(on[key]*100)}%`);
        input.addEventListener('input',()=>{on[key]=Number(input.value);out.textContent=key==='speed'?`${on[key].toFixed(1)}×`:`${Math.round(on[key]*100)}%`;restart();});
        return el('label',{class:'slider'},el('span',{},label),input,out);
      };
      item.append(el('div',{class:'effect-controls'},slider('Strength','intensity',0,1,0.05),slider('Speed','speed',0.1,3,0.1)));
    }
    list.append(item);
  }
  $('studio-count').textContent=`${layers.length} of ${LIMIT}`;
}

function readClock(){
  if(!$('clock-on').checked){clock=null;$('clock-options').hidden=true;restart();return;}
  $('clock-options').hidden=false;
  clock={isEnabled:true,style:$('clock-style').value,placement:$('clock-placement').value,size:Number($('clock-size').value),
    showsSeconds:$('clock-seconds').checked,showsDate:$('clock-date').checked,behindSubject:true,showsGreeting:$('clock-greeting').checked,greetingName:''};
  if($('clock-color').value)clock.color=$('clock-color').value;
  $('clock-size-out').textContent=`${Math.round(clock.size*100)}%`;
  restart();
}

function previewJPEG(){
  const n=media.node, w=media.width, h=media.height, width=Math.min(1600,w), height=Math.round(h*width/w);
  const c=document.createElement('canvas');c.width=width;c.height=height;c.getContext('2d').drawImage(n,0,0,width,height);
  return new Promise(resolve=>c.toBlob(b=>resolve(b),'image/jpeg',0.85));
}
const hex=buffer=>Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,'0')).join('');

/** Builds the .aetherscene package as a File, without reading the whole video into memory. */
async function buildPackage(){
  const title=$('studio-title').value.trim().replace(/\s+/g,' ');
  if(title.length<2)throw new Error('Give your scene a title (at least 2 characters).');
  if(!layers.length&&!clock)throw new Error('Add at least one effect or a clock.');
  say('Preparing your scene… 0%');
  const mediaHash=await hashFile(media.file,p=>say(`Preparing your scene… ${Math.round(p*100)}%`));
  const preview=await previewJPEG();
  const files=[{role:'media',name:`media.${media.ext}`,byteCount:media.file.size,sha256:mediaHash}];
  if(preview)files.push({role:'preview',name:'preview.jpg',byteCount:preview.size,sha256:hex(await crypto.subtle.digest('SHA-256',await preview.arrayBuffer()))});
  const author=document.querySelector('.credit-name')?.textContent||'';
  const manifest={format:1,title:title.slice(0,100),author,kind:media.kind,
    layers:layers.map(l=>({id:l.id,kind:l.kind,isEnabled:true,intensity:l.intensity,speed:l.speed,reactsToAudio:false})),
    ...(clock?{clock}:{}),depth:false,files,createdWith:'Aether Art Scene Studio (web)'};
  const json=new TextEncoder().encode(JSON.stringify(manifest));
  const length=new Uint8Array(4);new DataView(length.buffer).setUint32(0,json.length);
  const parts=[new TextEncoder().encode('AETHERSCENE1'),length,json,media.file];
  if(preview)parts.push(preview);
  const safe=title.replace(/[^A-Za-z0-9._-]+/g,'-').replace(/^[.-]+|[.-]+$/g,'').slice(0,60)||'scene';
  say('');
  return new File(parts,`${safe}.aetherscene`,{type:'application/octet-stream'});
}

async function withPackage(button,label,action){
  button.disabled=true;
  try{await action(await buildPackage());}
  catch(err){say(err.message,true);}
  finally{button.disabled=false;button.textContent=label;}
}

export function setupStudio(){
  if(!$('tab-studio'))return;
  const input=$('studio-input'), drop=$('studio-drop');
  input.addEventListener('change',()=>loadMedia(input.files[0]));
  for(const t of ['dragenter','dragover'])drop.addEventListener(t,e=>{e.preventDefault();drop.classList.add('over');});
  for(const t of ['dragleave','drop'])drop.addEventListener(t,()=>drop.classList.remove('over'));
  drop.addEventListener('drop',e=>{e.preventDefault();loadMedia(e.dataTransfer.files[0]);});
  $('studio-change').addEventListener('click',()=>input.click());
  for(const [id,values] of [['clock-style',CLOCK.styles],['clock-color',CLOCK.colors],['clock-placement',CLOCK.placements]])
    $(id).replaceChildren(...values.map(v=>el('option',{value:v},v||'Follows the style')));
  for(const id of ['clock-on','clock-style','clock-color','clock-placement','clock-size','clock-seconds','clock-date','clock-greeting'])
    $(id).addEventListener('input',readClock);
  $('studio-download').addEventListener('click',e=>withPackage(e.currentTarget,'Download .aetherscene',async file=>{
    const a=el('a',{href:URL.createObjectURL(file),download:file.name});document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    say(`Saved ${file.name}. Open it in Aether on a Mac to use it, or send it for review.`);
  }));
  $('studio-send').addEventListener('click',e=>withPackage(e.currentTarget,'Send for Review',async file=>{
    // Hands the package to the Submit Art form, which checks and uploads it.
    const form=$('submit-form'), transfer=new DataTransfer();transfer.items.add(file);
    $('again')?.click();
    form.elements.file.files=transfer.files;form.elements.file.dispatchEvent(new Event('change'));
    form.elements.title.value=$('studio-title').value.trim();
    document.querySelector('.portal-tabs [data-tab=submit]').click();
    form.elements.category.focus();
  }));
  // The preview only runs while the Studio tab is open.
  new MutationObserver(()=>{if($('tab-studio').hidden){stop?.();stop=null;media?.node?.pause?.();}else if(media){media.node.play?.().catch(()=>{});restart();}})
    .observe($('tab-studio'),{attributes:true,attributeFilter:['hidden']});
  renderEffects();
}
setupStudio();
