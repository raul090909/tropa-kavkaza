import {useState} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import {useAuth} from '../context/Auth';
import {homes,statuses} from '../services/api';
export function ErrorPanel({error,retry}) {return <section className="wrap section"><small>Сообщение сайта {error?.status||''}</small><h1>{error?.status===403?'Доступ ограничен':'Не удалось открыть страницу'}</h1><p role="alert">{error?.message||String(error)}</p><div className="actions"><Link className="btn" to="/">К каталогу</Link>{retry&&<button className="secondary" onClick={retry}>Повторить</button>}</div></section>}
export function DataView({state,children}) {if(state.error)return <ErrorPanel error={state.error} retry={state.reload}/>;if(!state.data)return <div className="wrap section" role="status">Загрузка данных…</div>;return children(state.data);}
export function Status({value}) {return <span className={'badge '+value}>{statuses[value]||value}</span>}
export function ActionForm({path,children,body={},onDone,className='stack'}) {
  const {mutate}=useAuth();const navigate=useNavigate();const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function submit(e){e.preventDefault();if(busy)return;const form=e.currentTarget;const data=Object.fromEntries(new FormData(form));const submitter=e.nativeEvent.submitter;if(submitter?.name)data[submitter.name]=submitter.value;setBusy(true);setError('');try{const result=await mutate(path,{...body,...data});if(onDone)await onDone(result,form);else if(result.to)navigate(result.to);}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <form className={className} onSubmit={submit}><fieldset disabled={busy} className="formFields">{children}</fieldset>{busy&&<small role="status">Выполняется…</small>}{error&&<p className="error" role="alert">{error}</p>}</form>;
}
export function Layout({children}) {
  const {me,notice,setNotice}=useAuth();const labels={buyer:'Мои заявки',operator:'Туроператор',consultant:'Консультант',accountant:'Бухгалтер',admin:'Администратор'};
  return <><header className="bar"><div className="wrap nav"><Link className="brand" to="/"><span className="mark" aria-hidden="true">∧</span>Тропа Кавказа</Link><nav aria-label="Главное меню"><Link to="/#catalog">Каталог туров</Link>{me?<><Link className="pill" to={homes[me.role_code]}>{labels[me.role_code]}</Link><ActionForm path="/logout" className="inlineForm"><button className="textbutton">Выйти</button></ActionForm></>:<><Link to="/register">Регистрация</Link><Link className="pill" to="/login">Войти</Link></>}</nav></div></header><main>{notice&&<div className="wrap alert" role="status">{notice} <button className="textbutton" aria-label="Закрыть сообщение" onClick={()=>setNotice('')}>×</button></div>}{children}</main><footer className="wrap foot"><strong>Тропа Кавказа</strong><span>Горные маршруты · Учебный проект</span><Link to="/#catalog">К выбору путешествия ↑</Link></footer></>;
}
