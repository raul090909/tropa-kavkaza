const {randomUUID}=require('node:crypto');
const valid=key=>typeof key==='string'&&/^upload-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key);
async function saveImage(db,data){
  const key='upload-'+randomUUID();
  await db.query('INSERT INTO tour_images(image_key,content) VALUES($1,$2)',[key,data]);
  return key;
}
async function existingImage(db,key){
  return valid(key)&&Boolean((await db.query('SELECT 1 FROM tour_images WHERE image_key=$1',[key])).rowCount);
}
async function readImage(db,key){
  if(!valid(key)) return null;
  return (await db.query('SELECT content FROM tour_images WHERE image_key=$1',[key])).rows[0]?.content??null;
}
module.exports={saveImage,existingImage,readImage};
