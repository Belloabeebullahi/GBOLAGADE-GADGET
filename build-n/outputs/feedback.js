document.addEventListener('DOMContentLoaded',()=>{
  const form=document.querySelector('#feedbackForm');
  if(!form)return;
  const status=document.querySelector('#feedbackStatus');
  const button=form.querySelector('button[type="submit"]');
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    status.classList.remove('error');
    status.textContent='Sending your message…';
    button.disabled=true;
    button.textContent='Sending…';
    try{
      const fields=Object.fromEntries(new FormData(form));
      const response=await fetch('/api/feedback',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(fields)});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(result.error||'We could not send your message. Please try again.');
      status.textContent=result.message||'Thanks. Your message has been sent.';
      form.reset();
    }catch(error){
      status.textContent=error.message||'We could not send your message. Please try again.';
      status.classList.add('error');
    }finally{
      button.disabled=false;
      button.textContent='Send message';
    }
  });
});
