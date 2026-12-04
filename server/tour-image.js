const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {ValidationError}=require('./domain');
const MAX_BYTES=2*1024*1024;
const uploadKey=/^upload-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const directory=path.join(__dirname,'../public/img');
function invalid(){return new ValidationError('Выберите корректное изображение WebP размером до 2 МБ после обработки.');}
function decodeImage(value){
  if(typeof value!=='string'||value.length>Math.ceil(MAX_BYTES/3)*4||!value.length||value.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw invalid();
  const data=Buffer.from(value,'base64');
  if(data.length>MAX_BYTES||data.toString('base64')!==value||data.length<20||data.toString('ascii',0,4)!=='RIFF'||data.toString('ascii',8,12)!=='WEBP'||data.readUInt32LE(4)!==data.length-8) throw invalid();
  let width=0,height=0,canvas=null,alpha=false,offset=12;
  while(offset<data.length){
    if(offset+8>data.length) throw invalid();
    const kind=data.toString('ascii',offset,offset+4),size=data.readUInt32LE(offset+4),start=offset+8,end=start+size;
    if(end+(size%2)>data.length) throw invalid();
    if(kind==='VP8X'){
      if(offset!==12||size!==10||canvas||(data[start]&~0x10)!==0||data[start+1]||data[start+2]||data[start+3]) throw invalid();
      canvas=[1+data.readUIntLE(start+4,3),1+data.readUIntLE(start+7,3)];
    }else if(kind==='ALPH'){
      if(!canvas||alpha||width||size<2) throw invalid();
      alpha=true;
    }else if(kind==='VP8 '){
      if(width||size<10||(data[start]&1)||data[start+3]!==0x9d||data[start+4]!==0x01||data[start+5]!==0x2a) throw invalid();
      width=data.readUInt16LE(start+6)&0x3fff;height=data.readUInt16LE(start+8)&0x3fff;
    }else if(kind==='VP8L'){
      if(width||alpha||size<5||data[start]!==0x2f) throw invalid();
      const bits=data.readUInt32LE(start+1);
      if(bits>>>29) throw invalid();
      width=1+(bits&0x3fff);height=1+((bits>>>14)&0x3fff);
    }else throw invalid();
    offset=end+(size%2);
  }
  if(!width||!height||width>1600||height>1600||(canvas&&(canvas[0]!==width||canvas[1]!==height))) throw invalid();
  return data;
}
async function saveImage(data,dir=directory){
  const key='upload-'+randomUUID();
  await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(path.join(dir,key+'.webp'),data,{flag:'wx'});
  return key;
}
async function existingImage(key,dir=directory){
  if(typeof key!=='string'||!uploadKey.test(key)) return false;
  try{return (await fs.stat(path.join(dir,key+'.webp'))).isFile();}catch(e){if(e.code==='ENOENT') return false;throw e;}
}
async function removeImage(key,dir=directory){
  if(uploadKey.test(key)) await fs.rm(path.join(dir,key+'.webp'),{force:true});
}
module.exports={decodeImage,saveImage,existingImage,removeImage};
