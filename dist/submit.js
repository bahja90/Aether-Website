// Artist submission form. Everything heavy happens in the browser (fingerprint, size, preview, colours),
// so the server only stores files and never decodes them.
import {hashFile} from './sha256.js?v=3';
import {focusPicker} from './focus-picker.js?v=1';
const $=s=>document.querySelector(s);
const form=$('#submit-form'), message=$('#message'), progress=$('#progress'), send=$('#send');
const formats={png:'Static',jpg:'Static',jpeg:'Static',heic:'Static',webp:'Static',mp4:'Animated',mov:'Animated',m4v:'Animated'};
const mediaTypes={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',heic:'image/heic',webp:'image/webp',mp4:'video/mp4',mov:'video/quicktime',m4v:'video/x-m4v'};

// An .aetherscene made in Aether's Studio: "AETHERSCENE1", a 4-byte manifest length, the JSON
// manifest, then the files. Only the header and manifest are read here; the server checks it all again.
async function readScene(file){
  const head=new Uint8Array(await file.slice(0,16).arrayBuffer());
  if(head.length<16||String.fromCharCode(...head.slice(0,12))!=='AETHERSCENE1')throw new Error('This is not an Aether scene. Export it again from Studio in Aether.');
  const length=((head[12]<<24)|(head[13]<<16)|(head[14]<<8)|head[15])>>>0;
  if(length<2||length>262144||16+length>file.size)throw new Error('This scene file is damaged. Export it again from Studio in Aether.');
  let manifest;try{manifest=JSON.parse(await file.slice(16,16+length).text());}catch{throw new Error('This scene file is damaged. Export it again from Studio in Aether.');}
  if(manifest.format!==1)throw new Error('This scene was made by a newer version of Aether.');
  let offset=16+length, media=null;
  for(const f of manifest.files||[]){
    const ext=String(f.name||'').split('.').pop().toLowerCase();
    if(f.role==='media'){if(media||!formats[ext])throw new Error('A scene must hold one picture or video.');media={start:offset,end:offset+f.byteCount,ext};}
    offset+=f.byteCount;
  }
  if(!media||offset!==file.size)throw new Error('This scene file is incomplete. Export it again from Studio in Aether.');
  const kind=formats[media.ext];
  if(manifest.kind!==kind)throw new Error('This scene file is damaged. Export it again from Studio in Aether.');
  const effects=(manifest.layers||[]).map(l=>l.kind).filter(Boolean);
  return {kind,media:file.slice(media.start,media.end,mediaTypes[media.ext]),effects,clock:manifest.clock||null};
}
let prepared=null, picker=null, previewURL=null;

function say(text,error=false){message.textContent=text;message.className=error?'error':'';}
const hex=n=>Math.round(n).toString(16).padStart(2,'0').toUpperCase();


function loadImage(url){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('This browser cannot open the image. Try a PNG or JPEG.'));img.src=url;});}
function loadVideoFrame(url){
  return new Promise((resolve,reject)=>{
    const v=document.createElement('video');v.muted=true;v.playsInline=true;v.preload='auto';
    v.onerror=()=>reject(new Error('This video cannot be played. Export it as an H.264 or HEVC MP4 and try again.'));
    v.onloadedmetadata=()=>{v.currentTime=Math.min(1,(v.duration||2)/2);};
    v.onseeked=()=>resolve(v);v.src=url;
  });
}

function palette(source,w,h){
  const c=document.createElement('canvas');c.width=48;c.height=27;const g=c.getContext('2d',{willReadFrequently:true});
  g.drawImage(source,0,0,w,h,0,0,48,27);const d=g.getImageData(0,0,48,27).data;
  const avg=(rows)=>{let r=0,gr=0,b=0,n=0;for(let y of rows)for(let x=0;x<48;x++){const i=(y*48+x)*4;r+=d[i];gr+=d[i+1];b+=d[i+2];n++;}return [r/n,gr/n,b/n];};
  const top=avg([...Array(13).keys()]), bottom=avg([...Array(14).keys()].map(y=>y+13));
  let best=[128,128,255],score=-1;
  for(let i=0;i<d.length;i+=4){const mx=Math.max(d[i],d[i+1],d[i+2]),mn=Math.min(d[i],d[i+1],d[i+2]),s=(mx-mn)*(mx/255);if(s>score){score=s;best=[d[i],d[i+1],d[i+2]];}}
  const toHex=([r,gr,b])=>hex(r)+hex(gr)+hex(b);
  return {primary:toHex(top),secondary:toHex(bottom),accent:toHex(best)};
}

function thumbnail(source,w,h){
  const width=Math.min(1280,w),height=Math.round(h*width/w);
  const c=document.createElement('canvas');c.width=width;c.height=height;c.getContext('2d').drawImage(source,0,0,w,h,0,0,width,height);
  return new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(new Error('Could not create a preview.')),'image/jpeg',0.85));
}

