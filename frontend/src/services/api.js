export class ApiError extends Error {
  constructor(message,status) { super(message); this.status=status; }
}
export async function api(path, {body,csrf,signal}={}) {
  const response=await fetch('/api'+path,{credentials:'same-origin',signal,
    ...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,_csrf:csrf})})});
  const data=await response.json().catch(()=>({message:'Сервер вернул неверный ответ.'}));
  if(!response.ok) throw new ApiError(data.message||'Ошибка запроса.',response.status);
  return data;
}
export const money=n=>Number(n).toLocaleString('ru-RU')+' ₽';
export const date=s=>s?new Date(String(s).slice(0,10)+'T12:00:00Z').toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}):'';
export const statuses={new:'На рассмотрении',confirmed:'Подтверждена',rejected:'Отклонена',cancelled:'Отменена'};
export const homes={buyer:'/cabinet',operator:'/operator',consultant:'/consultant',accountant:'/report',admin:'/admin'};
export const albums={dombay:'Домбай',elbrus:'Приэльбрусье',dagestan:'Дагестан',ossetia:'Северная Осетия'};
