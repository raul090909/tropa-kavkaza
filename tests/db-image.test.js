const {test}=require('node:test');
const assert=require('node:assert/strict');
const {saveImage,existingImage,readImage}=require('../server/db-image');
test('Хранилище фотографий использует параметризованные запросы и проверяет ключ',async()=>{
 const store=new Map();
 const db={query:async(sql,params)=>{
   if(sql.startsWith('INSERT')){store.set(params[0],params[1]);return {rowCount:1};}
   const data=store.get(params[0]);return {rowCount:data?1:0,rows:data?[{content:data}]:[]};
 }};
 const data=Buffer.from('test');const key=await saveImage(db,data);
 assert.match(key,/^upload-[0-9a-f-]{36}$/);
 assert.equal(await existingImage(db,key),true);
 assert.deepEqual(await readImage(db,key),data);
 assert.equal(await existingImage(db,'../x'),false);
 assert.equal(await readImage(db,'../x'),null);
});
