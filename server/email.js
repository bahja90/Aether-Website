// Transactional email through Resend (free plan: 100/day, 3,000/month; sending pauses at the cap, never bills).
// The API key is a Pages secret (RESEND_API_KEY). Without it, emails are skipped and the status says so.
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export async function sendEmail(env,{to,subject,text,image}){
  if(!env.RESEND_API_KEY)return 'not_configured';
  // An optional preview picture: only https images on our own catalog hosts.
  const picture=typeof image==='string'&&/^https:\/\/(pub-[0-9a-f]+\.r2\.dev|cdn\.aetherart\.app)\/[^"'<>\s]+\.jpg$/.test(image)
    ?`<p><img src="${escape(image)}" alt="" width="520" style="width:100%;max-width:520px;height:auto;border-radius:12px;display:block"></p>`:'';
  const html=`<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;line-height:1.6;color:#1d1d29;max-width:560px">`
    +picture+text.split('\n\n').map(p=>`<p>${escape(p).replace(/\n/g,'<br>')}</p>`).join('')
    +`<p style="color:#777;font-size:12px">Aether Art · <a href="https://aetherart.app">aetherart.app</a></p></div>`;
  try{
    const r=await fetch('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(10000),
      headers:{'Authorization':`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},
      body:JSON.stringify({from:env.EMAIL_FROM||'Aether Art <submissions@aetherart.app>',to:[to],
        reply_to:env.EMAIL_REPLY_TO||'contact@aetherart.app',subject,text,html})});
    return r.ok?'sent':`failed_${r.status}`;
  }catch{return 'failed';}
}

// Signed by a person: artists like knowing a real person looks at their work.
export const SIGNATURE='Mohamed, Aether Engine';

export const templates={
  // The quick form accepts any address, so this email must not carry text typed into it: otherwise
  // strangers could be sent someone else's message in our name.
  receivedUnverified:s=>({subject:'We received a wallpaper sent with your email address',text:
`Hi,

A wallpaper was sent to Aether Art with this email address and is now in our review queue. Every wallpaper is looked at by a person, and we’ll email you as soon as it’s done.

You can follow it, or withdraw it while it’s in review, by logging in with this address: https://aetherart.app/artist.html

If you didn’t send it, reply to this email and we’ll delete it.

Reference: ${s.id}

${SIGNATURE}`}),
  received:s=>({subject:`Thanks, we’ve got “${s.title}”`,text:
`Hi ${s.author_name},

“${s.title}” arrived safely and is now in our review queue. Every wallpaper is looked at by a person, usually within a few days, and we’ll email you as soon as it’s done.

You can follow it, or withdraw it while it’s in review, on your artist page: https://aetherart.app/artist.html

Reference: ${s.id}

${SIGNATURE}`}),
  live:s=>({subject:`“${s.title}” is live in Aether`,text:
`Hi ${s.author_name},

Great news: “${s.title}” is approved and published, credited to ${s.author_name}. People will find it in the Community section of Aether Engine within a few hours, as their apps check for new wallpapers.

Your artist page shows how many people download, keep and rate it: https://aetherart.app/artist.html

Thank you for sharing your work with Aether.

${SIGNATURE}`}),
  refused:(s,reason)=>({subject:`About your submission “${s.title}”`,text:
`Hi ${s.author_name},

Thank you for sending “${s.title}”. We can’t publish it this time. Here’s why:

${reason}

We’ve deleted the file from our storage. If you can address this, you’re very welcome to send a new version: https://aetherart.app/submit.html

${SIGNATURE}`}),
  withdrawn:s=>({subject:`“${s.title}” has been withdrawn`,text:
`Hi ${s.author_name},

As you asked, we’ve withdrawn “${s.title}” from review and deleted the file. You can send it again any time: https://aetherart.app/submit.html

${SIGNATURE}`}),
  removed:(s,reason)=>({subject:`“${s.title}” has been removed from Aether`,text:
`Hi ${s.author_name},

“${s.title}” is no longer offered for new downloads in Aether.${reason?`

${reason}`:''}

People who already downloaded it may keep using it on their own Macs. If you have questions, just reply to this email.

${SIGNATURE}`}),
  adminNotice:s=>({subject:`New submission: “${s.title}” by ${s.author_name}`,text:
`${s.kind} · ${s.category} · ${s.pixel_width} × ${s.pixel_height} · AI tools: ${s.ai_tools==='yes'?'yes':'no'}

Review it: https://aetherart.app/admin/#review`})
};
