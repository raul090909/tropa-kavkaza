const crypto=require('node:crypto');
const {DomainError,ValidationError}=require('./domain');
const MAX=8*1024*1024;
const FORMAT='tropa-backup-v1';
const tables={roles:['code','label'],users:['id','name','email','password_hash','role_code','active'],tours:['id','title','region','summary','image','active'],stops:['id','tour_id','day_no','place','detail'],departures:['id','tour_id','starts_on','price','capacity'],requests:['id','buyer_id','departure_id','party_size','unit_price','status','note','created_at'],audit_log:['id','actor_id','action','detail','created_at'],tour_images:['image_key','content']};
const names=Object.keys(tables);
function key(secret){return crypto.scryptSync(secret,'tropa-backup-v1',32);}
function seal(data,secret){
  const plain=Buffer.from(JSON.stringify(data));
  if(plain.length>MAX) throw new DomainError('Резервная копия превышает 8 МБ данных.',413);
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key(secret),iv);
  cipher.setAAD(Buffer.from(FORMAT));
  const content=Buffer.concat([cipher.update(plain),cipher.final()]);
  return JSON.stringify({format:FORMAT,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),content:content.toString('base64')});
}
function open(text,secret){
  try{
    if(typeof text!=='string'||Buffer.byteLength(text)>12*1024*1024) throw Error();
    const env=JSON.parse(text);
    if(env.format!==FORMAT) throw Error();
    const iv=Buffer.from(env.iv,'base64'),tag=Buffer.from(env.tag,'base64'),content=Buffer.from(env.content,'base64');
    if(iv.length!==12||tag.length!==16||content.length>MAX) throw Error();
    const decipher=crypto.createDecipheriv('aes-256-gcm',key(secret),iv);
    decipher.setAAD(Buffer.from(FORMAT));decipher.setAuthTag(tag);
    const data=JSON.parse(Buffer.concat([decipher.update(content),decipher.final()]).toString('utf8'));
    if(data.version!==1||!Number.isFinite(Date.parse(data.createdAt))||Object.keys(data.tables).length!==names.length) throw Error();
    for(const name of names){
      const list=data.tables[name];
      if(!Array.isArray(list)||list.some(r=>!r||Object.keys(r).length!==tables[name].length||tables[name].some(c=>!Object.hasOwn(r,c)))) throw Error();
      if(tables[name].includes('id')&&list.some(r=>!Number.isSafeInteger(r.id)||r.id<1||r.id>=2147483647)) throw Error();
    }
    return data;
  }catch{throw new ValidationError('Копия повреждена, несовместима или создана с другим ключом.');}
}
async function snapshot(db,actor,secret){
  const c=await db.connect();
  try{
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    const data={version:1,createdAt:new Date().toISOString(),tables:{}};
    let size=0;
    for(const name of names){
      const {rows:[s]}=await c.query(`SELECT COALESCE(sum(octet_length(to_jsonb(t)::text)),0)::text AS bytes FROM ${name} t`);
      size+=Number(s.bytes);
      if(size>MAX) throw new DomainError('Резервная копия превышает 8 МБ данных.',413);
      data.tables[name]=(await c.query(`SELECT to_jsonb(t) AS data FROM ${name} t ORDER BY ${tables[name][0]}`)).rows.map(r=>r.data);
    }
    const result=seal(data,secret);
    await c.query('INSERT INTO audit_log(actor_id,action,detail) VALUES($1,$2,$3)',[actor,'Создание резервной копии',data.createdAt]);
    await c.query('COMMIT');return result;
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
async function restore(db,data,actor,password,bcrypt){
  const c=await db.connect();
  try{
    await c.query('BEGIN');
    await c.query("SET LOCAL lock_timeout='5s'");
    await c.query('LOCK TABLE '+[...names,'session'].join(',')+' IN ACCESS EXCLUSIVE MODE');
    const {rows:[current]}=await c.query("SELECT id,email,password_hash FROM users WHERE id=$1 AND role_code='admin' AND active",[actor]);
    if(!current||typeof password!=='string'||Buffer.byteLength(password)>72||!await bcrypt.compare(password,current.password_hash)) throw new DomainError('Неверный пароль администратора.',403);
    const saved=data.tables.users.find(u=>u.id===current.id&&u.email===current.email&&u.role_code==='admin'&&u.active);
    if(!saved||!await bcrypt.compare(password,saved.password_hash)) throw new ValidationError('В копии нет текущей активной учётной записи администратора с этим паролем.');
    await c.query('TRUNCATE TABLE '+[...names,'session'].join(',')+' RESTART IDENTITY');
    for(const name of names){
      if(name==='audit_log') await c.query('TRUNCATE TABLE audit_log RESTART IDENTITY');
      const cols=tables[name].join(',');
      const identity=tables[name].includes('id');
      await c.query(`INSERT INTO ${name} (${cols}) ${identity?'OVERRIDING SYSTEM VALUE':''} SELECT ${cols} FROM jsonb_populate_recordset(NULL::${name},$1::jsonb)`,[JSON.stringify(data.tables[name])]);
      if(identity){const next=data.tables[name].reduce((n,r)=>Math.max(n,r.id+1),1);await c.query(`ALTER TABLE ${name} ALTER COLUMN id RESTART WITH ${next}`);}
    }
    const invalid=await c.query('SELECT 1 FROM departure_places WHERE available<0 LIMIT 1');
    if(invalid.rowCount) throw new ValidationError('В копии нарушена вместимость выездов.');
    await c.query('INSERT INTO audit_log(actor_id,action,detail) VALUES($1,$2,$3)',[actor,'Восстановление резервной копии',data.createdAt]);
    await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
module.exports={seal,open,snapshot,restore};
