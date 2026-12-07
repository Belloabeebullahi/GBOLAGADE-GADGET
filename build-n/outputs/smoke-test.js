// Small local integration check; the database is cleaned up after this run.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
(async()=>{const base='http://localhost:3000',email=`smoke-${Date.now()}@example.test`,password='Local-Only-Test-Password-123';let cookie='';async function call(path,method='GET',body){const r=await fetch(base+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body?JSON.stringify(body):undefined});const set=r.headers.get('set-cookie');if(set)cookie=set.split(';')[0];const data=await r.json();return{status:r.status,data}}try{
let r=await call('/api/health');assert.equal(r.status,200);assert.equal(r.data.ok,true);
r=await call('/api/products');assert.equal(r.status,200);assert.ok(r.data.products.length>=16);const product=r.data.products[0];
r=await call('/api/auth/register','POST',{email,name:'Smoke Test Customer',password});assert.equal(r.status,201);
r=await call('/api/me');assert.equal(r.status,200);assert.equal(r.data.user.email,email);
r=await call('/api/me/favorites','POST',{productId:product.id,active:true});assert.equal(r.status,200);
r=await call('/api/me/favorites');assert.ok(r.data.ids.includes(product.id));
r=await call('/api/cart','POST',{productId:product.id,quantity:2});assert.equal(r.status,200);
r=await call('/api/cart');assert.equal(r.data.items[0].quantity,2);
r=await call('/api/me','PATCH',{name:'Smoke Customer Updated',phone:'08000000000',address:'Test address'});assert.equal(r.status,200);assert.equal(r.data.user.name,'Smoke Customer Updated');
r=await call('/api/orders');assert.equal(r.status,200);assert.equal(r.data.orders.length,0);
r=await call('/api/checkout','POST',{address:'Test address'});assert.equal(r.status,503);assert.match(r.data.error,/STRIPE_SECRET_KEY/);
r=await call('/api/orders');assert.equal(r.data.orders.length,0);
r=await call('/api/admin/overview');assert.equal(r.status,403);
const forgot=await call('/api/auth/forgot','POST',{email});assert.equal(forgot.status,200);assert.match(forgot.data.message,/reset link/);
const db=new DatabaseSync('data/gbolagade.sqlite'),uid=db.prepare('SELECT id FROM users WHERE email=?').get(email).id,resetToken=crypto.randomBytes(24).toString('hex');db.prepare('INSERT INTO resets VALUES(?,?,?)').run(crypto.createHash('sha256').update(resetToken).digest('hex'),uid,Date.now()+60000);db.close();
r=await call('/api/auth/reset','POST',{token:resetToken,password:'New-Local-Password-123'});assert.equal(r.status,200);cookie='';
r=await call('/api/auth/login','POST',{email,password:'incorrect'});assert.equal(r.status,401);
r=await call('/api/auth/login','POST',{email,password:'New-Local-Password-123'});assert.equal(r.status,200);
r=await call('/api/auth/logout','POST',{});assert.equal(r.status,200);
console.log('PASS: health, catalogue, sign-up/login/logout, password reset, profile, favourites, persistent cart, order history, checkout setup gate, and admin access control.');
}finally{try{const db=new DatabaseSync('data/gbolagade.sqlite');db.prepare('DELETE FROM users WHERE email=?').run(email);db.close()}catch{}}})().catch(e=>{console.error(e);process.exitCode=1});
