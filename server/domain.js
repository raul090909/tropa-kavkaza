class DomainError extends Error {
  constructor(message,status=400) {super(message);this.status=status;}
}
class ValidationError extends DomainError {}
class CapacityError extends DomainError {
  constructor(message) {super(message,409);}
}
function stringField(value,label,min,max) {
  const s=typeof value==='string'?value.trim():'';
  if (s.length<min || s.length>max) throw new ValidationError(label+' — от '+min+' до '+max+' знаков.');
  return s;
}
function integer(value,label,min,max) {
  const s=String(value??'');
  if (!/^\d+$/.test(s) || Number(s)<min || Number(s)>max) throw new ValidationError('Проверьте поле «'+label+'» ('+min+'–'+max+').');
  return Number(s);
}
const idOf=v=>integer(v,'идентификатор',1,2147483647);
async function transaction(pool,actor,fn) {
  const db=await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query("SELECT set_config('trek.actor',$1,true)",[String(actor)]);
    const result=await fn(db);
    await db.query('COMMIT');return result;
  } catch (error) {await db.query('ROLLBACK');throw error;}
  finally {db.release();}
}
class BookingService {
  constructor(db) {this.db=db;}
  async create(buyer,departure,party,note) {
    return transaction(this.db,buyer,async db=>{
      const {rows:[trip]}=await db.query('SELECT d.* FROM departures d JOIN tours t ON t.id=d.tour_id WHERE d.id=$1 AND t.active AND d.starts_on>=CURRENT_DATE FOR SHARE OF d,t',[departure]);
      if (!trip) throw new DomainError('Этот выезд закрыт.',409);
      const {rows:[seats]}=await db.query('SELECT available FROM departure_places WHERE id=$1',[departure]);
      if (party>seats.available) throw new CapacityError('На выезде недостаточно мест для вашей группы.');
      return (await db.query('INSERT INTO requests(buyer_id,departure_id,party_size,unit_price,note) VALUES($1,$2,$3,$4,$5) RETURNING id',[buyer,departure,party,trip.price,note])).rows[0].id;
    });
  }
  async cancel(buyer,id) {
    return transaction(this.db,buyer,async db=>{
      const res=await db.query("UPDATE requests r SET status='cancelled' FROM departures d WHERE r.id=$1 AND r.buyer_id=$2 AND r.status IN ('new','confirmed') AND d.id=r.departure_id AND d.starts_on>=CURRENT_DATE RETURNING r.id",[id,buyer]);
      if (!res.rowCount) throw new DomainError('Эту заявку нельзя отменить.',409);
    });
  }
  async decide(actor,id,status) {
    if (!['confirmed','rejected'].includes(status)) throw new ValidationError('Выберите допустимое решение.');
    try {await transaction(this.db,actor,db=>db.query('CALL decide_request($1,$2)',[id,status]));}
    catch (e) {
      if (e.code==='P0409') throw new CapacityError(e.message);
      if (e.code==='P0404') throw new DomainError(e.message,404);
      throw e;
    }
  }
}
module.exports={DomainError,ValidationError,CapacityError,stringField,integer,idOf,transaction,BookingService};
