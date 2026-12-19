const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const C=require('../frontend/client-core.js');
const html=fs.readFileSync(__dirname+'/../frontend/index.html','utf8');
const scripts=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(m=>!/src=/.test(m[1])).map(m=>m[2]);
function harness(){
 const nodes=new Map(),navs=[];
 const make=id=>({id,style:{},dataset:{},value:'',textContent:'',innerHTML:'',children:[],hidden:false,classList:{remove(){},add(){},toggle(){},contains(){return false}},setAttribute(){},addEventListener(){},getContext(){return{clearRect(){}}},appendChild(e){this.children.push(e)},querySelectorAll(){return[]},focus(){},scrollIntoView(){}});
 const get=id=>{if(!nodes.has(id))nodes.set(id,make(id));return nodes.get(id)};
 for(const [id,v] of Object.entries({wPrice:'50',wStops:'30',wDuration:'20',tripType:'oneway',pax:'1',cabin:'economy'}))get(id).value=v;
 for(let i=0;i<3;i++)navs.push(get('nav-'+i));
 const document={getElementById:get,querySelectorAll:s=>s==='.nav-link'?navs:[],querySelector:()=>get('query'),createElement:()=>make('created'),addEventListener(){}};
 let requests=0;
 const context=vm.createContext({SkyOptiqCore:C,SKYOPTIQ_CONFIG:{backendUrl:''},document,Intl,Date,URL,console,localStorage:{getItem:()=>null,setItem(){},removeItem(){}},addEventListener(){},scrollTo(){},alert(){},confirm:()=>true,fetch(){requests++;throw Error('Offline sample attempted a provider request')},setTimeout:()=>0,clearTimeout(){},AbortController});
 context.window=context;
 for(const code of scripts)vm.runInContext(code,context);
 return {get,run:s=>vm.runInContext(s,context),requests:()=>requests};
}
test('offline sample displays three labeled fictional flights without booking or network calls',()=>{
 const h=harness();h.run('runSampleSearch()');
 assert.equal(h.run('FLIGHTS_DB.length'),3);
 assert.match(h.get('flightResults').innerHTML,/Fictional sample/);
 assert.doesNotMatch(h.get('flightResults').innerHTML,/Test checkout|Save Flight/);
 assert.match(h.get('resultsMetaText').textContent,/Fictional sample/);
 assert.equal(h.requests(),0);
});
test('sample flights are excluded from saved trips and ranking responds to new weights',()=>{
 const h=harness();h.run('runSampleSearch()');
 h.run('saveTrip(1)');assert.equal(h.run('savedTrips.length'),0);
 const initial=h.run('calcScores(FLIGHTS_DB).map(f=>f.score).join()');
 h.get('wPrice').value='100';h.get('wDuration').value='0';h.get('wStops').value='0';
 assert.notEqual(h.run('calcScores(FLIGHTS_DB).map(f=>f.score).join()'),initial);
});
