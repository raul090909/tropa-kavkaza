const path=require('node:path');
const crypto=require('node:crypto');
require('dotenv').config({path:path.join(__dirname,'../.env'),quiet:true});
const express=require('express');
const session=require('express-session');
const bcrypt=require('bcrypt');
const {Pool,types}=require('pg');
const PgSessionStore=require('./session');
const {decodeImage}=require('./tour-image');
const {snapshot,open,restore}=require('./backup');
const {saveImage,existingImage,readImage}=require('./db-image');
const {DomainError,ValidationError,stringField,integer,idOf,transaction,BookingService}=require('./domain');
types.setTypeParser(1082,v=>v);
if (!process.env.DATABASE_URL || !process.env.SESSION_SECRET || process.env.SESSION_SECRET.length<32 || process.env.SESSION_SECRET.startsWith('REPLACE_')) throw Error('Заполните DATABASE_URL и SESSION_SECRET в .env.');
if(process.env.BACKUP_SECRET && process.env.BACKUP_SECRET.length<32) throw Error('BACKUP_SECRET должен содержать не менее 32 символов.');
const db=new Pool({connectionString:process.env.DATABASE_URL,enableChannelBinding:true,connectionTimeoutMillis:15000,idleTimeoutMillis:30000,max:5});
const booking=new BookingService(db);
const app=express();
app.disable('x-powered-by');
const production=process.env.NODE_ENV==='production';
let sessionGeneration=crypto.randomBytes(16).toString('hex');
if(production) app.set('trust proxy',1);
app.get('/healthz',async(req,res)=>{try{await db.query('SELECT 1 FROM tours LIMIT 1');res.status(200).send('ok');}catch{res.status(503).send('unavailable');}});
app.get('/static/img/:file',async(req,res,next)=>{
  const file=req.params.file;
  if(!file.startsWith('upload-')) return next();
  const data=await readImage(db,file.endsWith('.webp')?file.slice(0,-5):'');
  if(!data) return res.sendStatus(404);
  res.set({'Content-Type':'image/webp','X-Content-Type-Options':'nosniff','Cache-Control':'public, max-age=86400'}).send(data);
});
app.use('/static',express.static(path.join(__dirname,'../public'),{setHeaders:res=>res.setHeader('X-Content-Type-Options','nosniff')}));
const regularJson=express.json({limit:'45kb'});
const backupJson=express.json({limit:'12mb'});
const restorePath=req=>req.method==='POST'&&/^\/admin\/backup\/restore\/?$/i.test(req.path);
let pending=0,restoring=false;
app.use('/api',(req,res,next)=>{
  const exclusive=restorePath(req);
  if(restoring||(exclusive&&pending)) return res.status(503).json({message:'Выполняется другой запрос. Повторите операцию.'});
  if(exclusive) restoring=true;
  pending++;
  let released=false;
  const release=()=>{if(released||!req.responseEnded||req.activeHandlers)return;released=true;pending--;if(exclusive)restoring=false;};
  const ended=()=>{req.responseEnded=true;release();};
  res.once('finish',ended);res.once('close',ended);
  req.releaseGate=release;
  next();
});
const photoJson=express.json({limit:'3mb'});
app.use('/api',(req,res,next)=>(restorePath(req)||(req.method==='POST'&&/^\/operator\/save\/?$/i.test(req.path)))?next():regularJson(req,res,next));
app.use('/api', express.urlencoded({extended:false,limit:'45kb'}));
const router=express.Router();
function tracked(handler){
  return function(req,res,next){
    if(res.destroyed)return;
    req.activeHandlers=(req.activeHandlers||0)+1;
    const done=()=>{req.activeHandlers--;req.releaseGate?.();};
    try{
      const result=handler(req,res,next);
      if(result&&typeof result.then==='function')return result.finally(done);
      done();return result;
    }catch(e){done();throw e;}
  };
}
for(const method of ['get','post']){
  const add=router[method].bind(router);
  router[method]=(route,...handlers)=>add(route,...handlers.map(tracked));
}
app.use('/api',router);
const attempts=new Map();
const attemptWindow=15*60*1000;
const clearAttempts=setInterval(()=>{const now=Date.now();for(const [ip,entry] of attempts) if(entry.until<=now) attempts.delete(ip);},60000);clearAttempts.unref();
router.use((req,res,next)=>{
  if(!production||req.method!=='POST'||!/^\/(login|register)\/?$/i.test(req.path)) return next();
  const now=Date.now(),ip=req.ip;
  let entry=attempts.get(ip);
  if(!entry||entry.until<=now){
    if(attempts.size>=10000) return res.status(429).json({message:'Повторите попытку позже.'});
    entry={count:0,until:now+attemptWindow};attempts.set(ip,entry);
  }
  if(++entry.count>30){res.set('Retry-After',String(Math.ceil((entry.until-now)/1000)));return res.status(429).json({message:'Слишком много попыток. Повторите позже.'});}
  next();
});
router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.use(session({name:'tropa.sid',secret:process.env.SESSION_SECRET,store:new PgSessionStore(db),resave:false,saveUninitialized:false,cookie:{sameSite:'lax',httpOnly:true,secure:production,maxAge:4*3600000}}));
const statuses={new:'На рассмотрении',confirmed:'Подтверждена',rejected:'Отклонена',cancelled:'Отменена'};
const homes={buyer:'/cabinet',operator:'/operator',consultant:'/consultant',accountant:'/report',admin:'/admin'};
const albums={dombay:'Домбай',elbrus:'Приэльбрусье',dagestan:'Дагестан',ossetia:'Северная Осетия'};
const rows=async(q,p=[]) => (await db.query(q,p)).rows;
app.locals.money=n=>Number(n).toLocaleString('ru-RU')+' ₽';
app.locals.date=s=>s?new Date(String(s).slice(0,10)+'T12:00:00Z').toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}):'';
Object.assign(app.locals,{statuses,homes,albums});
function view(res,page,title,data={}) {return res.json({page,title,...data,me:res.locals.me??null,csrf:res.locals.csrf??null});}
router.use(tracked(async(req,res,next)=>{
  if(req.session.uid&&req.session.generation!==sessionGeneration)delete req.session.uid;
  req.session.csrf ||= crypto.randomBytes(24).toString('hex');
  res.locals.csrf=req.session.csrf;
  res.locals.me=req.session.uid?(await rows('SELECT u.id,u.name,u.role_code,r.label FROM users u JOIN roles r ON r.code=u.role_code WHERE u.id=$1 AND u.active',[req.session.uid]))[0]:null;
  if (req.session.uid && !res.locals.me) delete req.session.uid;
  next();
}));
router.use((req,res,next)=>{
  if(restorePath(req)) return only('admin')(req,res,()=>backupJson(req,res,next));
  if(req.method==='POST'&&/^\/operator\/save\/?$/i.test(req.path)) return only('operator')(req,res,()=>photoJson(req,res,next));
  next();
});
router.use((req,res,next)=>{
  if (req.method==='POST' && (typeof req.body?._csrf!=='string' || req.body._csrf!==req.session.csrf)) throw new DomainError('Обновите страницу и повторите действие.',403);
  next();
});
function only(role) {return (req,res,next)=>{
  if (!res.locals.me) throw new DomainError('Войдите в аккаунт.',401);
  if (res.locals.me.role_code!==role) throw new DomainError('Для этой страницы требуется другая роль.',403);
  next();
};}
function back(req,res,target,message) {res.json({to:target,message,csrf:req.session.csrf});}
function emailField(v) {
  const email=stringField(v,'Электронная почта',5,160).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('Введите адрес электронной почты.');
  return email;
}
function pwd(v) {
  if(typeof v!=='string'||v.length<8||Buffer.byteLength(v)>72) throw new ValidationError('Пароль должен содержать от 8 символов и не более 72 байт.');
  return v;
}
async function startSession(req,id) {
  await new Promise((resolve,reject)=>req.session.regenerate(e=>e?reject(e):resolve()));
  req.session.uid=id;req.session.generation=sessionGeneration;req.session.csrf=crypto.randomBytes(24).toString('hex');
}
function filterStatus(v) {return Object.hasOwn(statuses,v)?v:'';}
router.get('/session',(req,res)=>res.json({me:res.locals.me,csrf:req.session.csrf,homes,statuses,albums}));
const catalogSQL=`SELECT t.*,s.days,p.price,p.first_date FROM tours t
 JOIN LATERAL (SELECT count(*)::int days FROM stops WHERE tour_id=t.id) s ON true
 JOIN LATERAL (SELECT min(price) price,min(starts_on) first_date FROM departure_places
 WHERE tour_id=t.id AND starts_on>=CURRENT_DATE AND available>0 AND ($3::int IS NULL OR price<=$3)) p ON true
 WHERE t.active AND p.price IS NOT NULL AND ($1='' OR concat_ws(' ',t.title,t.region,t.summary) ILIKE '%'||$1||'%')
 AND ($2='' OR region=$2) ORDER BY t.id`;
