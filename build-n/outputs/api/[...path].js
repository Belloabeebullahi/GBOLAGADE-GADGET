import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';

// Supabase's Project URL is the base URL. If someone copied the Data API URL
// (which ends in /rest/v1), remove that suffix before initializing the SDK.
const configuredUrl = process.env.SUPABASE_URL;
const url = (() => {
  if (!configuredUrl) return '';
  try {
    const parsed = new URL(configuredUrl.trim());
    if (!['https:', 'http:'].includes(parsed.protocol)) return configuredUrl.trim();
    if (/^\/rest\/v1\/?$/i.test(parsed.pathname)) parsed.pathname = '';
    return parsed.toString().replace(/\/$/, '');
  } catch { return configuredUrl.trim(); }
})();
const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
const secretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const stripeKey = process.env.STRIPE_SECRET_KEY;
const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
const json = (res, status, value) => { res.status(status).setHeader('Content-Type','application/json; charset=utf-8'); res.end(JSON.stringify(value)); };
const fail = (status, message) => Object.assign(new Error(message), { status });
function clients() {
  if (!url || !publicKey || !secretKey) throw fail(503,'Supabase is not configured yet. Add the required Vercel environment variables.');
  return {
    anon: createClient(url, publicKey, { auth:{ persistSession:false,autoRefreshToken:false } }),
    db: createClient(url, secretKey, { auth:{ persistSession:false,autoRefreshToken:false } })
  };
}
async function body(req) { if(req.body!==undefined){if(typeof req.body==='object')return req.body;try{return JSON.parse(req.body||'{}')}catch{throw fail(400,'Invalid request data.')}}let data=''; for await (const part of req) { data+=part; if(data.length>5_000_000) throw fail(413,'Request is too large.'); } try{return data?JSON.parse(data):{};}catch{throw fail(400,'Invalid request data.');} }
async function rawBody(req) { let data=Buffer.alloc(0); for await (const part of req) { data=Buffer.concat([data,Buffer.isBuffer(part)?part:Buffer.from(part)]); if(data.length>5_000_000) throw fail(413,'Request is too large.'); } return data; }
function origin(req) {
  const vercelHost=process.env.VERCEL_PROJECT_PRODUCTION_URL||process.env.VERCEL_URL;
  const host=vercelHost||req.headers['x-forwarded-host']||req.headers.host;
  if(!host||/[\s/@]/.test(String(host)))throw fail(400,'Could not determine the website address.');
  const forwarded=String(req.headers['x-forwarded-proto']||'').split(',')[0].trim();
  const protocol=vercelHost?'https':(forwarded||((host.startsWith('localhost')||host.startsWith('127.0.0.1'))?'http':'https'));
  if(!['https','http'].includes(protocol))throw fail(400,'Could not determine the website address.');
  return `${protocol}://${host}`;
}
async function current(req, admin=false) {
  const token=String(req.headers.authorization||'').replace(/^Bearer\s+/i,''); if(!token) throw fail(401,'Please sign in.');
  const {anon,db}=clients(); const {data,error}=await anon.auth.getUser(token); if(error||!data.user)throw fail(401,'Your session expired. Please sign in again.');
  const {data:profile,error:e}=await db.from('profiles').select('*').eq('id',data.user.id).maybeSingle();
  if(e||!profile||!profile.active)throw fail(403,'This account is unavailable.');
  if(admin&&profile.role!=='admin')throw fail(403,'This account does not have administrator access.');
  return {user:data.user,profile,db};
}
function profileUser(user,profile){return {id:user.id,email:user.email,name:profile.name,phone:profile.phone,address:profile.address,role:profile.role};}
function product(row){return {...row,oldPrice:row.old_price,versionType:row.version_type,colors:Array.isArray(row.colors)?row.colors:[]};}
async function stripe(path,method='GET',form){if(!stripeKey||!stripeKey.startsWith('sk_test_'))throw fail(503,'Stripe test payments are not configured. Add a Stripe test secret key in Vercel.');const r=await fetch('https://api.stripe.com/v1/'+path,{method,headers:{Authorization:'Bearer '+stripeKey,...(form?{'Content-Type':'application/x-www-form-urlencoded'}:{})},body:form});const v=await r.json();if(!r.ok)throw fail(502,v.error?.message||'Payment provider error.');return v;}
function validStripeSignature(raw,header){
  if(!stripeWebhookSecret||!header)return false;
  const parts=String(header).split(',').map(x=>x.split('='));
  const timestamp=parts.find(([k])=>k==='t')?.[1],signatures=parts.filter(([k])=>k==='v1').map(([,v])=>v);
  if(!timestamp||!signatures.length||Math.abs(Date.now()/1000-Number(timestamp))>300)return false;
  const expected=crypto.createHmac('sha256',stripeWebhookSecret).update(`${timestamp}.${raw}`).digest();
  return signatures.some(sig=>{try{const actual=Buffer.from(sig,'hex');return actual.length===expected.length&&crypto.timingSafeEqual(actual,expected)}catch{return false}});
}
async function stripeWebhook(req,res){
  if(!stripeWebhookSecret)throw fail(503,'Stripe webhook is not configured yet.');
  const raw=await rawBody(req);
  if(!validStripeSignature(raw,req.headers['stripe-signature']))throw fail(400,'Stripe signature could not be verified.');
  let event;try{event=JSON.parse(raw.toString('utf8'))}catch{throw fail(400,'Invalid Stripe event.');}
  if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)){
    const session=event.data?.object;
    if(session?.payment_status==='paid'){
      const {db}=clients();
      const {data:payment,error}=await db.from('payments').select('id').eq('provider_session',session.id).maybeSingle();
      if(error)throw error;
      if(payment){const {error:markError}=await db.rpc('mark_store_payment_paid',{p_payment_id:payment.id});if(markError)throw markError;}
    }
  }
  return json(res,200,{received:true});
}
async function route(req,res){
  const p=new URL(req.url,'https://local').pathname.replace(/\/$/,'')||'/',m=req.method;
  if(m==='POST'&&p==='/api/stripe/webhook')return stripeWebhook(req,res);
  if(m==='GET'&&p==='/api/health'){
    if(!url||!publicKey||!secretKey)return json(res,200,{ok:false,database:'setup-required',payments:stripeKey?.startsWith('sk_test_')?'test-ready':'setup-required',stripeWebhook:stripeWebhookSecret?'configured':'setup-required'});
    const {db}=clients();
    const {error}=await db.from('products').select('id',{head:true,count:'exact'});
    if(error){const badUrl=error.code==='PGRST125';return json(res,503,{ok:false,database:badUrl?'invalid-project-url':'connection-error',message:badUrl?'SUPABASE_URL appears to contain the Data API path. Use the Project URL from Supabase instead.':error.message,payments:stripeKey?.startsWith('sk_test_')?'test-ready':'setup-required',stripeWebhook:stripeWebhookSecret?'configured':'setup-required'});}
    return json(res,200,{ok:true,database:'connected',payments:stripeKey?.startsWith('sk_test_')?'test-ready':'setup-required',stripeWebhook:stripeWebhookSecret?'configured':'setup-required'});
  }
  const {anon,db}=clients();
  if(m==='POST'&&p==='/api/feedback'){
    const b=await body(req),email=String(b.email||'').trim().toLowerCase(),message=String(b.message||'').trim();
    if(b.website)return json(res,200,{ok:true,message:'Thanks. Your message has been sent.'});
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)throw fail(400,'Enter a valid email address.');if(message.length<5||message.length>3000)throw fail(400,'Write a message between 5 and 3,000 characters.');
    if(!process.env.RESEND_API_KEY||!process.env.FEEDBACK_TO)throw fail(503,'Feedback email is not set up yet. Please contact the store directly.');
    const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.FEEDBACK_FROM||'Gbolagade Gadgets <onboarding@resend.dev>',to:[process.env.FEEDBACK_TO],reply_to:email,subject:`Website feedback from ${email}`,text:`From: ${email}\n\n${message}`})});if(!r.ok)throw fail(503,'We could not send your message right now. Please try again later.');return json(res,200,{ok:true,message:'Thanks. Your message has been sent.'});
  }
  if(m==='GET'&&p==='/api/products'){const {data,error}=await db.from('products').select('*').eq('active',true).order('id',{ascending:false});if(error)throw error;return json(res,200,{products:(data||[]).map(product)});}
  if(m==='POST'&&p==='/api/auth/register'){
    const b=await body(req);if(!b.name?.trim()||!/^\S+@\S+\.\S+$/.test(b.email||'')||String(b.password||'').length<10)throw fail(400,'Enter your name, a valid email, and a password with at least 10 characters.');
    const {data,error}=await anon.auth.signUp({email:b.email.trim().toLowerCase(),password:b.password,options:{data:{name:b.name.trim()},emailRedirectTo:`${origin(req)}/`}});if(error)throw fail(400,error.message);
    if(data.session)return json(res,201,{session:data.session,user:data.user});return json(res,201,{message:'Account created. Check your email to confirm it, then sign in.'});
  }
  if(m==='POST'&&p==='/api/auth/login'){
    const b=await body(req),{data,error}=await anon.auth.signInWithPassword({email:String(b.email||'').trim().toLowerCase(),password:String(b.password||'')});if(error||!data.session)throw fail(401,'Email or password is incorrect, or your email is not confirmed.');
    const {data:prof,error:e}=await db.from('profiles').select('*').eq('id',data.user.id).maybeSingle();if(e||!prof?.active){await anon.auth.signOut(data.session.access_token);throw fail(403,'This account is unavailable.');}return json(res,200,{session:data.session,user:profileUser(data.user,prof)});
  }
  if(m==='POST'&&p==='/api/auth/forgot'){const b=await body(req);const {error}=await anon.auth.resetPasswordForEmail(String(b.email||'').trim().toLowerCase(),{redirectTo:`${origin(req)}/?reset=1`});if(error)throw fail(400,error.message);return json(res,200,{message:'If that email has an account, a password reset link has been sent.'});}
  if(m==='POST'&&p==='/api/auth/reset'){const b=await body(req),token=String(b.access_token||'');if(!token||String(b.password||'').length<10)throw fail(400,'Open the password reset link from your email and enter a password with at least 10 characters.');const r=await fetch(`${url}/auth/v1/user`,{method:'PUT',headers:{apikey:publicKey,Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({password:b.password})}),result=await r.json();if(!r.ok)throw fail(400,result.msg||result.message||'The password reset link is invalid or expired.');return json(res,200,{message:'Password updated. Please sign in.'});}
  if(m==='POST'&&p==='/api/auth/refresh'){const b=await body(req);const {data,error}=await anon.auth.refreshSession({refresh_token:String(b.refresh_token||'')});if(error||!data.session)throw fail(401,'Your session expired. Please sign in again.');return json(res,200,{session:data.session});}
  if(m==='POST'&&p==='/api/auth/logout'){const token=String(req.headers.authorization||'').replace(/^Bearer\s+/i,'');if(token)await fetch(`${url}/auth/v1/logout`,{method:'POST',headers:{apikey:publicKey,Authorization:`Bearer ${token}`}});return json(res,200,{ok:true});}
  if(p.startsWith('/api/admin/')){
    const {db:store}=await current(req,true);
    if(m==='GET'&&p==='/api/admin/overview'){
      const [products,orders,customers,payments,authUsers]=await Promise.all([store.from('products').select('*').order('id',{ascending:false}),store.from('orders').select('*').order('id',{ascending:false}),store.from('profiles').select('id,name,phone,active,created_at').eq('role','customer').order('created_at',{ascending:false}),store.from('payments').select('*,orders(order_number,user_id)').order('id',{ascending:false}),store.auth.admin.listUsers({page:1,perPage:1000})]);
      for(const r of [products,orders,customers,payments])if(r.error)throw r.error;
      const profiles=new Map((customers.data||[]).map(x=>[x.id,x]));
      if(authUsers.error)throw authUsers.error;const emails=new Map((authUsers.data.users||[]).map(x=>[x.id,x.email]));
      return json(res,200,{products:(products.data||[]).map(product),orders:(orders.data||[]).map(o=>({...o,customer:profiles.get(o.user_id)?.name||'',email:emails.get(o.user_id)||''})),customers:(customers.data||[]).map(c=>({...c,email:emails.get(c.id)||''})),payments:(payments.data||[]).map(x=>({...x,customer:profiles.get(x.orders?.user_id)?.name||''}))});
    }
    if(m==='POST'&&p==='/api/admin/products'){
      const b=await body(req);if(!b.name?.trim()||!b.brand?.trim()||!b.category?.trim()||!Number.isInteger(+b.price)||+b.price<1)throw fail(400,'Name, brand, category, and a valid price are required.');let image=String(b.image||'');
      if(b.imageData){const mt=/^data:image\/(png|jpe?g|webp);base64,/.exec(b.imageData);if(!mt)throw fail(400,'Upload a JPG, PNG or WebP image.');const ext=mt[1].replace('jpeg','jpg'),raw=Buffer.from(b.imageData.split(',')[1],'base64');if(raw.length>3_000_000)throw fail(400,'Image must be 3 MB or smaller.');const filename=`product-${crypto.randomUUID()}.${ext}`,mime=mt[1].startsWith('jp')?'image/jpeg':`image/${mt[1]}`;const {error}=await store.storage.from('products').upload(filename,raw,{contentType:mime,upsert:false});if(error)throw error;image=store.storage.from('products').getPublicUrl(filename).data.publicUrl;}
      const {data,error}=await store.from('products').insert({name:b.name.trim(),description:b.description||'',brand:b.brand,category:b.category,price:+b.price,old_price:+b.oldPrice||0,colors:b.colors||[],version_type:b.versionType||'',emoji:b.emoji||'📱',tag:b.tag||'',image,stock:Math.max(0,+b.stock||0)}).select().single();if(error)throw error;return json(res,201,{product:product(data)});
    }
    let match=p.match(/^\/api\/admin\/(products|orders)\/(\d+)$/);
    if(m==='PATCH'&&p.startsWith('/api/admin/customers/')){const b=await body(req),id=p.split('/').pop();const {error}=await store.from('profiles').update({active:!!b.active}).eq('id',id).eq('role','customer');if(error)throw error;return json(res,200,{ok:true});}
    if(m==='PATCH'&&match){const b=await body(req),id=Number(match[2]);if(match[1]==='products'){const patch={};for(const [a,k] of Object.entries({name:'name',description:'description',brand:'brand',category:'category',price:'price',oldPrice:'old_price',colors:'colors',versionType:'version_type',stock:'stock'}))if(b[a]!==undefined)patch[k]=b[a];if(b.active!==undefined)patch.active=!!b.active;const {error}=await store.from('products').update(patch).eq('id',id);if(error)throw error;return json(res,200,{ok:true});}
      if(match[1]==='orders'){if(!['Awaiting payment','Processing','Packed','Shipped','Delivered','Cancelled','Payment setup needed'].includes(b.status))throw fail(400,'Choose a valid order status.');const {error}=await store.from('orders').update({status:b.status}).eq('id',id);if(error)throw error;return json(res,200,{ok:true});}
      const {error}=await store.from('profiles').update({active:!!b.active}).eq('id',String(b.id||''));if(error)throw error;return json(res,200,{ok:true});
    }
    const pm=p.match(/^\/api\/admin\/payments\/(\d+)\/check$/);if(m==='POST'&&pm){const {data:pay,error}=await store.from('payments').select('*').eq('id',+pm[1]).single();if(error||!pay)throw fail(404,'Payment record not found.');if(!pay.provider_session)throw fail(409,'There is no payment session to check yet.');const cs=await stripe('checkout/sessions/'+encodeURIComponent(pay.provider_session));if(cs.payment_status==='paid'){const {error:e}=await store.rpc('mark_store_payment_paid',{p_payment_id:pay.id});if(e)throw e;}return json(res,200,{paid:cs.payment_status==='paid'});}
    throw fail(404,'Admin API route not found.');
  }
  if(p==='/api/me'){
    const {user,profile,db:store}=await current(req);if(m==='GET')return json(res,200,{user:profileUser(user,profile)});if(m==='PATCH'){const b=await body(req);if(!b.name?.trim())throw fail(400,'Your name is required.');const {data,error}=await store.from('profiles').update({name:b.name.trim(),phone:String(b.phone||'').slice(0,40),address:String(b.address||'').slice(0,500)}).eq('id',user.id).select().single();if(error)throw error;return json(res,200,{user:profileUser(user,data)});}
  }
  if(p==='/api/me/favorites'){
    const {user,db:store}=await current(req);if(m==='GET'){const {data,error}=await store.from('favorites').select('product_id').eq('user_id',user.id);if(error)throw error;return json(res,200,{ids:(data||[]).map(x=>x.product_id)});}if(m==='POST'){const b=await body(req);const q=b.active?store.from('favorites').upsert({user_id:user.id,product_id:+b.productId}):store.from('favorites').delete().eq('user_id',user.id).eq('product_id',+b.productId);const {error}=await q;if(error)throw error;return json(res,200,{ok:true});}
  }
  if(p==='/api/cart'){
    const {user,db:store}=await current(req);if(m==='GET'){const {data,error}=await store.from('cart_items').select('quantity,products(*)').eq('user_id',user.id);if(error)throw error;return json(res,200,{items:(data||[]).filter(x=>x.products?.active).map(x=>({...product(x.products),quantity:x.quantity}))});}
    if(m==='POST'){const b=await body(req),pid=+b.productId,q=Number(b.quantity),{data:prod,error:e}=await store.from('products').select('id,stock,active').eq('id',pid).maybeSingle();if(e||!prod?.active)throw fail(404,'That product is no longer available.');if(q===0){await store.from('cart_items').delete().eq('user_id',user.id).eq('product_id',pid);return json(res,200,{ok:true});}if(!Number.isInteger(q)||q<1||q>prod.stock)throw fail(400,'Requested quantity is not available.');const {error}=await store.from('cart_items').upsert({user_id:user.id,product_id:pid,quantity:q});if(error)throw error;return json(res,200,{ok:true});}
  }
  if(m==='GET'&&p==='/api/orders'){
    const {user,db:store}=await current(req);const {data,error}=await store.from('orders').select('*,order_items(name,quantity,unit_price)').eq('user_id',user.id).order('id',{ascending:false});if(error)throw error;return json(res,200,{orders:(data||[]).map(o=>({...o,items:o.order_items}))});
  }
  if(m==='POST'&&p==='/api/checkout'){
    const {user,profile,db:store}=await current(req),b=await body(req),address=String(b.address||'').trim();if(!address)throw fail(400,'Enter a delivery address before checkout.');if(!stripeKey?.startsWith('sk_test_'))throw fail(503,'Stripe test payments are not configured yet.');
    const {data:cart,error}=await store.from('cart_items').select('quantity,products(*)').eq('user_id',user.id);if(error)throw error;const items=(cart||[]).filter(x=>x.products?.active);if(!items.length)throw fail(400,'Your bag is empty.');if(items.some(x=>x.quantity>x.products.stock))throw fail(400,'One or more items are no longer in stock.');const total=items.reduce((n,x)=>n+x.products.price*x.quantity,0),number=`GG-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const {data:order,error:oe}=await store.from('orders').insert({order_number:number,user_id:user.id,status:'Awaiting payment',total,address}).select().single();if(oe)throw oe;const {error:ie}=await store.from('order_items').insert(items.map(x=>({order_id:order.id,product_id:x.products.id,name:x.products.name,quantity:x.quantity,unit_price:x.products.price})));if(ie)throw ie;const {data:payment,error:pe}=await store.from('payments').insert({order_id:order.id,amount:total}).select().single();if(pe)throw pe;
    try{const form=new URLSearchParams();form.set('mode','payment');form.set('success_url',`${origin(req)}/?payment=success&session_id={CHECKOUT_SESSION_ID}`);form.set('cancel_url',`${origin(req)}/?payment=cancel`);form.set('metadata[order_id]',String(order.id));form.set('customer_email',user.email||'');items.forEach((x,n)=>{const pre=`line_items[${n}]`;form.set(`${pre}[price_data][currency]`,'ngn');form.set(`${pre}[price_data][unit_amount]`,String(x.products.price*100));form.set(`${pre}[price_data][product_data][name]`,x.products.name);form.set(`${pre}[quantity]`,String(x.quantity));});const cs=await stripe('checkout/sessions','POST',form);await store.from('payments').update({provider_session:cs.id}).eq('id',payment.id);return json(res,200,{checkoutUrl:cs.url,orderNumber:number});}catch(e){await store.from('orders').update({status:'Payment setup needed'}).eq('id',order.id);throw e;}
  }
  if(m==='POST'&&p==='/api/payments/verify'){
    const {user,db:store}=await current(req),b=await body(req);const {data:pay,error}=await store.from('payments').select('*,orders!inner(user_id,order_number)').eq('provider_session',String(b.sessionId||'')).eq('orders.user_id',user.id).maybeSingle();if(error||!pay)throw fail(404,'Payment session not found.');const cs=await stripe('checkout/sessions/'+encodeURIComponent(pay.provider_session));if(cs.payment_status==='paid'){const {error:e}=await store.rpc('mark_store_payment_paid',{p_payment_id:pay.id});if(e)throw e;}return json(res,200,{paid:cs.payment_status==='paid',orderNumber:pay.orders.order_number});
  }
  throw fail(404,'API route not found.');
}
export const config={api:{bodyParser:false}};
export default async function handler(req,res){try{await route(req,res);}catch(e){console.error(e);json(res,e.status||500,{error:e.status?e.message:'Something went wrong. Please try again.'});}}
