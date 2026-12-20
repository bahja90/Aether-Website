// "Submit your art": artists sign up or log in first. Signed-in artists go straight to their own page.
// The old open form shows only while the Observatory's "open form" switch is on.
const $=id=>document.getElementById(id);
$('quick-open')?.addEventListener('click',()=>{$('quick').hidden=false;$('quick-link').hidden=true;$('quick').scrollIntoView({behavior:'smooth'});});
try{
  const r=await fetch('/api/submissions/status',{credentials:'same-origin'});
  const s=await r.json();
  if(s.signedIn){location.replace('artist.html#submit');}
  else if(s.openForm)$('quick-link').hidden=false;
}catch{}
