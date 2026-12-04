import {useEffect,useRef,useState} from 'react';
import {albums} from '../services/api';
import '../styles/image-editor.css';

const MAX_SOURCE=12*1024*1024;
const MAX_OUTPUT=2*1024*1024;
const MAX_SIDE=1600;

async function preparePhoto(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>MAX_SOURCE||!file.size) throw new Error('Выберите JPG, PNG или WebP размером до 12 МБ.');
  const bitmap=await createImageBitmap(file);
  try{
    const ratio=Math.min(1,MAX_SIDE/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*ratio));
    canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
    const ctx=canvas.getContext('2d');
    if(!ctx) throw new Error('Не удалось обработать изображение.');
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    for(const quality of [.85,.7,.5,.35]){
      const url=canvas.toDataURL('image/webp',quality);
      if(!url.startsWith('data:image/webp;base64,')) throw new Error('Браузер не поддерживает сохранение WebP.');
      const data=url.split(',')[1];
      if(data.length<=Math.floor(MAX_OUTPUT/3)*4) return {url,data};
    }
    throw new Error('Не удалось уменьшить фотографию до 2 МБ.');
  }finally{bitmap.close();}
}

export default function ImageEditor({image,onBusy}){
  const initial=image||'dombay';
  const [selected,setSelected]=useState(initial);
  const [photo,setPhoto]=useState(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const input=useRef(null),generation=useRef(0);
  useEffect(()=>()=>{generation.current++;},[]);
  function clear(){
    generation.current++;setPhoto(null);setBusy(false);onBusy(false);setError('');
    if(input.current){input.current.value='';input.current.setCustomValidity('');}
  }
  async function choose(event){
    const file=event.target.files?.[0];
    if(!file)return;
    const current=++generation.current;
    setPhoto(null);setError('');setBusy(true);onBusy(true);
    input.current.setCustomValidity('Дождитесь обработки фотографии.');
    try{
      const result=await preparePhoto(file);
      if(current!==generation.current)return;
      setPhoto(result);input.current.setCustomValidity('');
    }catch(e){
      if(current!==generation.current)return;
      setError(e.message||'Не удалось открыть изображение.');
      input.current.setCustomValidity('Выберите корректную фотографию или отмените выбор.');
    }finally{if(current===generation.current){setBusy(false);onBusy(false);}}
  }
  return <section className="imageEditor" aria-label="Иллюстрация маршрута">
    <label>Иллюстрация<select name="image" value={selected} onChange={event=>{clear();setSelected(event.target.value);}}>
      {!Object.hasOwn(albums,initial)&&<option value={initial}>Текущая фотография</option>}
      {Object.entries(albums).map(([v,n])=><option key={v} value={v}>{n}</option>)}
    </select></label>
    <img className="imagePreview" src={photo?.url||'/static/img/'+selected+'.webp'} alt="Предпросмотр иллюстрации маршрута"/>
    <label>Загрузить фотографию<input ref={input} type="file" accept="image/jpeg,image/png,image/webp" onChange={choose}/></label>
    <p className="hint">JPG, PNG или WebP до 12 МБ. Фотография будет уменьшена при необходимости и сохранена после нажатия «Сохранить маршрут».</p>
    {busy&&<p role="status">Обработка фотографии…</p>}
    {error&&<p className="error" role="alert">{error}</p>}
    {(photo||busy||error)&&<button type="button" className="secondary" onClick={clear}>Отменить выбор файла</button>}
    <input type="hidden" name="imageData" value={photo?.data||''}/>
  </section>;
}
