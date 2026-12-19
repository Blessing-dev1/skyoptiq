// Cloudflare Workers runtime: no Python server or external database required.
class APIError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new APIError(status, message); };
const json = (data, status=200) => Response.json(data, {status, headers: {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const text = (v, n=120) => typeof v === 'string' ? v.trim().slice(0,n) : '';
const arr = v => Array.isArray(v) ? v : [];
const code = v => /^[A-Z]{3}$/.test(text(v).toUpperCase()) ? text(v).toUpperCase() : '';
const validId = (v,prefix) => typeof v === 'string' && new RegExp('^'+prefix+'_[A-Za-z0-9_-]{1,100}$').test(v);
const positive = v => (typeof v==='number'||typeof v==='string') && Number.isFinite(Number(v)) && Number(v)>0;
const today = () => new Date().toISOString().slice(0,10);
const validDate = v => typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10)===v;
const integer = (v,min,max) => Number.isInteger(v)&&v>=min&&v<=max;
const testToken = env => typeof env.DUFFEL_ACCESS_TOKEN==='string' && env.DUFFEL_ACCESS_TOKEN.startsWith('duffel_test_');
const enabled = env => env.ENABLE_PROVIDER_REQUESTS==='true';
function validateDates(start,end) {
  if (!validDate(start)||start<today()) fail(400,'Choose a valid upcoming departure date.');
  if (end!=null&&(!validDate(end)||end<start)) fail(400,'Return date must be on or after departure.');
}
const cabins = {economy:'economy',premium:'premium_economy','premium economy':'premium_economy',premium_economy:'premium_economy',business:'business',first:'first','first class':'first'};
function route(p, infer=false) {
  const origin=code(p.origin),destination=code(p.destination),passengers=p.passengers??1;
  const trip=p.trip_type??(infer&&p.return_date?'roundtrip':'oneway');
  if(!origin||!destination||origin===destination) fail(400,'Choose two different valid airport codes.');
  if(!integer(passengers,1,9)) fail(400,'Choose 1–9 adult passengers.');
  if(!['oneway','roundtrip'].includes(trip)) fail(400,'Only one-way and round-trip searches are supported.');
  if(trip==='roundtrip'&&!p.return_date) fail(400,'Return date is required.');
  const end=trip==='roundtrip'?p.return_date:null;
  validateDates(p.depart_date,end);
  const cabin=cabins[text(p.cabin??'economy').toLowerCase()];
  if(!cabin) fail(400,'Choose a valid cabin class.');
  return {origin,destination,passengers,depart_date:p.depart_date,return_date:end,cabin};
}
async function body(req) {
  if(!req.headers.get('content-type')?.includes('application/json')) fail(415,'Expected JSON.');
  const reader=req.body?.getReader(); if(!reader) fail(400,'Expected JSON body.');
  const chunks=[];let size=0;
  while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>32768){await reader.cancel();fail(413,'Request too large.');}chunks.push(value);}
  const bytes=new Uint8Array(size);let pos=0;for(const c of chunks){bytes.set(c,pos);pos+=c.length;}
  let data;try{data=JSON.parse(new TextDecoder().decode(bytes));}catch{fail(400,'Invalid JSON.');}
  if(!data||Array.isArray(data)||typeof data!=='object')fail(400,'Expected JSON object.');
  return data;
}
function guard(env,kind){
  if(!enabled(env))fail(503,'Live provider requests are disabled. Try the fictional sample flights.');
  if(!env.DB)fail(503,'D1 database is not configured.');
  if(kind==='SERP'&&!env.SERPAPI_KEY)fail(503,'Flight search provider is not configured.');
  if(kind==='AI'&&(!env.OPENAI_API_KEY||!env.OPENAI_MODEL))fail(503,'AI travel assistant is not configured.');
  if(kind==='DUFFEL'&&!testToken(env))fail(503,'A Duffel test-mode token is required.');
}
async function limit(env,kind){
  guard(env,kind);
  const defaults={SERP:20,AI:15,DUFFEL:15};
  const value=Number(env[kind+'_DAILY_LIMIT']??defaults[kind]);
  const cap=integer(value,0,1000)?value:defaults[kind];
  if(cap===0)fail(429,'Provider request allowance is disabled.');
  const result=await env.DB.prepare("INSERT INTO quotas(name,bucket,used) VALUES(?,?,1) ON CONFLICT(name) DO UPDATE SET used=CASE WHEN quotas.bucket=excluded.bucket THEN quotas.used+1 ELSE 1 END,bucket=excluded.bucket WHERE quotas.bucket<>excluded.bucket OR quotas.used<? RETURNING used").bind(kind,today(),cap).first();
  if(!result)fail(429,'Daily provider request allowance reached. Try sample flights or return tomorrow.');
}
async function provider(env,kind,fetcher,url,options={},timeout=25000){
  await limit(env,kind);
  let response;
  try{response=await fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(timeout)});}catch{fail(502,'Provider connection failed or timed out.');}
  if(!response.ok){await response.body?.cancel();fail(response.status===404?404:502,'Provider could not complete this request.');}
  // Bound upstream response size, keeping Worker memory and parsing overhead limited.
  const reader=response.body?.getReader();if(!reader)fail(502,'Provider returned no response.');
  const parts=[];let size=0;
  while(true){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>2_000_000){await reader.cancel();fail(502,'Provider response exceeded the size limit.');}parts.push(r.value);}
  const bytes=new Uint8Array(size);let offset=0;for(const c of parts){bytes.set(c,offset);offset+=c.length;}
  try{return JSON.parse(new TextDecoder().decode(bytes));}catch{fail(502,'Provider returned an invalid response.');}
}
async function serp(env,fetcher,r){
  const params=new URLSearchParams({engine:'google_flights',departure_id:r.origin,arrival_id:r.destination,outbound_date:r.depart_date,currency:'USD',hl:'en',adults:String(r.passengers),travel_class:String(['economy','premium_economy','business','first'].indexOf(r.cabin)+1),type:r.return_date?'1':'2',api_key:env.SERPAPI_KEY??''});
  if(r.return_date)params.set('return_date',r.return_date);
  const d=await provider(env,'SERP',fetcher,'https://serpapi.com/search.json?'+params);
  if(d.error)fail(502,'Flight provider returned an error.');
  return [...arr(d.best_flights),...arr(d.other_flights)].slice(0,50).filter(x=>arr(x.flights).length&&positive(x.price)).map(x=>{
    const f=x.flights[0],last=x.flights.at(-1);
    return {source:'serp',price:Number(x.price),airline:f.airline||'Unknown',logo:f.airline_logo,stops:x.flights.length-1,duration:Number(x.total_duration)||0,dep_time:f.departure_airport?.time,arr_time:last.arrival_airport?.time,flight_code:f.flight_number,legs:x.flights,layovers:arr(x.layovers),extensions:arr(x.extensions),fare_name:x.fare_name,carbon_emissions:x.carbon_emissions,origin_iata:r.origin,destination_iata:r.destination};
  });
}
const strNull={type:['string','null']},intNull={type:['integer','null']};
const stateProps={origin_text:strNull,origin_zip:strNull,destination_city:strNull,destination_country:strNull,destination_region:strNull,destination_preferences:{type:'array',items:{type:'string'}},date_start:strNull,date_end:strNull,budget_usd:{type:['number','null']},budget_is_per_person:{type:['boolean','null']},passengers:intNull,cabin:strNull,max_stops:intNull,checked_bags:intNull,airport_radius_miles:intNull};
const obj = properties => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const chatSchema=obj({message:{type:'string'},state:obj(stateProps),ready_to_search:{type:'boolean'},missing_fields:{type:'array',items:{type:'string'}}});
function stateOf(v){
  if(v!=null&&(typeof v!=='object'||Array.isArray(v)))fail(400,'Invalid trip state.');
  const s={};for(const k of Object.keys(stateProps)){
    let val=v?.[k];
    if(k==='destination_preferences'){s[k]=arr(val).slice(0,8).map(v=>text(v,80)).filter(Boolean);continue;}
    if(stateProps[k]===strNull)s[k]=text(val,140)||null;
    else s[k]=val??null;
  }
  if(s.budget_usd!==null&&(!positive(s.budget_usd)||typeof s.budget_usd!=='number'||s.budget_usd>1e6))fail(400,'Enter a valid budget.');
  if(s.budget_is_per_person!==null&&typeof s.budget_is_per_person!=='boolean')fail(400,'Clarify budget scope.');
  for(const [k,min,max] of [['passengers',1,9],['max_stops',0,5],['airport_radius_miles',10,500],['checked_bags',0,9]])if(s[k]!==null&&!integer(s[k],min,max))fail(400,'Invalid '+k.replaceAll('_',' ')+'.');
  return s;
}
function missing(s){
  const m=[];if(!s.origin_text&&!s.origin_zip)m.push('origin');
  if(!s.destination_city&&!s.destination_country&&!s.destination_region)m.push('destination');
  if(!validDate(s.date_start)||s.date_start<today()||(s.date_end&&(!validDate(s.date_end)||s.date_end<s.date_start)))m.push('dates');
  if(s.budget_usd!==null&&s.budget_is_per_person===null)m.push('budget_scope');
  if(!s.passengers)m.push('passengers');return m;
}
async function ai(env,fetcher,name,schema,instructions,input){
  const d=await provider(env,'AI',fetcher,'https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model:env.OPENAI_MODEL,store:false,instructions,input:JSON.stringify(input),max_output_tokens:1800,text:{format:{type:'json_schema',name,strict:true,schema}}})},35000);
  const output=arr(d.output).flatMap(v=>arr(v.content)).find(v=>v.type==='output_text')?.text;
  try{return JSON.parse(output);}catch{fail(502,'AI assistant could not produce a trip plan.');}
}
async function chat(env,fetcher,p){
  const msg=text(p.message,2001);if(!msg||msg.length>2000)fail(400,'Enter a travel question up to 2,000 characters.');
  const prev=stateOf(p.state);
  const d=await ai(env,fetcher,'trip_state',chatSchema,'You are SkyOptiq by NocBridge, a flight-planning assistant. Preserve previous trip information unless the user changes it. Ask one necessary question at a time. Never invent fares or claim flight searches were completed. Accept cities, airport codes and destination discovery. Dates are YYYY-MM-DD; today is '+today()+'. Do not interpret yes or okay as a choice of total versus per person. Ask that explicitly. A group fare budget is a preference, not a confirmed price. Request passenger count if absent.',{message:msg,state:prev});
  const s=stateOf(d.state);
  // A bare acknowledgement cannot determine budget scope.
  if((prev.budget_usd!==null||s.budget_usd!==null)&&prev.budget_is_per_person===null&&!/\b(per person|each|per traveler|per passenger|total|whole trip|for everyone|all passengers|for all)\b/i.test(msg))s.budget_is_per_person=null;
  const m=missing(s);
  const prompts={origin:'Where are you departing from?',destination:'Where would you like to travel?',dates:'What upcoming dates would you like to travel?',budget_scope:'Is your budget total for everyone or per person?',passengers:'How many adult passengers are traveling?'};
  return {state:s,ready_to_search:m.length===0,missing_fields:m,message:m.length?prompts[m[0]]:text(d.message,600)||'Your trip details are ready. I can check available fares.'};
}
const airports=[['BOS','Boston',42.3656,-71.0096],['MHT','Manchester',42.9326,-71.4357],['BDL','Hartford',41.9389,-72.6832],['ALB','Albany',42.7483,-73.8017],['PWM','Portland Maine',43.6462,-70.3093],['BTV','Burlington',44.4719,-73.1533],['JFK','New York',40.6413,-73.7781],['EWR','Newark',40.6895,-74.1745],['LGA','New York',40.7769,-73.874],['PVD','Providence',41.724,-71.428]];
const origins={'keene':[42.9337,-72.2781],'boston':[42.3601,-71.0589],'manchester':[42.9956,-71.4548],'hartford':[41.7658,-72.6734],'springfield':[42.1015,-72.5898],'new york':[40.7128,-74.006],'albany':[42.6526,-73.7562],'portland':[43.6591,-70.2568],'burlington':[44.4759,-73.2121],'providence':[41.824,-71.4128],'newark':[40.7357,-74.1724]};
const destinations={barcelona:['BCN'],paris:['CDG','ORY'],lisbon:['LIS'],malaga:['AGP'],madrid:['MAD'],rome:['FCO'],london:['LHR','LGW'],boston:['BOS'],'new york':['JFK','LGA'],tokyo:['HND','NRT'],dubai:['DXB'],harare:['HRE'],johannesburg:['JNB']};
function nearby(s){
  const query=s.origin_text||s.origin_zip||'',v=query.toLowerCase().split(',')[0].trim();
  const exact=code(query);
  if(exact)return [{iata:exact,city:exact,distance_miles:0}];
  const pt=origins[v];if(!pt)fail(400,'This free deployment supports nearby airport discovery for selected Northeastern US cities. Choose your departure airport in manual search, or enter its three-letter airport code.');
  const rad=x=>x*Math.PI/180;
  return airports.map(([iata,city,lat,lon])=>{const a=Math.sin(rad(lat-pt[0])/2)**2+Math.cos(rad(pt[0]))*Math.cos(rad(lat))*Math.sin(rad(lon-pt[1])/2)**2;return {iata,city,distance_miles:Math.round(3958.76*2*Math.asin(Math.sqrt(a))*10)/10};}).filter(a=>a.distance_miles<=(s.airport_radius_miles??100)).sort((a,b)=>a.distance_miles-b.distance_miles).slice(0,3);
}
async function aiSearch(env,fetcher,p){
  const s=stateOf(p.state),m=missing(s);if(m.length)fail(400,'Missing or invalid trip information: '+m.join(', '));
  guard(env,'SERP');
  const os=nearby(s),query=s.destination_city||s.destination_country||s.destination_region;
  const known=destinations[query.toLowerCase()]||(code(query)?[code(query)]:null);
  let ds=known?.map(iata=>({iata,city:query,reason:'Selected destination airport'}));
  if(!ds&&os.length){
    const plan=await ai(env,fetcher,'airport_plan',obj({destination_airports:{type:'array',items:obj({iata:{type:'string'},city:{type:'string'},reason:{type:'string'}})}}),'Suggest at most two likely commercial airport codes matching the destination. Never invent fares; availability must be confirmed with the flight API.',{destination:query,preferences:s.destination_preferences});
    ds=arr(plan.destination_airports).filter(x=>code(x.iata)).slice(0,2).map(x=>({iata:code(x.iata),city:text(x.city),reason:text(x.reason,200)}));
  }
  ds=ds||[];const flights=[],pairs=[],errors=[];let attempts=0;
  outer:for(const o of os)for(const d of ds){
    if(o.iata===d.iata)continue;
    try{attempts++;const r=route({origin:o.iata,destination:d.iata,depart_date:s.date_start,return_date:s.date_end,passengers:s.passengers,cabin:s.cabin||'economy'},true);
      const results=await serp(env,fetcher,r);pairs.push({origin:o.iata,destination:d.iata,results:results.length});
      for(const f of results)flights.push({...f,origin_distance_miles:o.distance_miles,destination_city:d.city,destination_reason:d.reason});
    }catch(e){errors.push({pair:o.iata+'-'+d.iata,error:e instanceof APIError?e.message:'Provider request failed.'});if(e.status===429||e.status===503)break outer;}
  }
  const filtered=flights.filter(f=>s.max_stops===null||f.stops<=s.max_stops);
  const budgetNote=s.budget_usd!==null&&s.passengers>1?'Group pricing basis is not guaranteed; verify the full fare before booking. Budget is not enforced for groups.':'';
  const within=filtered.filter(f=>s.budget_usd===null||s.passengers>1||f.price<=s.budget_usd);
  const over=filtered.length-within.length;
  const seen=new Set(),items=within.sort((a,b)=>a.price-b.price||a.duration-b.duration).filter(f=>{const k=[f.origin_iata,f.destination_iata,f.flight_code,f.price,f.dep_time].join('|');if(seen.has(k))return false;seen.add(k);return true;}).slice(0,60);
  const message=(items.length?'Found '+items.length+' matching provider options.':errors.length?'Search incomplete: '+errors[0].error:!os.length?'No supported airport is within the selected radius.':'No matching provider fares for these constraints.')+(budgetNote?' '+budgetNote:'');
  return {message,budget_note:budgetNote,resolved_origin:{query:s.origin_text||s.origin_zip},airport_radius_miles:s.airport_radius_miles??100,origin_airports:os,destination_airports:ds,searched_pairs:pairs,searches_attempted:attempts,flights_before_filters:flights.length,over_budget_count:over,flights:items,errors};
}
async function duffel(env,fetcher,path,data,timeout=30000){
  const result=await provider(env,'DUFFEL',fetcher,'https://api.duffel.com/air/'+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+env.DUFFEL_ACCESS_TOKEN,'Duffel-Version':'v2','Content-Type':'application/json'},...(data?{body:JSON.stringify({data})}:{})},timeout);
  if(!result.data||result.data.live_mode===true)fail(502,'Expected a test-mode Duffel response.');
  return result.data;
}
function duration(s){
  const m=/^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?$/.exec(s||'');
  return m?Number(m[1]||0)*1440+Number(m[2]||0)*60+Number(m[3]||0):0;
}
function offerView(o){
  const slices=arr(o.slices),segments=slices.flatMap(s=>arr(s.segments)),first=segments[0]||{},last=segments.at(-1)||{};
  return {source:'duffel',bookable:true,offer_id:o.id,expires_at:o.expires_at,live_mode:false,price:Number(o.total_amount),currency:o.total_currency,airline:o.owner?.name||'Unknown',logo:o.owner?.logo_symbol_url||o.owner?.logo_lockup_url,operating_carriers:[...new Set(segments.map(s=>s.operating_carrier?.name).filter(Boolean))],stops:slices.reduce((n,s)=>n+Math.max(arr(s.segments).length-1,0),0),duration:slices.reduce((n,s)=>n+duration(s.duration),0),dep_time:first.departing_at,arr_time:last.arriving_at,flight_code:(first.marketing_carrier?.iata_code||'')+(first.marketing_carrier_flight_number||''),origin_iata:slices[0]?.origin?.iata_code,destination_iata:slices[0]?.destination?.iata_code,payment_requirements:o.payment_requirements,conditions:o.conditions,passengers:arr(o.passengers).map(p=>({id:p.id,type:p.type})),slices};
}
function validOffer(o){
  return o.live_mode!==true&&validId(o.id,'off')&&positive(o.total_amount)&&/^[A-Z]{3}$/.test(o.total_currency||'');
}
async function getOffer(env,fetcher,id){
  if(!validId(id,'off'))fail(400,'Invalid offer ID.');
  const o=await duffel(env,fetcher,'offers/'+id);
  if(!validOffer(o)||o.id!==id)fail(409,'Offer is invalid or unavailable.');
  if(o.expires_at&&(!(Date.parse(o.expires_at)>Date.now())))fail(409,'Offer has expired. Search again.');
  return o;
}
async function duffelSearch(env,fetcher,p){
  const r=route(p,true),slices=[{origin:r.origin,destination:r.destination,departure_date:r.depart_date}];
  if(r.return_date)slices.push({origin:r.destination,destination:r.origin,departure_date:r.return_date});
  const max=p.max_connections??1;if(!integer(max,0,2))fail(400,'Choose zero to two connections.');
  const d=await duffel(env,fetcher,'offer_requests?return_offers=true&supplier_timeout=20000',{slices,passengers:Array.from({length:r.passengers},()=>({type:'adult'})),cabin_class:r.cabin,max_connections:max},35000);
  return {offer_request_id:d.id,live_mode:false,origin:r.origin,destination:r.destination,flights:arr(d.offers).filter(validOffer).slice(0,50).map(offerView).sort((a,b)=>a.price-b.price)};
}
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))),x=>x.toString(16).padStart(2,'0')).join('');
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
function passengersOf(input,offer){
  const ps=arr(input),expected=arr(offer.passengers);
  if(!integer(ps.length,1,9)||ps.length!==expected.length||new Set(ps.map(p=>p?.id)).size!==ps.length)fail(400,'Passenger count does not match offer.');
  return expected.map(ep=>{
    const p=ps.find(p=>p?.id===ep.id);
    if(!p||!text(p.given_name)||!text(p.family_name)||!validDate(p.born_on)||p.born_on>=today()||!['mr','ms','mrs','miss','dr'].includes(p.title)||!['m','f'].includes(p.gender))fail(400,'Enter valid fictional passenger information.');
    const item={id:ep.id,given_name:text(p.given_name,80),family_name:text(p.family_name,80),born_on:p.born_on,title:p.title,gender:p.gender};
    if(p.email){if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)||p.email.length>200)fail(400,'Invalid test email.');item.email=p.email;}
    if(p.phone_number){if(!/^\+[1-9]\d{6,14}$/.test(p.phone_number))fail(400,'Enter a test phone number in international format.');item.phone_number=p.phone_number;}
    return item;
  });
}
function orderSummary(o){
  if(!validId(o.id,'ord')||o.live_mode===true||!positive(o.total_amount)||!/^[A-Z]{3}$/.test(o.total_currency||''))fail(502,'Unexpected provider test-order response.');
  const slices=arr(o.slices),segments=slices.flatMap(s=>arr(s.segments));
  return {provider_order_id:o.id,status:o.cancelled_at?'cancelled':'confirmed',booking_reference:text(o.booking_reference,40)||null,total_amount:String(o.total_amount),total_currency:o.total_currency,airline:text(o.owner?.name)||null,origin_iata:code(slices[0]?.origin?.iata_code)||null,destination_iata:code(slices[0]?.destination?.iata_code)||null,departing_at:text(segments[0]?.departing_at,40)||null,arriving_at:text(segments.at(-1)?.arriving_at,40)||null,passenger_count:arr(o.passengers).length};
}
async function checkout(env,fetcher,p){
  guard(env,'DUFFEL');if(!validId(p.offer_id,'off'))fail(400,'Invalid offer ID.');
  const existing=await env.DB.prepare('SELECT status FROM checkout_attempts WHERE offer_id=?').bind(p.offer_id).first();
  if(existing)fail(409,'An attempt was already made for this test offer. Check the Duffel test dashboard; do not submit it again.');
  const o=await getOffer(env,fetcher,p.offer_id),passengers=passengersOf(p.passengers,o);
  const held=await env.DB.prepare("INSERT INTO checkout_attempts(offer_id,status) VALUES(?,'pending') ON CONFLICT(offer_id) DO NOTHING RETURNING offer_id").bind(p.offer_id).first();
  if(!held)fail(409,'Test offer already attempted.');
  try{
    const order=await duffel(env,fetcher,'orders',{type:'instant',selected_offers:[p.offer_id],passengers,payments:[{type:'balance',amount:String(o.total_amount),currency:o.total_currency}]},100000);
    const s=orderSummary(order),management=token();
    if(s.passenger_count!==passengers.length)fail(502,'Unexpected passenger count in test-order response.');
    const saved=await env.DB.prepare('INSERT INTO bookings(provider_order_id,token_hash,status,booking_reference,total_amount,total_currency,airline,origin_iata,destination_iata,departing_at,arriving_at,passenger_count) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id').bind(s.provider_order_id,await hash(management),s.status,s.booking_reference,s.total_amount,s.total_currency,s.airline,s.origin_iata,s.destination_iata,s.departing_at,s.arriving_at,s.passenger_count).first();
    if(!saved)fail(503,'Could not save test booking.');
    await env.DB.prepare("UPDATE checkout_attempts SET status='confirmed' WHERE offer_id=?").bind(p.offer_id).run();
    return {status:s.status,test_mode:true,booking_id:saved.id,manage_token:management,order_id:s.provider_order_id,booking_reference:s.booking_reference,total_amount:s.total_amount,total_currency:s.total_currency,available_actions:arr(order.available_actions)};
  }catch{fail(503,'Test order result may be uncertain. Do not retry this offer. Check the Duffel test dashboard.');}
}
async function booking(env,fetcher,req,id,refresh){
  if(!env.DB)fail(503,'D1 database is unavailable.');
  const manage=req.headers.get('X-Booking-Token')||'';
  if(!/^\d{1,15}$/.test(id)||!/^([a-f0-9]{64})$/.test(manage))fail(404,'Booking not found.');
  const cols='id,provider_order_id,status,booking_reference,total_amount,total_currency,airline,origin_iata,destination_iata,departing_at,arriving_at,passenger_count,test_mode,created_at,updated_at';
  const digest=await hash(manage);
  let b=await env.DB.prepare('SELECT '+cols+' FROM bookings WHERE id=? AND token_hash=?').bind(Number(id),digest).first();
  if(!b)fail(404,'Booking not found.');
  if(refresh){
    const o=await duffel(env,fetcher,'orders/'+b.provider_order_id),s=orderSummary(o);
    if(s.provider_order_id!==b.provider_order_id)fail(502,'Provider order mismatch.');
    await env.DB.prepare('UPDATE bookings SET status=?,booking_reference=?,total_amount=?,total_currency=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND token_hash=?').bind(s.status,s.booking_reference,s.total_amount,s.total_currency,b.id,digest).run();
    b=await env.DB.prepare('SELECT '+cols+' FROM bookings WHERE id=? AND token_hash=?').bind(b.id,digest).first();
  }
  return {booking:{...b,test_mode:true}};
}
export async function handleRequest(req,env,fetcher=fetch){
  const u=new URL(req.url),p=u.pathname,m=req.method;
  if(!p.startsWith('/api/'))return env.ASSETS.fetch(req);
  try{
    if(req.headers.get('Origin')&&req.headers.get('Origin')!==u.origin)fail(403,'Cross-origin API requests are not allowed.');
    if(m==='GET'&&p==='/api/v1/health')return json({status:'ok',provider_requests_enabled:enabled(env),serpapi_configured:enabled(env)&&!!env.SERPAPI_KEY,openai_configured:enabled(env)&&!!env.OPENAI_API_KEY&&!!env.OPENAI_MODEL,duffel_configured:enabled(env)&&testToken(env),database_configured:!!env.DB});
    if(m==='GET'&&p==='/api/v1/duffel/health')return json({status:'ok',configured:enabled(env)&&testToken(env),test_mode:true,live_mode:false});
    if(m==='POST'&&p==='/api/v1/flights/search'){
      const r=route(await body(req));return json({origin:r.origin,destination:r.destination,flights:await serp(env,fetcher,r)});
    }
    if(m==='POST'&&p==='/api/v1/ai/chat')return json(await chat(env,fetcher,await body(req)));
    if(m==='POST'&&p==='/api/v1/ai/search')return json(await aiSearch(env,fetcher,await body(req)));
    if(m==='POST'&&p==='/api/v1/duffel/search')return json(await duffelSearch(env,fetcher,await body(req)));
    if(m==='POST'&&p==='/api/v1/duffel/orders/test')return json(await checkout(env,fetcher,await body(req)));
    if(p.startsWith('/api/v1/duffel/orders/'))fail(410,'Direct provider order access is disabled.');
    const off=/^\/api\/v1\/duffel\/offers\/([^/]+)$/.exec(p);
    if(off&&m==='GET')return json({offer:offerView(await getOffer(env,fetcher,off[1]))});
    const match=/^\/api\/v1\/bookings\/(\d+)(\/refresh)?$/.exec(p);
    if(match&&((!match[2]&&m==='GET')||(match[2]&&m==='POST')))return json(await booking(env,fetcher,req,match[1],!!match[2]));
    fail(404,'API route not found.');
  }catch(e){return e instanceof APIError?json({detail:e.message},e.status):json({detail:'Service unavailable. Check Worker and D1 configuration.'},503);}
}
export default {fetch(req,env){return handleRequest(req,env);}};
