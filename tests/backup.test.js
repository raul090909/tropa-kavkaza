const {test}=require('node:test');
const assert=require('node:assert/strict');
const {seal,open,restore}=require('../server/backup');
const secret='test-only-key-for-backup-tests-123456789';
const sample=()=>({version:1,createdAt:'2026-12-06T12:00:00Z',tables:{roles:[{code:'admin',label:'Администратор'}],users:[{id:1,name:'Тест',email:'admin@example.test',password_hash:'testhash',role_code:'admin',active:true}],tours:[],stops:[],departures:[],requests:[],audit_log:[],tour_images:[{image_key:'upload-test',content:'\\x0102'}]}});
test('01 · Шифрование и обратное преобразование',()=>{const data=sample(),file=seal(data,secret);assert.deepEqual(open(file,secret),data);assert.doesNotMatch(file,/admin@example|testhash/);});
test('02 · Разные случайные IV при одинаковых данных',()=>{assert.notEqual(seal(sample(),secret),seal(sample(),secret));});
test('03 · Неправильный ключ отклонён',()=>assert.throws(()=>open(seal(sample(),secret),secret+'x'),{status:400}));
test('04 · Подмена шифротекста отклонена',()=>{const x=JSON.parse(seal(sample(),secret));const b=Buffer.from(x.content,'base64');b[0]^=1;x.content=b.toString('base64');assert.throws(()=>open(JSON.stringify(x),secret),{status:400});});
test('05 · Неизвестный формат и SQL вместо копии отклонены',()=>{for(const x of ['DROP TABLE users;','{}','{"format":"other"}'])assert.throws(()=>open(x,secret),{status:400});});
test('06 · Неполная схема отклонена',()=>{const x=sample();delete x.tables.roles;assert.throws(()=>open(seal(x,secret),secret),{status:400});});
test('07 · Лишние поля и неверный идентификатор отклонены',()=>{const x=sample();x.tables.users[0].id=-1;assert.throws(()=>open(seal(x,secret),secret),{status:400});x.tables.users[0].id=1;x.tables.users[0].other='test';assert.throws(()=>open(seal(x,secret),secret),{status:400});});
test('08 · Превышение лимита копии отклонено',()=>{const x=sample();x.tables.tour_images[0].content='x'.repeat(8*1024*1024);assert.throws(()=>seal(x,secret),{status:413});});
function fake(fail=false){const calls=[];return {calls,connect:async()=>({release(){calls.push('RELEASE');},async query(q){calls.push(q);if(q.startsWith('SELECT id,email'))return {rows:[sample().tables.users[0]]};if(fail&&q.startsWith('INSERT INTO tours'))throw Error('test constraint');return {rowCount:0,rows:[]};}})};}
const bcrypt={compare:async(p,h)=>p==='correct'&&h==='testhash'};
test('09 · При неверном пароле нет очистки (модель SQL-клиента)',async()=>{const db=fake();await assert.rejects(restore(db,sample(),1,'wrong',bcrypt),{status:403});assert.ok(!db.calls.some(q=>q.startsWith('TRUNCATE')));assert.ok(db.calls.includes('ROLLBACK'));});
test('10 · Ошибка вставки приводит к ROLLBACK (модель SQL-клиента)',async()=>{const db=fake(true);await assert.rejects(restore(db,sample(),1,'correct',bcrypt));assert.ok(db.calls.includes('ROLLBACK'));assert.ok(!db.calls.includes('COMMIT'));});
test('11 · Отсутствие администратора в копии отклонено (модель SQL-клиента)',async()=>{const db=fake();const x=sample();x.tables.users=[];await assert.rejects(restore(db,x,1,'correct',bcrypt),{status:400});assert.ok(!db.calls.some(q=>q.startsWith('TRUNCATE')));});
test('12 · Успех вызывает COMMIT и очистку сессий (модель SQL-клиента)',async()=>{const db=fake();await restore(db,sample(),1,'correct',bcrypt);assert.ok(db.calls.includes('COMMIT'));assert.ok(db.calls.some(q=>q.startsWith('TRUNCATE TABLE roles')&&q.includes('session')));});
