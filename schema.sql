-- PG Rent Manager schema (all objects prefixed pg_ so they never clash with other apps in this project).
-- Safe to re-run: it first removes any earlier/partial pg_ objects. Run the WHOLE file in Supabase > SQL Editor.
drop view if exists pg_invoices_v,pg_beds_v;
drop table if exists pg_deposits,pg_payments,pg_invoices,pg_bookings,pg_tenants,pg_beds,pg_rooms cascade;
drop function if exists pg_add_room(text,int,int,numeric);
drop function if exists pg_check_in(text,text,text,uuid,date,numeric,numeric);
drop function if exists pg_check_out(uuid,date,numeric);
drop function if exists pg_generate_invoices(date);
drop function if exists pg_chk_pay();
create table pg_rooms(id uuid primary key default gen_random_uuid(),owner_id uuid not null default auth.uid() references auth.users on delete cascade,
 room_number text not null check(length(room_number) between 1 and 20),floor int not null default 0,unique(owner_id,room_number));
create table pg_beds(id uuid primary key default gen_random_uuid(),owner_id uuid not null default auth.uid() references auth.users on delete cascade,
 room_id uuid not null references pg_rooms on delete cascade,bed_no text not null,rent numeric(10,2) not null check(rent>=0),unique(room_id,bed_no));
create table pg_tenants(id uuid primary key default gen_random_uuid(),owner_id uuid not null default auth.uid() references auth.users on delete cascade,
 name text not null check(length(name) between 1 and 100),phone text not null check(phone ~ '^[0-9+ -]{7,15}$'),address text,unique(owner_id,phone));
create table pg_bookings(id uuid primary key default gen_random_uuid(),owner_id uuid not null default auth.uid() references auth.users on delete cascade,
 tenant_id uuid not null references pg_tenants,bed_id uuid not null references pg_beds on delete restrict,checkin_date date not null,checkout_date date,
 rent numeric(10,2) not null check(rent>=0),status text not null default 'active' check(status in('active','closed')),
 check(checkout_date is null or checkout_date>=checkin_date));
-- THE double-booking guard: enforced by the database, not the UI.
create unique index pg_one_active_per_bed on pg_bookings(bed_id) where status='active';
create unique index pg_one_active_per_tenant on pg_bookings(tenant_id) where status='active';
create table pg_invoices(id uuid primary key default gen_random_uuid(),owner_id uuid not null default auth.uid() references auth.users on delete cascade,
 booking_id uuid not null references pg_bookings,month date not null check(month=date_trunc('month',month)::date),due_date date not null,
 amount_due numeric(10,2) not null check(amount_due>=0),unique(booking_id,month));
create table pg_payments(id uuid primary key default gen_random_uuid(),owner_id uuid not null default auth.uid() references auth.users on delete cascade,
 invoice_id uuid not null references pg_invoices,amount numeric(10,2) not null check(amount>0),paid_on date not null default current_date,created_at timestamptz default now());
create table pg_deposits(id uuid primary key default gen_random_uuid(),owner_id uuid not null default auth.uid() references auth.users on delete cascade,
 booking_id uuid not null unique references pg_bookings,amount numeric(10,2) not null check(amount>=0),dues_adjusted numeric(10,2) default 0,
 deductions numeric(10,2) default 0 check(deductions>=0),refund numeric(10,2) default 0,status text not null default 'held' check(status in('held','settled')),settled_on date);

create view pg_beds_v with(security_invoker=true) as
select b.id,b.room_id,r.room_number,r.floor,b.bed_no,b.rent,bk.id booking_id,t.name tenant,(bk.id is not null) occupied
from pg_beds b join pg_rooms r on r.id=b.room_id left join pg_bookings bk on bk.bed_id=b.id and bk.status='active' left join pg_tenants t on t.id=bk.tenant_id;

create view pg_invoices_v with(security_invoker=true) as
select i.id,i.booking_id,i.month,i.due_date,i.amount_due,coalesce(sum(p.amount),0) paid,i.amount_due-coalesce(sum(p.amount),0) pending,
 t.name tenant,t.phone,r.room_number,bd.bed_no,
 case when i.amount_due-coalesce(sum(p.amount),0)<=0 then 'Paid' when i.due_date<current_date then 'Overdue'
 when coalesce(sum(p.amount),0)>0 then 'Partial' else 'Pending' end status
from pg_invoices i join pg_bookings bk on bk.id=i.booking_id join pg_tenants t on t.id=bk.tenant_id join pg_beds bd on bd.id=bk.bed_id
join pg_rooms r on r.id=bd.room_id left join pg_payments p on p.invoice_id=i.id group by i.id,t.name,t.phone,r.room_number,bd.bed_no;

