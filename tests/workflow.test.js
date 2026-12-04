const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
require('dotenv').config({quiet:true});
const target=process.env.TEST_DATABASE_URL;
if(!target||!new URL(target).pathname.endsWith('_test')) throw Error('Укажите TEST_DATABASE_URL для отдельной базы с суффиксом _test.');
process.env.DATABASE_URL=target;
process.env.NODE_ENV='test';
const {app,db}=require('../server/app');
const server=app.listen(0,'127.0.0.1');
const token=()=>Date.now().toString(36);
const run=token();
let origin;
class Visitor {
  async page(url) {
    const response=await fetch(origin+'/api'+url,{headers:this.cookie?{cookie:this.cookie}:{},redirect:'manual'});
    return this.read(response);
  }
  async read(response) {
    const sc=response.headers.getSetCookie().find(v=>v.startsWith('tropa.sid='));
    if(sc)this.cookie=sc.split(';')[0];
    const html=await response.text();
    const data=response.headers.get('content-type')?.includes('application/json')?JSON.parse(html):null;
    if(data?.csrf)this.csrf=data.csrf;
    return {status:response.status,html,data,to:data?.to};
  }
  async post(url,data) {
    return this.read(await fetch(origin+'/api'+url,{method:'POST',redirect:'manual',headers:{cookie:this.cookie||'','Content-Type':'application/json'},body:JSON.stringify({_csrf:this.csrf,...data})}));
  }
  async login(role) {
    await this.page('/login');
    const r=await this.post('/login',{email:role+'@demo.test',password:role==='admin'?process.env.ADMIN_PASSWORD:process.env.DEMO_PASSWORD});
    assert.equal(r.status,200);await this.page(r.to);
  }
}
test('Сквозная проверка сайта и PostgreSQL',async t=>{
  await new Promise(r=>server.listening?r():server.once('listening',r));
  origin='http://127.0.0.1:'+server.address().port;
  const buyer=new Visitor(),op=new Visitor(),agent=new Visitor(),acc=new Visitor(),admin=new Visitor(),other=new Visitor();
  let tour,dep,first,second,winner,newUser;
  const userMail='qa.'+run+'@example.test';
  try{
    await t.test('01 · каталог и совместные фильтры',async()=>{
      const r=await buyer.page('/?q='+encodeURIComponent('Теберда')+'&max=30000');
      assert.equal(r.status,200);assert.match(r.html,/Теберда и Домбай/);assert.doesNotMatch(r.html,/Каньон и древний Дербент/);
      assert.equal((await buyer.page('/?max=1')).data.tours.length,0);
    });
    await t.test('02 · карточка маршрута и дни программы',async()=>{
      const r=await buyer.page('/tour/1');assert.equal(r.status,200);assert.equal(r.data.stops.length,3);assert.ok(r.data.departures.length);
    });
    await t.test('03 · регистрация и права покупателя',async()=>{
      await buyer.page('/register');
      assert.equal((await buyer.post('/register',{name:'Участник испытаний',email:userMail,password:'TestTropa26!'})).status,200);
      await buyer.page('/cabinet');assert.equal((await buyer.page('/admin')).status,403);
    });
    await t.test('04 · ошибочный вход и повтор адреса',async()=>{
      await other.page('/login');
      assert.equal((await other.post('/login',{email:userMail,password:'wrong'})).status,401);
      assert.equal((await other.post('/register',{email:userMail,password:'TestTropa26!',name:'Второй участник'})).status,409);
    });
    await t.test('05 · создание и редактирование тура',async()=>{
      await op.login('operator');
      const data={title:'Проверка '+run,region:'Карачаево-Черкесия',summary:'Учебная поездка для проверки вместимости.',image:'dombay',program:'Теберда | Встреча группы'};
      const r=await op.post('/operator/save',data);assert.equal(r.status,200);tour=Number(r.to.split('/').pop());
      await op.page(r.to);
      assert.equal((await op.post('/operator/save',{...data,id:tour,program:data.program+'\nДомбай | Прогулка с гидом'})).status,200);
      assert.match((await op.page('/operator/'+tour)).html,/Прогулка с гидом/);
    });
    await t.test('06 · выезд и уникальность даты',async()=>{
      const data={date:'2099-07-07',price:12345,capacity:2};
      assert.equal((await op.post('/operator/'+tour+'/departures',data)).status,200);
      assert.equal((await op.post('/operator/'+tour+'/departures',data)).status,409);
      dep=(await db.query('SELECT id FROM departures WHERE tour_id=$1',[tour])).rows[0].id;
    });
    await t.test('07 · подача, проверка вместимости и числа мест',async()=>{
      await buyer.page('/tour/'+tour);
      assert.equal((await buyer.post('/requests',{departure:dep,party:0,note:''})).status,400);
      assert.equal((await buyer.post('/requests',{departure:dep,party:3,note:''})).status,409);
      assert.equal((await buyer.post('/requests',{departure:dep,party:2,note:'Тест'})).status,200);
      first=(await db.query('SELECT id FROM requests WHERE departure_id=$1',[dep])).rows[0].id;
    });
    await t.test('08 · повторная заявка',async()=>{
      await buyer.page('/cabinet');assert.equal((await buyer.post('/requests/'+first+'/repeat',{})).status,200);
      second=(await db.query('SELECT max(id) AS id FROM requests WHERE departure_id=$1',[dep])).rows[0].id;
      assert.notEqual(second,first);
    });
    await t.test('09 · одновременное подтверждение последних двух мест',async()=>{
      await agent.login('consultant');
      const results=await Promise.all([first,second].map(id=>agent.post('/consultant/'+id,{status:'confirmed'})));
      assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);winner=results[0].status===200?first:second;
      assert.equal((await db.query('SELECT available FROM departure_places WHERE id=$1',[dep])).rows[0].available,0);
    });
    await t.test('10 · отчёт и CSV по подтверждениям',async()=>{
      await acc.login('accountant');const r=await acc.page('/report.csv');
      assert.equal(r.status,200);assert.match(r.html,new RegExp('Проверка '+run));assert.match(r.html,/"24690"/);
      assert.ok((await acc.page('/report')).data.items.some(i=>i.title==='Проверка '+run));
    });
    await t.test('11 · отклонение оставшейся заявки',async()=>{
      const id=winner===first?second:first;
      assert.equal((await agent.post('/consultant/'+id,{status:'rejected'})).status,200);
      assert.equal((await agent.post('/consultant/'+id,{status:'confirmed'})).status,409);
    });
    await t.test('12 · владелец заявки и возврат мест при отмене',async()=>{
      await other.login('buyer');assert.equal((await other.post('/requests/'+winner+'/cancel',{})).status,409);
      assert.equal((await buyer.post('/requests/'+winner+'/cancel',{})).status,200);
      assert.equal((await db.query('SELECT available FROM departure_places WHERE id=$1',[dep])).rows[0].available,2);
      assert.doesNotMatch((await acc.page('/report.csv')).html,new RegExp('Проверка '+run));
    });
    await t.test('13 · архивирование и восстановление видимости',async()=>{
      assert.equal((await op.post('/operator/'+tour+'/active',{})).status,200);
      assert.equal((await buyer.page('/tour/'+tour)).status,404);
      assert.equal((await buyer.post('/requests',{departure:dep,party:1,note:''})).status,409);
      assert.equal((await op.post('/operator/'+tour+'/active',{})).status,200);
      assert.equal((await buyer.page('/tour/'+tour)).status,200);
    });
    await t.test('14 · учётная запись и блокировка активной сессии',async()=>{
      await admin.login('admin');const email='book.'+run+'@example.test';
      assert.equal((await admin.post('/admin/users',{name:'Тестовый сотрудник',email,password:'TropaStaff26!',role:'accountant'})).status,200);
      newUser=(await db.query('SELECT id FROM users WHERE email=$1',[email])).rows[0].id;
      const worker=new Visitor();await worker.page('/login');await worker.post('/login',{email,password:'TropaStaff26!'});
      assert.equal((await worker.page('/report')).status,200);
      assert.equal((await admin.post('/admin/'+newUser+'/toggle',{})).status,200);
      assert.equal((await worker.page('/report')).status,401);
      await worker.page('/login');
      assert.equal((await worker.post('/login',{email,password:'TropaStaff26!'})).status,401);
      assert.equal((await admin.post('/admin/'+newUser+'/toggle',{})).status,200);
      await worker.page('/login');assert.equal((await worker.post('/login',{email,password:'TropaStaff26!'})).status,200);
    });
    await t.test('15 · форма без действительного токена и выход',async()=>{
      assert.equal((await buyer.post('/logout',{_csrf:''})).status,403);
      assert.equal((await buyer.post('/logout',{})).status,200);assert.equal((await buyer.page('/cabinet')).status,401);
    });
    await t.test('16 · целостность и аудит в PostgreSQL',async()=>{
      await assert.rejects(db.query('INSERT INTO stops(tour_id,day_no,place,detail) VALUES(-1,1,\'Тест\',\'Тест\')'),{code:'23503'});
      assert.ok((await db.query("SELECT id FROM audit_log WHERE detail=$1 AND action='Статус заявки'",['#'+winner+' → confirmed'])).rowCount);
      assert.ok((await admin.page('/admin')).data.log.length);
    });
    await t.test('17 · загрузка фотографии, права и сохранение ключа',async()=>{
      const imageData=(await fs.readFile(path.join(__dirname,'../public/img/dombay.webp'))).toString('base64');
      const data={id:tour,title:'Проверка '+run,region:'Карачаево-Черкесия',summary:'Учебная поездка для проверки вместимости.',image:'dombay',program:'Теберда | Встреча группы'};
      assert.equal((await other.post('/operator/save',{...data,imageData})).status,403);
      assert.equal((await op.post('/operator/save',{...data,imageData:'not-base64'})).status,400);
      let key;
      try{
        assert.equal((await op.post('/operator/save',{...data,imageData})).status,200);
        key=(await db.query('SELECT image FROM tours WHERE id=$1',[tour])).rows[0].image;
        assert.match(key,/^upload-[0-9a-f-]{36}$/);
        const photo=await fetch(origin+'/static/img/'+key+'.webp');
        assert.equal(photo.status,200);
        assert.deepEqual(Buffer.from(await photo.arrayBuffer()),Buffer.from(imageData,'base64'));
        assert.equal((await op.page('/operator/'+tour)).data.tour.image,key);
        assert.equal((await op.post('/operator/save',data)).status,200);
      }finally{
        if(key&&/^upload-[0-9a-f-]{36}$/.test(key)){
          await db.query('UPDATE tours SET image=$1 WHERE id=$2',['dombay',tour]);
          await db.query('DELETE FROM tour_images WHERE image_key=$1',[key]);
        }
      }
    });
  }finally{await new Promise(r=>server.close(r));await db.end();}
});
