CREATE TABLE roles (
  code text PRIMARY KEY, label text UNIQUE NOT NULL
);
CREATE TABLE users (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 100),
  email text UNIQUE NOT NULL CHECK (email=lower(email)),
  password_hash text NOT NULL, role_code text NOT NULL REFERENCES roles(code),
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE tours (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text UNIQUE NOT NULL CHECK (length(trim(title)) BETWEEN 3 AND 100),
  region text NOT NULL, summary text NOT NULL, image text NOT NULL,
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE stops (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tour_id integer NOT NULL REFERENCES tours(id), day_no integer NOT NULL CHECK(day_no>0),
  place text NOT NULL, detail text NOT NULL, UNIQUE(tour_id, day_no)
);
CREATE TABLE departures (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tour_id integer NOT NULL REFERENCES tours(id), starts_on date NOT NULL,
  price integer NOT NULL CHECK(price BETWEEN 1 AND 1000000),
  capacity integer NOT NULL CHECK(capacity BETWEEN 1 AND 80), UNIQUE(tour_id,starts_on)
);
CREATE TABLE requests (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  buyer_id integer NOT NULL REFERENCES users(id), departure_id integer NOT NULL REFERENCES departures(id),
  party_size integer NOT NULL CHECK(party_size BETWEEN 1 AND 80),
  unit_price integer NOT NULL CHECK(unit_price>0),
  status text NOT NULL DEFAULT 'new' CHECK(status IN ('new','confirmed','rejected','cancelled')),
  note text NOT NULL DEFAULT '' CHECK(length(note)<=500), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_log (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id integer REFERENCES users(id),
  action text NOT NULL, detail text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE session (
  sid text PRIMARY KEY, data jsonb NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX session_expiry ON session(expires_at);
CREATE INDEX requests_departure_status ON requests(departure_id,status);
CREATE INDEX requests_buyer ON requests(buyer_id);
CREATE VIEW departure_places AS
 SELECT d.*, (d.capacity-COALESCE(SUM(r.party_size) FILTER(WHERE r.status='confirmed'),0))::int AS available
 FROM departures d LEFT JOIN requests r ON r.departure_id=d.id GROUP BY d.id;
CREATE VIEW sales_report AS
 SELECT t.id AS tour_id,t.title,d.starts_on,d.id AS departure_id,
 count(r.id)::int AS requests,COALESCE(sum(r.party_size),0)::int AS people,
 COALESCE(sum(r.party_size::bigint*r.unit_price),0)::bigint AS amount
 FROM departures d JOIN tours t ON t.id=d.tour_id
 LEFT JOIN requests r ON r.departure_id=d.id AND r.status='confirmed'
 GROUP BY t.id,d.id;
CREATE FUNCTION log_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO audit_log(actor_id,action,detail) VALUES
 (COALESCE(NULLIF(current_setting('trek.actor',true),'')::int,NEW.buyer_id),
 CASE WHEN TG_OP='INSERT' THEN 'Подача заявки' ELSE 'Статус заявки' END,
 '#'||NEW.id||' → '||NEW.status);
 RETURN NEW;
END $$;
CREATE TRIGGER request_log AFTER INSERT OR UPDATE OF status ON requests
 FOR EACH ROW EXECUTE FUNCTION log_request();
CREATE PROCEDURE decide_request(req integer, target text) LANGUAGE plpgsql AS $$
DECLARE item requests%ROWTYPE; trip departures%ROWTYPE; taken integer;
BEGIN
 SELECT * INTO item FROM requests WHERE id=req FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Заявка не найдена' USING ERRCODE='P0404'; END IF;
 IF item.status<>'new' OR target NOT IN ('confirmed','rejected') THEN
  RAISE EXCEPTION 'Заявка уже обработана или выбран неверный статус' USING ERRCODE='P0409';
 END IF;
 SELECT * INTO trip FROM departures WHERE id=item.departure_id FOR UPDATE;
 IF target='confirmed' THEN
  IF trip.starts_on<CURRENT_DATE OR NOT EXISTS(SELECT 1 FROM tours WHERE id=trip.tour_id AND active) THEN
   RAISE EXCEPTION 'Выезд закрыт для подтверждения' USING ERRCODE='P0409';
  END IF;
  SELECT COALESCE(sum(party_size),0) INTO taken FROM requests WHERE departure_id=trip.id AND status='confirmed';
  IF taken+item.party_size>trip.capacity THEN RAISE EXCEPTION 'Недостаточно свободных мест' USING ERRCODE='P0409'; END IF;
 END IF;
 UPDATE requests SET status=target WHERE id=req;
END $$;

CREATE TABLE tour_images (
  image_key text PRIMARY KEY,
  content bytea NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 2097152)
);
