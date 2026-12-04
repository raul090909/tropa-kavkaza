import {useRef,useState} from 'react';
import '../styles/program-editor.css';
import {Link,useNavigate,useParams} from 'react-router-dom';
import {useData} from '../hooks/useData';
import {ActionForm,DataView} from '../components/Common';
import ImageEditor from '../components/ImageEditor';
import {date,money} from '../services/api';
export function Operator(){const state=useData('/operator');return <section className="wrap section"><p className="eyebrow">Старший туроператор</p><div className="heading"><h1>Маршруты агентства</h1><Link className="btn" to="/operator/new">Добавить маршрут</Link></div><DataView state={state}>{({tours})=><div className="list">{tours.map(t=><article key={t.id} className="box op"><img src={'/static/img/'+t.image+'.webp'} alt=""/><div><small>{t.region}</small><h3>{t.title}</h3><span>{t.active?'В каталоге':'В архиве'}</span></div><div className="actions"><Link className="btn secondary" to={'/operator/'+t.id}>Редактировать</Link><ActionForm path={'/operator/'+t.id+'/active'} onDone={state.reload}><button className="secondary">{t.active?'В архив':'Вернуть в каталог'}</button></ActionForm></div></article>)}{!tours.length&&<p>Маршрутов пока нет.</p>}</div>}</DataView></section>}
export function Editor(){const {id}=useParams();const state=useData('/operator/'+(id||'new'));const navigate=useNavigate();const [photoBusy,setPhotoBusy]=useState(false);return <DataView state={state}>{({tour,stops,departures,title})=><section className="wrap section" key={id||'new'}><Link className="back" to="/operator">← Маршруты агентства</Link><h1>{title}</h1><div className="twocol"><div className="box"><ActionForm path="/operator/save" body={{id:tour?.id||''}} onDone={r=>{navigate(r.to);state.reload();}}><label>Название<input name="title" minLength="3" maxLength="100" defaultValue={tour?.title||''} required/></label><label>Регион<input name="region" minLength="2" maxLength="100" defaultValue={tour?.region||''} required/></label><label>Описание<textarea name="summary" minLength="12" maxLength="1500" defaultValue={tour?.summary||''} required/></label><ImageEditor key={tour?.image||'new'} image={tour?.image} onBusy={setPhotoBusy}/><ProgramEditor stops={stops} photoBusy={photoBusy}/></ActionForm></div>{tour&&<div className="box booking"><h3>Выезды</h3>{departures.map(d=><p key={d.id}>{date(d.starts_on)} · {money(d.price)} · {d.available}/{d.capacity} мест</p>)}{!departures.length&&<p>Выездов пока нет.</p>}<h3>Добавить выезд</h3><ActionForm path={'/operator/'+tour.id+'/departures'} onDone={(_,form)=>{form.reset();state.reload();}}><label>Дата<input type="date" name="date" required/></label><label>Цена за человека, ₽<input type="number" name="price" min="1" max="1000000" required/></label><label>Вместимость<input type="number" name="capacity" min="1" max="80" required/></label><button>Добавить выезд</button></ActionForm></div>}</div></section>}</DataView>}

const MAX_DAYS = 30;
const MAX_PROGRAM_LENGTH = 12000;

const oneLine = value => value.replace(/\r\n|[\r\n]/g, ' ').trim();
export function serializeProgram(days) {
  return days.map(day => `${oneLine(day.place)} | ${oneLine(day.detail)}`).join('\n');
}

function ProgramEditor({stops,photoBusy}) {
  const [days, setDays] = useState(() => stops.length
    ? stops.map((stop, index) => ({key: index, place: stop.place, detail: stop.detail}))
    : [{key: 0, place: '', detail: ''}]);
  const nextKey = useRef(Math.max(1, stops.length));
  const program = serializeProgram(days);
  const tooLong = program.length > MAX_PROGRAM_LENGTH;

  function updateDay(key, field, value) {
    setDays(current => current.map(day => day.key === key ? {...day, [field]: value} : day));
  }
  function addDay() {
    const key = nextKey.current++;
    setDays(current => current.length < MAX_DAYS ? [...current, {key, place: '', detail: ''}] : current);
  }
  function removeDay(key) {
    setDays(current => current.length > 1 ? current.filter(day => day.key !== key) : current);
  }

  return <>
    <section className="programEditor" aria-label="Программа по дням">
      <div className="programHeading">
        <h3>Программа по дням</h3>
        <small>{days.length} / {MAX_DAYS} дней</small>
      </div>
      <p className="hint">Заполните место и описание каждого дня. Нумерация обновляется автоматически.</p>
      <div className="programDays">
        {days.map((day, index) => <div className="programDay" key={day.key}>
          <div className="programDayHeading">
            <strong>День {index + 1}</strong>
            <button type="button" className="secondary compact programRemove"
              disabled={days.length === 1} aria-label={`Удалить день ${index + 1}`}
              onClick={() => removeDay(day.key)}>Удалить</button>
          </div>
          <label>Место
            <input value={day.place} onChange={event => updateDay(day.key, 'place', event.target.value)}
              placeholder="Например, Домбай" minLength={2} maxLength={120}
              pattern={String.raw`[^\|]+`} title="Название места не должно содержать символ |."
              required/>
          </label>
          <label>Описание дня
            <textarea value={day.detail} onChange={event => updateDay(day.key, 'detail', event.target.value)}
              placeholder="Экскурсии, прогулки и другие мероприятия" rows={3}
              minLength={3} maxLength={800} required/>
          </label>
        </div>)}
      </div>
      <button type="button" className="secondary programAdd" onClick={addDay}
        disabled={days.length >= MAX_DAYS}>+ Добавить день</button>
      {days.length >= MAX_DAYS && <p className="hint">Достигнут предел: 30 дней.</p>}
      {tooLong && <p className="error" role="alert">Программа слишком длинная. Сократите описания дней до общего объёма 12 000 знаков.</p>}
      <input type="hidden" name="program" value={program}/>
    </section>
    <button disabled={tooLong||photoBusy}>Сохранить маршрут</button>
  </>;
}
