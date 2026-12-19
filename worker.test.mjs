import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleRequest} from '../worker/index.mjs';

const date=new Date(Date.now()+86400000*60).toISOString().slice(0,10);
const flight={price:300,total_duration:180,flights:[{airline:'Fictional Airlines',flight_number:'FA123',departure_airport:{time:date+' 08:00'},arrival_airport:{time:date+' 11:00'}}]};
const slices=[{origin:{iata_code:'BOS'},destination:{iata_code:'JFK'},duration:'PT1H',segments:[{departing_at:date+'T08:00:00',arriving_at:date+'T09:00:00'}]}];
const offer={id:'off_test1',live_mode:false,total_amount:'123.00',total_currency:'USD',owner:{name:'Fictional Airlines'},slices,passengers:[{id:'pas_a',type:'adult'}]};
const passenger={id:'pas_a',given_name:'Test',family_name:'Person',born_on:'2000-01-01',title:'mr',gender:'m',email:'fictional@example.com'};
const order={...offer,id:'ord_test1',booking_reference:'FAKE1',passengers:[passenger]};
const query={origin:'BOS',destination:'JFK',depart_date:date,passengers:1};
const trip={origin_text:'BOS',destination_city:'Paris',date_start:date,passengers:1,budget_usd:500,budget_is_per_person:null};
function fixture(){
  const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8'));
  const DB={prepare(sql){return {bind(...args){return {async first(){return db.prepare(sql).get(...args)??null;},async run(){return db.prepare(sql).run(...args);}};}};}};
  const env={DB,ENABLE_PROVIDER_REQUESTS:'true',SERPAPI_KEY:'fake',OPENAI_API_KEY:'fake',OPENAI_MODEL:'fixture',DUFFEL_ACCESS_TOKEN:'duffel_test_fake'};
  const calls=[];
  async function fake(url,opts){
    calls.push({url,opts});
    const u=new URL(url);
    if(u.hostname==='serpapi.com')return Response.json({best_flights:[flight]});
    if(u.hostname==='api.openai.com')return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify({message:'Ready',state:{...trip,budget_is_per_person:true},ready_to_search:true,missing_fields:[]})}]}]});
    if(u.pathname.includes('/offers/'))return Response.json({data:offer});
    if(u.pathname.includes('/offer_requests'))return Response.json({data:{live_mode:false,offers:[offer]}});
    if(u.pathname==='/air/orders'||u.pathname==='/air/orders/ord_test1')return Response.json({data:order});
    throw Error('Unexpected fixture route');
  }
  const request=async(path,body,headers={},method)=>{const r=await handleRequest(new Request('https://travel.nocbridge.com/api/v1/'+path,{method:method||(!body?'GET':'POST'),headers:{...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})}),env,fake);return {status:r.status,data:await r.json()};};
  return {db,env,calls,request};
}
test('default-off sample deployment makes no provider requests',async()=>{
 const f=fixture();f.env.ENABLE_PROVIDER_REQUESTS='false';
 const h=await f.request('health');assert.equal(h.data.provider_requests_enabled,false);
 assert.equal((await f.request('flights/search',query)).status,503);
 assert.equal(f.calls.length,0);
});
test('invalid dates, same airport, multi-city and cross-origin rejected before fetch',async()=>{
 const f=fixture();
 for(const p of [{...query,depart_date:'2026-02-30'},{...query,destination:'BOS'},{...query,trip_type:'multi'}])assert.equal((await f.request('flights/search',p)).status,400);
 assert.equal((await f.request('flights/search',query,{Origin:'https://elsewhere.example'})).status,403);
 assert.equal(f.calls.length,0);
});
test('round-trip returns normalized provider results and passes return date',async()=>{
 const f=fixture();const r=await f.request('flights/search',{...query,trip_type:'roundtrip',return_date:date});assert.equal(r.status,200);
 assert.equal(r.data.flights[0].price,300);assert.equal(new URL(f.calls[0].url).searchParams.get('return_date'),date);
});
test('daily cap is shared and blocks further provider calls',async()=>{
 const f=fixture();f.env.SERP_DAILY_LIMIT='1';
 assert.equal((await f.request('flights/search',query)).status,200);
 assert.equal((await f.request('flights/search',query)).status,429);assert.equal(f.calls.length,1);
});
test('AI does not assume budget scope from yes',async()=>{
 const f=fixture();const r=await f.request('ai/chat',{message:'yes',state:trip});
 assert.equal(r.status,200);assert.equal(r.data.ready_to_search,false);assert.equal(r.data.state.budget_is_per_person,null);
 assert.equal((await f.request('ai/search',{state:trip})).status,400);
});
test('AI search bounded known destination and explicit group-price caution',async()=>{
 const f=fixture();const r=await f.request('ai/search',{state:{...trip,budget_is_per_person:true,passengers:2}});
 assert.equal(r.status,200);assert.equal(r.data.flights.length,2);assert.match(r.data.budget_note,/not enforced/);assert.equal(f.calls.length,2);
});
test('live Duffel tokens are refused before any outbound request',async()=>{
 const f=fixture();f.env.DUFFEL_ACCESS_TOKEN='duffel_live_fake';
 assert.equal((await f.request('duffel/search',query)).status,503);assert.equal(f.calls.length,0);
});
test('test booking persists minimal summary, token only once, prevents duplicate and protects reads',async()=>{
 const f=fixture();const search=await f.request('duffel/search',query);assert.equal(search.data.flights[0].bookable,true);
 const r=await f.request('duffel/orders/test',{offer_id:offer.id,passengers:[passenger]});assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.data.test_mode,true);
 const stored=f.db.prepare('SELECT * FROM bookings').get();assert.notEqual(stored.token_hash,r.data.manage_token);assert.doesNotMatch(JSON.stringify(stored),/fictional@example.com|given_name|born_on/);
 const path='bookings/'+r.data.booking_id;assert.equal((await f.request(path+'?manage_token='+r.data.manage_token)).status,404);
 assert.equal((await f.request(path,null,{'X-Booking-Token':'a'.repeat(64)})).status,404);
 const read=await f.request(path,null,{'X-Booking-Token':r.data.manage_token});assert.equal(read.status,200);assert.equal(read.data.booking.booking_reference,'FAKE1');assert.ok(!('token_hash' in read.data.booking));
 const refresh=await f.request(path+'/refresh',null,{'X-Booking-Token':r.data.manage_token},'POST');assert.equal(refresh.status,200);
 assert.equal((await f.request('duffel/orders/test',{offer_id:offer.id,passengers:[passenger]})).status,409);
 assert.equal(f.calls.filter(c=>new URL(c.url).pathname==='/air/orders').length,1);
 assert.equal((await f.request('duffel/orders/ord_test1')).status,410);
});
test('passenger mismatch does not create order',async()=>{
 const f=fixture();const r=await f.request('duffel/orders/test',{offer_id:offer.id,passengers:[{...passenger,id:'pas_wrong'}]});assert.equal(r.status,400);assert.equal(f.calls.length,1);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM bookings').get().n,0);
});
