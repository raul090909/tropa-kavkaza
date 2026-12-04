const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({quiet:true});
const {Client} = require('pg');
const bcrypt = require('bcrypt');

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Укажите DATABASE_URL в .env');
  const db = new Client({connectionString:process.env.DATABASE_URL,enableChannelBinding:true,connectionTimeoutMillis:15000});
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query("SELECT pg_advisory_xact_lock(hashtext('tropa-install'))");
    const existing = await db.query("SELECT to_regclass('public.tours') AS installed");
    if (existing.rows[0].installed) {
      await db.query('SELECT 1 FROM tour_images LIMIT 1');
      await db.query('COMMIT');
      console.log('База уже инициализирована; данные сохранены.');
      return;
    }
    const demoPassword=process.env.DEMO_PASSWORD, adminPassword=process.env.ADMIN_PASSWORD;
    if([demoPassword,adminPassword].some(v=>!v||v.length<16||Buffer.byteLength(v)>72)||demoPassword===adminPassword) throw new Error('Задайте разные DEMO_PASSWORD и ADMIN_PASSWORD длиной от 16 символов (до 72 байт).');
    for (const file of ['schema.sql','seed.sql']) {
      await db.query(fs.readFileSync(path.join(__dirname,'../database',file),'utf8'));
    }
    const demo = [['buyer','Алина Соколова'],['operator','Алан Узденов'],['consultant','Зарина Алиева'],['accountant','Ирина Белова'],['admin','Роман Орлов']];
    for (const [role,name] of demo) {
      const hash = await bcrypt.hash(role==='admin'?adminPassword:demoPassword,10);
      await db.query('INSERT INTO users(name,email,password_hash,role_code) VALUES($1,$2,$3,$4)',[name,role+'@demo.test',hash,role]);
    }
    await db.query("INSERT INTO requests(buyer_id,departure_id,party_size,unit_price,status,note) SELECT u.id,d.id,2,d.price,'confirmed','Учебная заявка для отчёта' FROM users u,departures d WHERE u.role_code='buyer' AND d.id=(SELECT id FROM departures WHERE tour_id=1 ORDER BY starts_on LIMIT 1)");
    await db.query('COMMIT');
    console.log('Готово: 4 тура, 11 дней программы, 8 выездов, 5 пользователей и пример заявки.');
  } catch (e) {
    await db.query('ROLLBACK'); throw e;
  } finally {await db.end();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
