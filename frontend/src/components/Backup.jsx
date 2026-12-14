import {useState} from 'react';
import {useAuth} from '../context/Auth';
import {api} from '../services/api';
export default function Backup({reload}) {
  const {session}=useAuth();
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[file,setFile]=useState(null),[password,setPassword]=useState(''),[confirmed,setConfirmed]=useState(false);
  async function download(){
    setBusy(true);setMessage('');
    try{
      const response=await fetch('/api/admin/backup',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({_csrf:session.csrf})});
      if(!response.ok) throw Error((await response.json()).message||'Не удалось создать копию.');
      const url=URL.createObjectURL(await response.blob()),a=document.createElement('a');
      a.href=url;a.download='tropa-'+new Date().toISOString().replace(/[:.]/g,'-')+'.tropabackup';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      setMessage('Копия скачана. Храните её в защищённом месте.');reload();
    }catch(e){setMessage(e.message);}finally{setBusy(false);}
  }
  async function recover(event){
    event.preventDefault();if(!file||!confirmed||busy)return;
    if(file.size>12*1024*1024){setMessage('Файл слишком большой.');return;}
    setBusy(true);setMessage('');
    try{
      await api('/admin/backup/restore',{csrf:session.csrf,body:{file:await file.text(),password,confirm:'RESTORE'}});
      window.location.assign('/login');
    }catch(e){setMessage(e.message);}finally{setPassword('');setBusy(false);}
  }
  return <section className="box"><h2>Резервное копирование БД</h2><p>Копия содержит данные пользователей, маршрутов, заявок, журнал и загруженные фотографии. Сеансы входа не сохраняются.</p><div className="actions"><button type="button" disabled={busy} onClick={download}>Создать и скачать резервную копию</button></div><details><summary>Восстановить из резервной копии</summary><p>Текущие данные будут заменены. Сначала скачайте свежую копию. После восстановления все пользователи должны войти повторно.</p><form className="stack" onSubmit={recover}><label>Файл резервной копии<input type="file" accept=".tropabackup" required disabled={busy} onChange={e=>setFile(e.target.files[0]||null)}/></label><label>Пароль администратора<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/></label><label style={{display:"flex",alignItems:"center",gap:"8px"}}><input style={{width:"auto"}} type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Подтверждаю замену данных</label><button disabled={busy||!confirmed||!file}>Восстановить данные</button></form></details>{message&&<p role="status">{message}</p>}</section>;
}
