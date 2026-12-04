const cfg=window.APP_CONFIG,db=supabase.createClient(cfg.url,cfg.key);
const $=s=>document.querySelector(s),sum=(a,k)=>a.reduce((s,x)=>s+ +x[k],0);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const inr=n=>'₹'+Number(n||0).toLocaleString('en-IN'),today=()=>new Date().toISOString().slice(0,10);
const mStart=(d=new Date())=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-01`;
const N=['dash','rooms','checkin','tenants','rent','deposits','reports'];
const L={dash:'Dashboard',rooms:'Rooms & beds',checkin:'Check-in',tenants:'Tenants',rent:'Rent dues',deposits:'Deposits',reports:'Vacancy report'};
let rentMonth=mStart(),tm;
function toast(m,bad){const t=$('#toast');t.textContent=m;t.className=bad?'bad':'';t.style.display='block';clearTimeout(tm);tm=setTimeout(()=>t.style.display='none',4500)}
async function run(p){const{data,error}=await p;if(error){toast(error.message,true);throw error}return data}
const badge=s=>`<span class="b ${esc(s).toLowerCase()}">${esc(s)}</span>`;
const tbl=(h,r)=>r.length?`<div class="tw"><table><thead><tr>${h.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${r.map(x=>`<tr>${x.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:'<p class="mut">Nothing here yet.</p>';
const stat=(l,v)=>`<div class="stat"><b>${v}</b>${l}</div>`;
const fld=(l,n,t='text',x='')=>`<label>${l}<input name="${n}" type="${t}" ${x}></label>`;

const V={
async dash(){const[rooms,beds,inv]=await Promise.all([run(db.from('pg_rooms').select('id')),run(db.from('pg_beds_v').select('occupied')),run(db.from('pg_invoices_v').select('*').gt('pending',0).order('due_date'))]);
 const occ=beds.filter(b=>b.occupied).length,pct=beds.length?Math.round(occ/beds.length*100):0,over=inv.filter(i=>i.status==='Overdue');
 return `<div class="stats">${stat('Rooms',rooms.length)}${stat('Occupied beds',occ)}${stat('Vacant beds',beds.length-occ)}${stat('Pending rent',inr(sum(inv,'pending')))}${stat('Overdue invoices',over.length)}</div>
 <p>Occupancy ${pct}%<progress max="100" value="${pct}"></progress></p><h2>Overdue rent</h2>${rentTable(over)}`},
async rooms(){const beds=await run(db.from('pg_beds_v').select('*').order('room_number').order('bed_no'));const g={};beds.forEach(b=>(g[b.room_id]??={n:b.room_number,f:b.floor,b:[]}).b.push(b));
 const rr=await run(db.from('pg_rooms').select('id,room_number,floor').order('room_number'));
 return `<form data-form="addroom" class="card"><h2>Add room with beds</h2>${fld('Room number','no','text','required maxlength=20')}${fld('Floor','floor','number','value=0 required')}${fld('Number of beds (1-20)','beds','number','min=1 max=20 value=4 required')}${fld('Rent per bed (₹)','rent','number','min=0 step=0.01 required')}<div class="row"><button>Add room</button></div></form>
 <h2>All beds</h2>${tbl(['Room','Floor','Bed','Rent','Status','Tenant',''],rr.flatMap(r=>(g[r.id]?.b||[]).map((b,i)=>[esc(r.room_number),esc(r.floor),esc(b.bed_no),inr(b.rent),badge(b.occupied?'Occupied':'Vacant'),esc(b.tenant||'—'),i?'':`<button class="sm danger" data-act="delroom" data-id="${esc(r.id)}">Delete room</button>`])))}`},
async checkin(){const b=(await run(db.from('pg_beds_v').select('*').eq('occupied',false).order('room_number').order('bed_no')));
 if(!b.length)return '<p class="mut">No vacant beds. Add rooms first, or check someone out.</p>';
 return `<form data-form="checkin" class="card">${fld('Tenant name','name','text','required maxlength=100')}${fld('Mobile number','phone','tel','required pattern="[0-9+ -]{7,15}"')}${fld('Address','address')}
 <label>Vacant bed<select name="bed" required>${b.map(x=>`<option value="${esc(x.id)}" data-rent="${esc(x.rent)}">Room ${esc(x.room_number)} / ${esc(x.bed_no)} (${inr(x.rent)})</option>`).join('')}</select></label>
 ${fld('Joining date','date','date',`value=${today()} required`)}${fld('Monthly rent (₹)','rent','number',`min=0 step=0.01 required value=${esc(b[0].rent)}`)}${fld('Security deposit (₹)','deposit','number','min=0 step=0.01 required value=0')}<div class="row"><button>Check in</button></div></form>`},
async tenants(){const d=await run(db.from('pg_bookings').select('id,status,checkin_date,checkout_date,rent,tenants:pg_tenants(name,phone),beds:pg_beds(bed_no,rooms:pg_rooms(room_number))').order('status').order('checkin_date',{ascending:false}));
 return `<label>Search by name or phone<input id="q" placeholder="Type to filter"></label>`+tbl(['Name','Phone','Room/Bed','Joined','Left','Rent','Status',''],d.map(x=>[esc(x.tenants.name),esc(x.tenants.phone),`${esc(x.beds.rooms.room_number)}/${esc(x.beds.bed_no)}`,esc(x.checkin_date),esc(x.checkout_date||'—'),inr(x.rent),badge(x.status==='active'?'Active':'Closed'),x.status==='active'?`<button class="sm" data-act="co" data-id="${esc(x.id)}">Check out</button>`:'']))},
async rent(){const[inv,pay]=await Promise.all([run(db.from('pg_invoices_v').select('*').eq('month',rentMonth).order('room_number')),run(db.from('pg_payments').select('amount,paid_on,invoices:pg_invoices(month,bookings:pg_bookings(tenants:pg_tenants(name)))').order('paid_on',{ascending:false}).limit(50))]);
 return `<form data-form="genmonth" class="row">${fld('Month','month','month',`value=${rentMonth.slice(0,7)} required`)}<button>Show / generate dues</button></form>
 <div class="stats">${stat('Billed',inr(sum(inv,'amount_due')))}${stat('Collected',inr(sum(inv,'paid')))}${stat('Pending',inr(sum(inv,'pending')))}</div>${rentTable(inv,true)}
 <h2>Payment history (latest 50)</h2>${tbl(['Date','Tenant','For month','Amount'],pay.map(p=>[esc(p.paid_on),esc(p.invoices.bookings.tenants.name),esc(p.invoices.month.slice(0,7)),inr(p.amount)]))}`},
async deposits(){const d=await run(db.from('pg_deposits').select('*,bookings:pg_bookings(tenants:pg_tenants(name),beds:pg_beds(bed_no,rooms:pg_rooms(room_number)))').order('status'));
 return tbl(['Tenant','Room/Bed','Deposit','Unpaid rent adj.','Deductions','Refund','Status'],d.map(x=>[esc(x.bookings.tenants.name),`${esc(x.bookings.beds.rooms.room_number)}/${esc(x.bookings.beds.bed_no)}`,inr(x.amount),inr(x.dues_adjusted),inr(x.deductions),inr(x.refund),badge(x.status==='held'?'Held':'Settled')]))},
async reports(){const b=await run(db.from('pg_beds_v').select('room_number,occupied').order('room_number'));const g={};b.forEach(x=>{const r=g[x.room_number]??={t:0,o:0};r.t++;if(x.occupied)r.o++});
 const o=b.filter(x=>x.occupied).length;
 return `<div class="stats">${stat('Total beds',b.length)}${stat('Occupied',o)}${stat('Vacant',b.length-o)}${stat('Occupancy',(b.length?Math.round(o/b.length*100):0)+'%')}</div>
 ${tbl(['Room','Beds','Occupied','Vacant'],Object.entries(g).map(([k,v])=>[esc(k),v.t,v.o,v.t-v.o?`<b>${v.t-v.o}</b>`:0]))}
 <div class="row"><button data-act="csv">Download all rent dues (CSV)</button></div>`}};
function rentTable(inv,pay){return tbl(['Tenant','Room/Bed','Month','Due date','Amount','Paid','Pending','Status',pay?'Record payment':''].filter((_,i)=>pay||i<8),inv.map(i=>[esc(i.tenant),`${esc(i.room_number)}/${esc(i.bed_no)}`,esc(String(i.month).slice(0,7)),esc(i.due_date),inr(i.amount_due),inr(i.paid),inr(i.pending),badge(i.status),...(pay?[+i.pending>0?`<form data-form="pay" class="inl"><input type="hidden" name="id" value="${esc(i.id)}"><input name="amount" type="number" step="0.01" min="0.01" max="${esc(i.pending)}" value="${esc(i.pending)}" required aria-label="Amount"><input name="date" type="date" value="${today()}" required aria-label="Payment date"><button class="sm">Pay</button></form>`:'']:[])]))}

const F={
async login(f){const{error}=await db.auth.signInWithPassword({email:f.email,password:f.password});if(error)return toast(error.message,true)},
async addroom(f){await run(db.rpc('pg_add_room',{p_no:f.no,p_floor:+f.floor,p_beds:+f.beds,p_rent:+f.rent}));toast('Room added')},
async checkin(f){await run(db.rpc('pg_check_in',{p_name:f.name,p_phone:f.phone,p_address:f.address,p_bed:f.bed,p_date:f.date,p_rent:+f.rent,p_deposit:+f.deposit}));toast('Checked in');location.hash='tenants'},
async genmonth(f){rentMonth=f.month+'-01';const n=await run(db.rpc('pg_generate_invoices',{p_month:rentMonth}));toast(n+' new rent dues created')},
async pay(f){await run(db.from('pg_payments').insert({invoice_id:f.id,amount:+f.amount,paid_on:f.date}));toast('Payment recorded')},
async checkout(f){const r=await run(db.rpc('pg_check_out',{p_booking:f.id,p_date:f.date,p_deduct:+f.ded}));$('#co').close();toast('Checked out. Refund '+inr(r))}};
document.addEventListener('submit',async e=>{const n=e.target.dataset.form;if(!n)return;e.preventDefault();const b=e.target.querySelector('button');b&&(b.disabled=true);
 try{await F[n](Object.fromEntries(new FormData(e.target)));if(n!=='login')go()}catch(x){}finally{b&&(b.disabled=false)}});
document.addEventListener('change',e=>{if(e.target.name==='bed'){const r=e.target.selectedOptions[0].dataset.rent;e.target.form.rent.value=r}});
document.addEventListener('input',e=>{if(e.target.id==='q'){const q=e.target.value.toLowerCase();document.querySelectorAll('tbody tr').forEach(r=>r.hidden=!r.textContent.toLowerCase().includes(q))}});
const csvCell=v=>{v=String(v??'');if(/^[=+\-@\t\r]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"'};
document.addEventListener('click',async e=>{const a=e.target.closest('[data-act]');if(!a)return;const id=a.dataset.id;
 if(a.dataset.act==='logout')await db.auth.signOut();
 if(a.dataset.act==='signup'){const f=Object.fromEntries(new FormData(a.form));if(!a.form.reportValidity())return;const{error}=await db.auth.signUp({email:f.email,password:f.password});toast(error?error.message:'Account created. Confirm your email if asked, then log in.',!!error)}
 if(a.dataset.act==='delroom'&&confirm('Delete this room and its empty beds? Rooms with tenant history cannot be deleted.')){await run(db.from('pg_rooms').delete().eq('id',id));toast('Room deleted');go()}
 if(a.dataset.act==='close')$('#co').close();
 if(a.dataset.act==='co'){const[i,d]=await Promise.all([run(db.from('pg_invoices_v').select('pending').eq('booking_id',id).gt('pending',0)),run(db.from('pg_deposits').select('amount').eq('booking_id',id).single())]);const dues=sum(i,'pending');
  $('#co').innerHTML=`<form data-form="checkout"><h2>Check out</h2><input type="hidden" name="id" value="${esc(id)}"><p>Deposit ${inr(d.amount)} − unpaid rent ${inr(dues)} − deductions = refund (never below ₹0).</p>${fld('Check-out date','date','date',`value=${today()} required`)}${fld('Other deductions (₹)','ded','number','min=0 step=0.01 value=0 required')}<div class="row"><button>Settle & check out</button><button type="button" class="ghost" data-act="close">Cancel</button></div></form>`;$('#co').showModal()}
 if(a.dataset.act==='csv'){const d=await run(db.from('pg_invoices_v').select('tenant,phone,room_number,bed_no,month,due_date,amount_due,paid,pending,status').order('month'));const k=Object.keys(d[0]||{});
  const u=URL.createObjectURL(new Blob([[k.join(','),...d.map(r=>k.map(c=>csvCell(r[c])).join(','))].join('\n')],{type:'text/csv'}));const l=document.createElement('a');l.href=u;l.download='rent-dues.csv';l.click();URL.revokeObjectURL(u)}});
async function go(){const cur=N.includes(location.hash.slice(1))?location.hash.slice(1):'dash';
 $('#nav').innerHTML=N.map(n=>`<a href="#${n}" class="${n===cur?'on':''}">${L[n]}</a>`).join('');
 try{$('#v').innerHTML=`<h1>${L[cur]}</h1>`+await V[cur]()}catch(e){$('#v').innerHTML=`<p class="bad">Could not load this page: ${esc(e.message)}. Check config.js and that schema.sql was run.</p>`}}
window.addEventListener('hashchange',go);
db.auth.onAuthStateChange((_,s)=>{$('#auth').hidden=!!s;$('#app').hidden=!s;if(s)go()});