async function prepare(file){
  prepared=null;picker=null;$('#preview').hidden=true;
  if(previewURL){URL.revokeObjectURL(previewURL);previewURL=null;}
  if(!file)return;
  const extension=file.name.split('.').pop().toLowerCase();
  const scene=extension==='aetherscene'?await readScene(file):null, kind=scene?scene.kind:formats[extension];
  if(!kind)throw new Error('Use a PNG, JPEG, HEIC or WebP image, an MP4, MOV or M4V video, or an Aether scene.');
  if(file.size>2000*1024*1024)throw new Error(`This file is ${(file.size/1048576).toFixed(0)} MB. The limit is 2 GB. Try a shorter loop or a smaller export (HEVC for video).`);
  say('Checking your file…');
  const url=URL.createObjectURL(scene?scene.media:file);
  try{
    const source=kind==='Static'?await loadImage(url):await loadVideoFrame(url);
    const w=kind==='Static'?source.naturalWidth:source.videoWidth, h=kind==='Static'?source.naturalHeight:source.videoHeight;
    if(Math.max(w,h)<3840||Math.min(w,h)<2160)throw new Error(`This file is ${w} × ${h}. Wallpapers must be at least 3840 × 2160 (4K), for both images and videos.`);
    const thumb=await thumbnail(source,w,h);
    const colours=palette(source,w,h);
    const sha256=await hashFile(file,p=>say(`Checking your file… ${Math.round(p*100)}%`));
    prepared={file,extension,kind,pixelWidth:w,pixelHeight:h,palette:colours,thumb,sha256,scene};
    // The subject marker sits on the preview picture (for a video, a frame from its first seconds).
    previewURL=URL.createObjectURL(thumb);
    picker=focusPicker($('#focus-picker'),{src:previewURL});
    const what=scene?`Scene with a ${kind==='Static'?'still image':'video'}`:(kind==='Static'?'Still image':'Animated video');
    const extras=scene?[scene.effects.length?`effects: ${scene.effects.join(', ')}`:'',scene.clock?'its own clock':''].filter(Boolean):[];
    $('#file-info').textContent=`${what} · ${w} × ${h} · ${(file.size/1048576).toFixed(1)} MB${extras.length?' · '+extras.join(' · '):''}`;
    $('#preview').hidden=false;say('');
  }finally{URL.revokeObjectURL(url);}
}

function put(path,token,blob,onProgress){
  return new Promise((resolve,reject)=>{
    const x=new XMLHttpRequest();x.open('PUT',path);x.setRequestHeader('X-Upload-Token',token);
    x.upload.onprogress=e=>e.lengthComputable&&onProgress?.(e.loaded/e.total);
    x.onload=()=>{let data={};try{data=JSON.parse(x.responseText);}catch{}x.status<300?resolve(data):reject(new Error(data.error||'Upload failed. Please try again.'));};
    x.onerror=()=>reject(new Error('The connection was lost. Please try again.'));x.send(blob);
  });
}
async function call(path,payload,token){
  const headers={'Content-Type':'application/json'};if(token)headers['X-Upload-Token']=token;
  const r=await fetch(path,{method:'POST',headers,body:JSON.stringify(payload||{})});
  const data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.error||'Something went wrong. Please try again.');return data;
}

// On the artist page, "Send another" starts a fresh form in place.
$('#again')?.addEventListener('click',()=>{
  form.reset();prepared=null;picker=null;$('#preview').hidden=true;say('');
  form.hidden=false;$('#done').hidden=true;form.scrollIntoView({behavior:'smooth'});
});

const fileInput=form.elements.file;
fileInput.addEventListener('change',()=>prepare(fileInput.files[0]).catch(e=>{prepared=null;say(e.message,true);}));
const drop=$('#drop');
for(const t of ['dragenter','dragover'])drop.addEventListener(t,e=>{e.preventDefault();drop.classList.add('over');});
for(const t of ['dragleave','drop'])drop.addEventListener(t,()=>drop.classList.remove('over'));
drop.addEventListener('drop',e=>{e.preventDefault();if(e.dataTransfer.files[0]){fileInput.files=e.dataTransfer.files;fileInput.dispatchEvent(new Event('change'));}});

form.addEventListener('submit',async e=>{
  e.preventDefault();
  if(!form.reportValidity())return;
  if(!prepared)return say('Choose a wallpaper file first.',true);
  const f=form.elements, tags=f.tags.value.split(',').map(t=>t.trim()).filter(Boolean);
  if(tags.length>5)return say('Use up to 5 tags.',true);
  send.disabled=true;progress.hidden=false;progress.value=0;
  try{
    say('Sending your details…');
    const {id,token,partSize,parts}=await call('/api/submissions',{authorName:f.authorName?.value,authorEmail:f.authorEmail?.value,authorURL:f.authorURL?.value,
      title:f.title.value,category:f.category.value,tags,description:f.description.value,aiTools:f.aiTools.value,rights:f.rights.checked,agreement:f.rights.dataset.agreement,
      extension:prepared.extension,sceneKind:prepared.scene?prepared.kind:undefined,byteCount:prepared.file.size,sha256:prepared.sha256,
      pixelWidth:prepared.pixelWidth,pixelHeight:prepared.pixelHeight,palette:prepared.palette,focusPoint:picker?.get()||undefined});
    say('Uploading your wallpaper…');
    for(let n=1;n<=parts;n++){
      const piece=prepared.file.slice((n-1)*partSize,n*partSize);
      for(let attempt=1;;attempt++){
        try{await put(`/api/submissions/${id}/file?part=${n}`,token,piece,p=>{progress.value=Math.round(((n-1+p)/parts)*95);});break;}
        catch(err){if(attempt>=3)throw err;say(`Connection problem, retrying part ${n} of ${parts}…`);await new Promise(r=>setTimeout(r,2000*attempt));}
      }
      say(parts>1?`Uploading your wallpaper… ${n} of ${parts} parts sent`:'Uploading your wallpaper…');
    }
    await put(`/api/submissions/${id}/thumbnail`,token,prepared.thumb);
    progress.value=100;say('Verifying the upload…');
    const result=await call(`/api/submissions/${id}/complete`,{},token);
    form.hidden=true;$('#done').hidden=false;
    if(!result.email&&f.authorEmail)$('#done-text').textContent='Your wallpaper is waiting for review. You will hear from us by email when the review is done.';
    document.dispatchEvent(new CustomEvent('aether:submitted',{detail:{id}}));
    $('#done').scrollIntoView({behavior:'smooth'});
  }catch(err){say(err.message,true);}
  finally{send.disabled=false;progress.hidden=true;}
});