router.get('/',async(req,res)=>{
  const q=String(req.query.q??'').trim().slice(0,100),region=String(req.query.region??'').slice(0,100);
  const max=req.query.max?integer(req.query.max,'цена',1,1000000):null;
  const tours=await rows(catalogSQL,[q,region,max]);
  const regions=await rows('SELECT DISTINCT region FROM tours WHERE active ORDER BY region');
  view(res,'catalog','Туры по Кавказу',{tours,regions,q,region,max});
});
router.get('/tour/:id',async(req,res)=>{
  const id=idOf(req.params.id);
  const [tour]=await rows('SELECT * FROM tours WHERE id=$1 AND active',[id]);
  if (!tour) throw new DomainError('Маршрут не найден.',404);
  const stops=await rows('SELECT * FROM stops WHERE tour_id=$1 ORDER BY day_no',[id]);
  const departures=await rows('SELECT * FROM departure_places WHERE tour_id=$1 AND starts_on>=CURRENT_DATE ORDER BY starts_on',[id]);
  view(res,'tour',tour.title,{tour,stops,departures});
});
for (const page of ['login','register']) router.get('/'+page,(req,res)=>view(res,'auth',page==='login'?'Вход':'Регистрация',{mode:page}));
router.post('/register',async(req,res)=>{
  const name=stringField(req.body.name,'Имя',2,100),email=emailField(req.body.email),password=pwd(req.body.password);
  const hash=await bcrypt.hash(password,10);
  const result=await rows("INSERT INTO users(name,email,password_hash,role_code) VALUES($1,$2,$3,'buyer') RETURNING id",[name,email,hash]);
  await startSession(req,result[0].id);back(req,res,'/','Регистрация завершена. Выберите маршрут.');
});
router.post('/login',async(req,res)=>{
  const email=emailField(req.body.email),password=String(req.body.password||'');
  if(Buffer.byteLength(password)>72) throw new DomainError('Проверьте адрес и пароль.',401);
  const [user]=await rows('SELECT * FROM users WHERE email=$1 AND active',[email]);
  if (!user || !await bcrypt.compare(password,user.password_hash)) throw new DomainError('Проверьте адрес и пароль.',401);
  await startSession(req,user.id);back(req,res,homes[user.role_code],'Вы вошли в аккаунт.');
});
router.post('/logout',(req,res,next)=>req.session.destroy(e=>e?next(e):res.clearCookie('tropa.sid',{sameSite:'lax',httpOnly:true,secure:production}).json({to:'/',message:'Вы вышли из аккаунта.'})));
router.post('/requests',only('buyer'),async(req,res)=>{
  const id=await booking.create(res.locals.me.id,idOf(req.body.departure),integer(req.body.party,'участники',1,80),stringField(req.body.note,'Комментарий',0,500));
  back(req,res,'/cabinet','Заявка №'+id+' отправлена консультанту.');
});
const requestList=`SELECT r.*,u.name,u.email,t.title,t.active,t.id AS tour_id,d.starts_on,d.capacity,
 d.available,(r.party_size*r.unit_price) AS total,d.starts_on>=CURRENT_DATE AS upcoming
 FROM requests r JOIN users u ON u.id=r.buyer_id JOIN departure_places d ON d.id=r.departure_id JOIN tours t ON t.id=d.tour_id`;
