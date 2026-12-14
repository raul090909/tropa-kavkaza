import Backup from '../components/Backup';
import {useData} from '../hooks/useData';
import {useAuth} from '../context/Auth';
import {ActionForm,DataView} from '../components/Common';
const requestStatuses = {
  new: 'создана',
  confirmed: 'подтверждена',
  rejected: 'отклонена',
  cancelled: 'отменена'
};

function formatAuditDetail(action, detail) {
  if (typeof detail !== 'string') return detail;
  if (action === 'Подача заявки' || action === 'Статус заявки') {
    const match = detail.match(/^#(\d+)\s*→\s*(\w+)$/);
    if (match && Object.hasOwn(requestStatuses, match[2])) {
      return `Заявка №${match[1]} — ${requestStatuses[match[2]]}`;
    }
    return detail;
  }
  const match = detail.match(/^#(\d+)$/);
  if (!match) return detail;
  const id = match[1];
  switch (action) {
    case 'Создание пользователя':
    case 'Изменение доступа':
      return `Пользователь №${id}`;
    case 'Сохранение тура':
    case 'Изменение видимости тура':
      return `Маршрут №${id}`;
    case 'Добавление выезда':
      return `Маршрут №${id} — добавлен выезд`;
    default:
      return detail;
  }
}

export default function Admin(){const {me}=useAuth(),state=useData('/admin');return <section className="wrap section"><p className="eyebrow">Администратор БД</p><h1>Пользователи и журнал</h1><DataView state={state}>{({users,roles,log})=><><h2>Учётные записи</h2><div className="tablewrap"><table><thead><tr>{['Имя','Почта','Роль','Доступ','Действие'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{users.map(u=><tr key={u.id}><td>{u.name}</td><td>{u.email}</td><td>{u.label}</td><td>{u.active?'Открыт':'Закрыт'}</td><td>{u.id!==me.id&&<ActionForm path={'/admin/'+u.id+'/toggle'} onDone={state.reload}><button className="secondary compact">{u.active?'Блокировать':'Разблокировать'}</button></ActionForm>}</td></tr>)}</tbody></table></div><details className="box"><summary>Создать учётную запись</summary><ActionForm path="/admin/users" onDone={(_,form)=>{form.reset();state.reload();}}><label>Имя и фамилия<input name="name" minLength="2" maxLength="100" required/></label><label>Почта<input name="email" type="email" maxLength="160" required/></label><label>Пароль<input name="password" type="password" minLength="8" required/></label><label>Роль<select name="role">{roles.map(r=><option value={r.code} key={r.code}>{r.label}</option>)}</select></label><button>Создать пользователя</button></ActionForm></details><Backup reload={state.reload}/><h2>Журнал операций</h2><div className="tablewrap"><table><thead><tr>{['Время','Исполнитель','Операция','Запись'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{log.map(l=><tr key={l.id}><td>{new Date(l.created_at).toLocaleString('ru-RU')}</td><td>{l.name||'Система'}</td><td>{l.action}</td><td>{formatAuditDetail(l.action,l.detail)}</td></tr>)}</tbody></table>{!log.length&&<p className="empty">Операций пока нет.</p>}</div></>}</DataView></section>}
