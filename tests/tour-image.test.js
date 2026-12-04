const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {decodeImage,saveImage,existingImage,removeImage}=require('../server/tour-image');
const fixture=()=>fs.readFile(path.join(__dirname,'../public/img/dombay.webp'));
test('Принимает существующую фотографию WebP',async()=>{
  const data=await fixture();
  assert.deepEqual(decodeImage(data.toString('base64')),data);
});
test('Отклоняет текст, неверный base64 и другие форматы',()=>{
  for(const value of [null,'','abcd=',Buffer.from('<svg></svg>').toString('base64'),'iVBORw0KGgo=']) assert.throws(()=>decodeImage(value));
});
test('Отклоняет усечённый WebP и лишние байты',async()=>{
  const data=await fixture();
  assert.throws(()=>decodeImage(data.subarray(0,data.length-1).toString('base64')));
  assert.throws(()=>decodeImage(Buffer.concat([data,Buffer.from('x')]).toString('base64')));
});
test('Отклоняет слишком большой файл и размеры',async()=>{
  assert.throws(()=>decodeImage(Buffer.alloc(2*1024*1024+1).toString('base64')));
  const data=await fs.readFile(path.join(__dirname,'../public/img/hero.webp'));
  assert.throws(()=>decodeImage(data.toString('base64')));
});
test('Сохраняет уникальные имена, читает и удаляет файлы',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'tropa-images-'));
  try{
    const data=decodeImage((await fixture()).toString('base64'));
    const a=await saveImage(data,dir),b=await saveImage(data,dir);
    assert.notEqual(a,b);
    assert.equal(await existingImage(a,dir),true);
    assert.deepEqual(await fs.readFile(path.join(dir,a+'.webp')),data);
    assert.equal(await existingImage('../dombay',dir),false);
    await removeImage(a,dir);
    assert.equal(await existingImage(a,dir),false);
    assert.equal(await existingImage(b,dir),true);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
