// Transactional email through Resend (free plan: 100/day, 3,000/month; sending pauses at the cap, never bills).
// The API key is a Pages secret (RESEND_API_KEY). Without it, emails are skipped and the status says so.
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export async function sendEmail(env,{to,subject,text}){
  if(!env.RESEND_API_KEY)return 'not_configured';
  const html=`<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;line-height:1.6;color:#1d1d29;max-width:560px">`
    +text.split('\n\n').map(p=>`<p>${escape(p).replace(/\n/g,'<br>')}</p>`).join('')
    +`<p style="color:#777;font-size:12px">Aether Art · <a href="https://aetherart.app">aetherart.app</a></p></div>`;
  try{
    const r=await fetch('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(10000),
      headers:{'Authorization':`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},
      body:JSON.stringify({from:env.EMAIL_FROM||'Aether Art <submissions@aetherart.app>',to:[to],
        reply_to:env.EMAIL_REPLY_TO||'contact@aetherart.app',subject,text,html})});
    return r.ok?'sent':`failed_${r.status}`;
  }catch{return 'failed';}
}

export const templates={
  received:s=>({subject:`We received “${s.title}”`,text:
`Hi ${s.author_name},

Thank you for sending “${s.title}” to Aether Art. Your submission is now waiting for review.

We review every wallpaper by hand. You will get another email from us when the review is done.

Submission reference: ${s.id}

Follow its status any time on your artist page: https://aetherart.app/artist.html

The Aether team`}),
  live:s=>({subject:`“${s.title}” is now live in Aether`,text:
`Hi ${s.author_name},

Good news: the review is done and your wallpaper “${s.title}” is now live in Aether Engine, credited to ${s.author_name}.

People will see it in the Discover section the next time their app refreshes its catalog. Your artist page shows how many people download, keep and rate it: https://aetherart.app/artist.html

Thank you for sharing your work.

The Aether team`}),
  refused:(s,reason)=>({subject:`Review of “${s.title}”`,text:
`Hi ${s.author_name},

Thank you for sending “${s.title}” to Aether Art. After review, we are not able to publish it.

Reason from the reviewer:
${reason}

Your uploaded file has been deleted from our storage. You are welcome to send a new version.

The Aether team`}),
  adminNotice:s=>({subject:`New wallpaper submission: ${s.title}`,text:
`${s.author_name} sent “${s.title}” (${s.kind}, ${s.category}, ${s.pixel_width} × ${s.pixel_height}).

Review it in the Observatory: https://aetherart.app/admin/#submissions`})
};