router.get('/cabinet',only('buyer'),async(req,res)=>view(res,'cabinet','Мои заявки',{items:await rows(requestList+' WHERE r.buyer_id=$1 ORDER BY r.id DESC',[res.locals.me.id])}));
router.post('/requests/:id/cancel',only('buyer'),async(req,res)=>{
  await booking.cancel(res.locals.me.id,idOf(req.params.id));back(req,res,'/cabinet','Заявка отменена.');
});
router.post('/requests/:id/repeat',only('buyer'),async(req,res)=>{
  const [old]=await rows('SELECT * FROM requests WHERE id=$1 AND buyer_id=$2',[idOf(req.params.id),res.locals.me.id]);
  if (!old) throw new DomainError('Заявка не найдена.',404);
  const id=await booking.create(res.locals.me.id,old.departure_id,old.party_size,old.note);
  back(req,res,'/cabinet','Создана новая заявка №'+id+'.');
});
router.get('/consultant',only('consultant'),async(req,res)=>{
  const status=filterStatus(req.query.status);
  view(res,'consultant','Работа с заявками',{status,items:await rows(requestList+" WHERE ($1='' OR r.status=$1) ORDER BY r.id DESC",[status])});
});
router.post('/consultant/:id',only('consultant'),async(req,res)=>{
  await booking.decide(res.locals.me.id,idOf(req.params.id),req.body.status);
  back(req,res,'/consultant','Решение по заявке сохранено.');
});
router.get('/operator',only('operator'),async(req,res)=>view(res,'operator','Маршруты агентства',{tours:await rows('SELECT * FROM tours ORDER BY id')}));
async function tourEditor(req,res) {
  const id=req.params.id? idOf(req.params.id):null;
  const [tour]=id?await rows('SELECT * FROM tours WHERE id=$1',[id]):[null];
  if (id && !tour) throw new DomainError('Маршрут не найден.',404);
  const stops=id?await rows('SELECT * FROM stops WHERE tour_id=$1 ORDER BY day_no',[id]):[];
  const departures=id?await rows('SELECT * FROM departure_places WHERE tour_id=$1 ORDER BY starts_on',[id]):[];
  view(res,'edit',id?'Редактирование маршрута':'Новый маршрут',{tour,stops,departures});
}
router.get('/operator/new',only('operator'),tourEditor);
router.get('/operator/:id',only('operator'),tourEditor);
router.post('/operator/save',only('operator'),async(req,res)=>{
  const id=req.body.id?idOf(req.body.id):null;
  const fields=[stringField(req.body.title,'Название',3,100),stringField(req.body.region,'Регион',2,100),stringField(req.body.summary,'Описание',12,1500),req.body.image];
  const imageData=req.body.imageData;
  const imageBuffer=imageData===undefined||imageData===''?null:decodeImage(imageData);
  if (!imageBuffer&&(typeof fields[3]!=='string'||(!Object.hasOwn(albums,fields[3])&&!await existingImage(db,fields[3])))) throw new ValidationError('Выберите иллюстрацию.');
  const days=stringField(req.body.program,'Программа',5,12000).split(/\r?\n/).map(line=>{
    const pos=line.indexOf('|');
    if(pos<1) throw new ValidationError('На каждой строке укажите место и описание через |.');
    return [stringField(line.slice(0,pos),'Место',2,120),stringField(line.slice(pos+1),'Описание дня',3,800)];
  });
  if(days.length>30) throw new ValidationError('Допустимо до 30 дней программы.');
  const saved=await transaction(db,res.locals.me.id,async c=>{
    if(imageBuffer) fields[3]=await saveImage(c,imageBuffer);
    const sql=id?'UPDATE tours SET title=$1,region=$2,summary=$3,image=$4 WHERE id=$5 RETURNING id':'INSERT INTO tours(title,region,summary,image) VALUES($1,$2,$3,$4) RETURNING id';
    const {rows:[t]}=await c.query(sql,id?[...fields,id]:fields);
    if(!t) throw new DomainError('Маршрут не найден.',404);
    await c.query('DELETE FROM stops WHERE tour_id=$1',[t.id]);
    for(const [i,d] of days.entries()) await c.query('INSERT INTO stops(tour_id,day_no,place,detail) VALUES($1,$2,$3,$4)',[t.id,i+1,...d]);
    await audit(c,res.locals.me.id,'Сохранение тура',t.id);
    return t.id;
  });
  back(req,res,'/operator/'+saved,'Маршрут сохранён.');
});
const audit=(c,actor,action,id)=>c.query('INSERT INTO audit_log(actor_id,action,detail) VALUES($1,$2,$3)',[actor,action,'#'+id]);
router.post('/operator/:id/active',only('operator'),async(req,res)=>{
  const id=idOf(req.params.id);
  await transaction(db,res.locals.me.id,async c=>{
    if(!(await c.query('UPDATE tours SET active=NOT active WHERE id=$1',[id])).rowCount) throw new DomainError('Маршрут не найден.',404);
    await audit(c,res.locals.me.id,'Изменение видимости тура',id);
  });back(req,res,'/operator','Видимость маршрута изменена.');
});
router.post('/operator/:id/departures',only('operator'),async(req,res)=>{
  const tour=idOf(req.params.id),date=String(req.body.date||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ValidationError('Укажите дату выезда.');
  const price=integer(req.body.price,'цена',1,1000000),capacity=integer(req.body.capacity,'места',1,80);
  await transaction(db,res.locals.me.id,async c=>{
    if(!(await c.query('SELECT $1::date>=CURRENT_DATE AS valid',[date])).rows[0].valid) throw new ValidationError('Дата выезда уже прошла.');
    await c.query('INSERT INTO departures(tour_id,starts_on,price,capacity) VALUES($1,$2,$3,$4)',[tour,date,price,capacity]);
    await audit(c,res.locals.me.id,'Добавление выезда',tour);
  });back(req,res,'/operator/'+tour,'Выезд добавлен.');
});
router.get(['/report','/report.csv'],only('accountant'),async(req,res)=>{
  const items=await rows('SELECT * FROM sales_report WHERE requests>0 ORDER BY starts_on,title');
  if(req.path.endsWith('.csv')){
    const encode=v=>{let text=String(v);if (/^[=+@\-\t\r]/.test(text)) text="'"+text;return '"'+text.replace(/"/g,'""')+'"';};
    const lines=[['Маршрут','Дата выезда','Заявок','Участников','Стоимость, руб.'],...items.map(i=>[i.title,i.starts_on,i.requests,i.people,i.amount])];
    return res.attachment('sales.csv').type('text/csv; charset=utf-8').send('\uFEFF'+lines.map(r=>r.map(encode).join(';')).join('\r\n'));
  }
  view(res,'report','Отчёт по заявкам',{items});
});
router.get('/admin',only('admin'),async(req,res)=>{
  const users=await rows('SELECT u.id,u.name,u.email,u.active,r.label FROM users u JOIN roles r ON r.code=u.role_code ORDER BY u.id');
  const roles=await rows('SELECT * FROM roles ORDER BY label');
  const log=await rows('SELECT a.*,u.name FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 40');
  view(res,'admin','Пользователи и журнал',{users,roles,log});
});
router.post('/admin/backup',only('admin'),async(req,res)=>{
  const file=await snapshot(db,res.locals.me.id,process.env.BACKUP_SECRET||process.env.SESSION_SECRET);
  res.attachment('tropa-'+new Date().toISOString().replace(/[:.]/g,'-')+'.tropabackup').type('application/octet-stream').send(file);
});
router.post('/admin/backup/restore',only('admin'),async(req,res)=>{
  if(req.body.confirm!=='RESTORE') throw new ValidationError('Подтвердите восстановление.');
  const data=open(req.body.file,process.env.BACKUP_SECRET||process.env.SESSION_SECRET);
  await restore(db,data,res.locals.me.id,req.body.password,bcrypt);
  sessionGeneration=crypto.randomBytes(16).toString('hex');
  await new Promise((resolve,reject)=>req.session.destroy(e=>e?reject(e):resolve()));
  res.clearCookie('tropa.sid',{sameSite:'lax',httpOnly:true,secure:production}).json({to:'/login',message:'База восстановлена. Войдите заново.'});
});
router.post('/admin/users',only('admin'),async(req,res)=>{
  const name=stringField(req.body.name,'Имя',2,100),email=emailField(req.body.email),hash=await bcrypt.hash(pwd(req.body.password),10);
  if(!Object.hasOwn(homes,req.body.role)) throw new ValidationError('Укажите роль.');
  await transaction(db,res.locals.me.id,async c=>{
    const result=await c.query('INSERT INTO users(name,email,password_hash,role_code) VALUES($1,$2,$3,$4) RETURNING id',[name,email,hash,req.body.role]);
    await audit(c,res.locals.me.id,'Создание пользователя',result.rows[0].id);
  });back(req,res,'/admin','Учётная запись создана.');
});
router.post('/admin/:id/toggle',only('admin'),async(req,res)=>{
  const id=idOf(req.params.id);
  if(id===res.locals.me.id) throw new ValidationError('Собственную учётную запись блокировать нельзя.');
  await transaction(db,res.locals.me.id,async c=>{
    await c.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
    const r=await c.query('UPDATE users SET active=NOT active WHERE id=$1 RETURNING active',[id]);
    if(!r.rowCount) throw new DomainError('Пользователь не найден.',404);
    if(!r.rows[0].active) await c.query("DELETE FROM session WHERE data->>'uid'=$1",[String(id)]);
    await audit(c,res.locals.me.id,'Изменение доступа',id);
  });back(req,res,'/admin','Доступ изменён.');
});
router.use((req,res)=>{throw new DomainError('Страница не найдена.',404);});
router.use((err,req,res,next)=>{
  let status=err.status||500,msg=err instanceof DomainError?err.message:'Не удалось выполнить операцию.';
  if(err.code==='23505'){status=409;msg='Такая запись уже существует. Проверьте введённые данные.';}
  if(['22008','22007','23503','23514'].includes(err.code)){status=400;msg='Проверьте значения и связанные записи.';}
  if(status===413 && !(err instanceof DomainError)) msg='Слишком большой запрос.';
  if(status>=500) console.error(err.message);
  res.locals.me??=null;res.locals.csrf??='';res.locals.notice='';
  res.status(status).json({message:msg,code:status});
});
const dist=path.join(__dirname,'../frontend/dist');
app.use(express.static(dist));
app.get('/{*path}',(req,res,next)=>{
  if(req.path.startsWith('/static/')||req.path.startsWith('/assets/')||req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(dist,'index.html'),{headers:{'Cache-Control':'no-cache'}},err=>{if(err)next(err);});
});
app.use((err,req,res,next)=>{res.status(err.status||500).json({message:err.status===413?'Слишком большой запрос.':'Некорректный запрос.'});});
app.use((req,res)=>res.status(404).json({message:'Адрес не найден.'}));
if(require.main===module) {
  db.query('SELECT 1 FROM tours LIMIT 1').then(()=>{
    const port=Number(process.env.PORT||3000);
    app.listen(port,production?'0.0.0.0':'127.0.0.1',()=>console.log('Тропа Кавказа — порт '+port));
    const purge=setInterval(()=>db.query('DELETE FROM session WHERE expires_at<now()').catch(e=>console.error(e.message)),3600000);purge.unref();
  }).catch(e=>{console.error('Ошибка подключения к базе: '+e.message);process.exitCode=1;db.end();});
}
module.exports={app,db};