-- Row Level Security: every row belongs to one owner. Payments/pg_invoices have no update/delete policy => history is immutable.
do $$ declare t text; begin
 foreach t in array array['pg_rooms','pg_beds','pg_tenants','pg_bookings','pg_invoices','pg_payments','pg_deposits'] loop
  execute format('alter table %I enable row level security',t);
  execute format('create policy own_sel on %I for select to authenticated using(owner_id=auth.uid())',t);
  execute format('create policy own_ins on %I for insert to authenticated with check(owner_id=auth.uid())',t);
  execute format('revoke all on %I from anon',t);
 end loop;
 foreach t in array array['pg_rooms','pg_beds','pg_tenants','pg_bookings','pg_deposits'] loop
  execute format('create policy own_upd on %I for update to authenticated using(owner_id=auth.uid()) with check(owner_id=auth.uid())',t);
 end loop;
 foreach t in array array['pg_rooms','pg_beds'] loop
  execute format('create policy own_del on %I for delete to authenticated using(owner_id=auth.uid())',t);
 end loop;
end $$;
revoke all on pg_beds_v,pg_invoices_v from anon;

create function pg_add_room(p_no text,p_floor int,p_beds int,p_rent numeric) returns uuid language plpgsql as $$
declare r uuid; begin
 if p_beds not between 1 and 20 then raise exception 'Beds must be 1-20'; end if;
 insert into pg_rooms(room_number,floor) values(trim(p_no),p_floor) returning id into r;
 for i in 1..p_beds loop insert into pg_beds(room_id,bed_no,rent) values(r,'B'||i,p_rent); end loop; return r;
exception when unique_violation then raise exception 'Room % already exists',p_no; end $$;

create function pg_check_in(p_name text,p_phone text,p_address text,p_bed uuid,p_date date,p_rent numeric,p_deposit numeric) returns uuid language plpgsql as $$
declare t uuid; b uuid; begin
 perform 1 from pg_beds where id=p_bed for update; -- RLS hides other owners' pg_beds
 if not found then raise exception 'Bed not found'; end if;
 select id into t from pg_tenants where phone=trim(p_phone);
 if t is null then insert into pg_tenants(name,phone,address) values(trim(p_name),trim(p_phone),p_address) returning id into t; end if;
 insert into pg_bookings(tenant_id,bed_id,checkin_date,rent) values(t,p_bed,p_date,p_rent) returning id into b;
 insert into pg_deposits(booking_id,amount) values(b,p_deposit); return b;
exception when unique_violation then raise exception 'Bed is occupied, or this tenant already has an active booking'; end $$;

create function pg_check_out(p_booking uuid,p_date date,p_deduct numeric) returns numeric language plpgsql as $$
declare dues numeric; dep numeric; ref numeric; ci date; begin
 select checkin_date into ci from pg_bookings where id=p_booking and status='active' for update;
 if not found then raise exception 'No active booking'; end if;
 if p_date<ci then raise exception 'Check-out is before check-in'; end if;
 select coalesce(sum(pending),0) into dues from pg_invoices_v where booking_id=p_booking and pending>0;
 select amount into dep from pg_deposits where booking_id=p_booking;
 ref:=greatest(0,dep-dues-coalesce(p_deduct,0));
 update pg_bookings set status='closed',checkout_date=p_date where id=p_booking;
 update pg_deposits set dues_adjusted=dues,deductions=coalesce(p_deduct,0),refund=ref,status='settled',settled_on=p_date where booking_id=p_booking;
 return ref; end $$;

create function pg_generate_invoices(p_month date) returns int language plpgsql as $$
declare n int; m date:=date_trunc('month',p_month)::date; begin
 insert into pg_invoices(booking_id,month,due_date,amount_due)
 select id,m,m+4,rent from pg_bookings where status='active' and checkin_date<=(m+interval '1 month - 1 day')::date
 on conflict(booking_id,month) do nothing;
 get diagnostics n=row_count; return n; end $$;

create function pg_chk_pay() returns trigger language plpgsql as $$
declare pend numeric; begin
 select pending into pend from pg_invoices_v where id=new.invoice_id;
 if pend is null then raise exception 'Invoice not found'; end if;
 if new.amount>pend then raise exception 'Payment exceeds pending amount (%)',pend; end if; return new; end $$;
create trigger pay_guard before insert on pg_payments for each row execute function pg_chk_pay();

-- Explicit grants (new Supabase projects do not auto-grant). RLS still limits every row to its owner.
grant usage on schema public to authenticated;
grant select,insert,update,delete on pg_rooms,pg_beds,pg_tenants,pg_bookings,pg_deposits to authenticated;
grant select,insert on pg_invoices,pg_payments to authenticated;
grant select on pg_beds_v,pg_invoices_v to authenticated;
grant execute on function pg_add_room(text,int,int,numeric),pg_check_in(text,text,text,uuid,date,numeric,numeric),pg_check_out(uuid,date,numeric),pg_generate_invoices(date) to authenticated;

notify pgrst, 'reload schema';
