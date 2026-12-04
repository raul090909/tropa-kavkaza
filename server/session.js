const session=require('express-session');
class PgSessionStore extends session.Store {
  constructor(pool) {super();this.pool=pool;}
  get(sid,done) {
    this.pool.query('SELECT data FROM session WHERE sid=$1 AND expires_at>now()',[sid])
      .then(r=>done(null,r.rows[0]?.data??null),done);
  }
  set(sid,data,done) {
    const until=data.cookie.expires || new Date(Date.now()+4*3600000);
    this.pool.query('INSERT INTO session(sid,data,expires_at) VALUES($1,$2,$3) ON CONFLICT(sid) DO UPDATE SET data=excluded.data,expires_at=excluded.expires_at',[sid,data,until])
      .then(()=>done?.(),done);
  }
  destroy(sid,done) {this.pool.query('DELETE FROM session WHERE sid=$1',[sid]).then(()=>done?.(),done);}
}
module.exports=PgSessionStore;
