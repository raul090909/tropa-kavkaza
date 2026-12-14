const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {performance}=require('node:perf_hooks');
require('dotenv').config({quiet:true});
const url=new URL(process.env.TEST_DATABASE_URL||'invalid:');
if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||!url.pathname.endsWith('_test')||url.pathname===new URL(process.env.DATABASE_URL||'invalid:').pathname) throw Error('Требуется отдельная локальная база с суффиксом _test, не рабочая БД.');
process.env.DATABASE_URL=url.href;process.env.NODE_ENV='test';
const {app,db}=require('../server/app');
const results={date:new Date().toISOString(),node:process.version,load:[],security:[]};
let origin,server;
class Visitor{
  async call(path,body,csrf=this.csrf){
    const response=await fetch(origin+'/api'+path,{headers:{...(this.cookie?{cookie:this.cookie}:{}),...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{method:'POST',body:JSON.stringify({...body,_csrf:csrf})}),signal:AbortSignal.timeout(20000)});
    const cookie=response.headers.getSetCookie().find(v=>v.startsWith('tropa.sid='));if(cookie)this.cookie=cookie.split(';')[0];
    const text=await response.text();const data=response.headers.get('content-type')?.includes('application/json')?JSON.parse(text):null;if(data?.csrf)this.csrf=data.csrf;
    return {status:response.status,text,data};
  }
  async login(role,password){await this.call('/login');const r=await this.call('/login',{email:role+'@demo.test',password});assert.equal(r.status,200);}
}
async function check(name,fn){try{await fn();results.security.push({name,pass:true});}catch(e){results.security.push({name,pass:false,error:e.message});}}
async function load(workers,count){
  const visitors=await Promise.all(Array.from({length:workers},async()=>{const v=new Visitor();await v.call('/session');return v;}));
  let next=0,errors=0;const timings=[];const start=performance.now();
  await Promise.all(visitors.map(async v=>{while(true){const i=next++;if(i>=count)break;const t=performance.now();try{const r=await v.call(i%3===0?'/tour/1':'/');if(r.status!==200||!r.data?.page)errors++;}catch{errors++;}timings.push(performance.now()-t);}}));
  const seconds=(performance.now()-start)/1000;timings.sort((a,b)=>a-b);const p=n=>Math.round(timings[Math.ceil(timings.length*n)-1]*100)/100;
  results.load.push({workers,count,errors,seconds:+seconds.toFixed(3),rps:+(count/seconds).toFixed(2),p50:p(.5),p95:p(.95),max:p(1),pass:errors===0&&p(.95)<=1000});
}
(async()=>{try{
  if(require('node:fs').existsSync(require('node:path').join(__dirname,'../server/migrate-images.js')))await require('../server/migrate-images').migrateImages(db);
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));origin='http://127.0.0.1:'+server.address().port;
  const meta=await db.query('SELECT version() AS version,current_database() AS database');results.database=meta.rows[0];
  for(const [w,n] of [[1,100],[5,200],[10,300]])await load(w,n);
  const guest=new Visitor(),buyer=new Visitor(),admin=new Visitor();
  const demo=process.env.QA_DEMO_PASSWORD||process.env.DEMO_PASSWORD||'123',ap=process.env.QA_ADMIN_PASSWORD||process.env.ADMIN_PASSWORD||'123';
  await guest.call('/session');await buyer.login('buyer',demo);await admin.login('admin',ap);
  await check('Гость: кабинет администратора 401',async()=>assert.equal((await guest.call('/admin')).status,401));
  await check('Покупатель: кабинет администратора 403',async()=>assert.equal((await buyer.call('/admin')).status,403));
  await check('Покупатель: создание копии 403',async()=>assert.equal((await buyer.call('/admin/backup',{})).status,403));
  await check('Покупатель: восстановление 403',async()=>assert.equal((await buyer.call('/admin/backup/restore',{})).status,403));
  await check('Администратор без CSRF: создание 403',async()=>assert.equal((await admin.call('/admin/backup',{},'')).status,403));
  await check('Администратор без CSRF: восстановление 403',async()=>assert.equal((await admin.call('/admin/backup/restore',{},'')).status,403));
  await check('Неверный пароль: вход 401',async()=>assert.equal((await guest.call('/login',{email:'admin@demo.test',password:'incorrect-test-only'})).status,401));
  await check('SQL-инъекция в фильтре не изменяет данные',async()=>{const r=await guest.call('/?q='+encodeURIComponent("' OR 1=1 --"));assert.equal(r.status,200);assert.equal(r.data.tours.length,0);});
  await check('API не выдаёт хеши паролей',async()=>assert.doesNotMatch((await admin.call('/admin')).text,/password_hash|\$2b\$/));
  let backup;
  await check('Администратор создаёт зашифрованную копию',async()=>{const r=await admin.call('/admin/backup',{});assert.equal(r.status,200);assert.equal(JSON.parse(r.text).format,'tropa-backup-v1');assert.doesNotMatch(r.text,/admin@demo.test/);backup=r.text;});
  await check('Неподтверждённое восстановление 400',async()=>assert.equal((await admin.call('/admin/backup/restore',{file:backup,password:ap})).status,400));
  await check('Повреждённая копия 400',async()=>assert.equal((await admin.call('/admin/backup/restore',{file:'{}',password:ap,confirm:'RESTORE'})).status,400));
  await check('Неверный пароль восстановления 403',async()=>{assert.ok(backup);assert.equal((await admin.call('/admin/backup/restore',{file:backup,password:'incorrect-test-only',confirm:'RESTORE'})).status,403);});
  await check('Восстановление тестовой БД и завершение старых сессий',async()=>{
    assert.ok(backup);const before=(await db.query('SELECT summary FROM tours WHERE id=1')).rows[0].summary;
    await db.query('UPDATE tours SET summary=$1 WHERE id=1',['ТЕСТ ВОССТАНОВЛЕНИЯ']);
    try{const r=await admin.call('/admin/backup/restore',{file:backup,password:ap,confirm:'RESTORE'});assert.equal(r.status,200);assert.equal((await db.query('SELECT summary FROM tours WHERE id=1')).rows[0].summary,before);assert.equal((await buyer.call('/cabinet')).status,401);await admin.login('admin',ap);assert.ok((await db.query("SELECT 1 FROM audit_log WHERE action='Восстановление резервной копии'")).rowCount);}
    finally{await db.query('UPDATE tours SET summary=$1 WHERE id=1',[before]);}
  });
}catch(e){results.fatal=e.message;}finally{if(server)await new Promise(r=>server.close(r));await db.end();await fs.writeFile('qa-results.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results,null,2));if(results.fatal||results.load.some(x=>!x.pass)||results.security.some(x=>!x.pass))process.exitCode=1;}})();
