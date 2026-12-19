const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../frontend/client-core.js');
const options=[{price:300,stops:1,duration:600},{price:500,stops:0,duration:400}];
test('weights are relative and scores remain in 0–10 even if sliders total 300',()=>{
 const a=C.scoreFlights(options,[100,100,100]);
 assert.ok(a.every(f=>f.score>=0&&f.score<=10));
 assert.deepEqual(a,C.scoreFlights(options,[1,1,1]));
});
test('price-only ranking favors cheaper flight; stops-only favors direct',()=>{
 assert.ok(C.scoreFlights(options,[100,0,0])[0].score>C.scoreFlights(options,[100,0,0])[1].score);
 assert.ok(C.scoreFlights(options,[0,100,0])[0].score<C.scoreFlights(options,[0,100,0])[1].score);
});
test('zero weights become equal weights and tied scores stay finite',()=>{
 assert.deepEqual(C.scoreFlights(options,[0,0,0]),C.scoreFlights(options,[1,1,1]));
 assert.equal(C.scoreFlights([options[0]], [0,0,0])[0].score,10);
 assert.deepEqual(C.scoreFlights([], [0,0,0]),[]);
});
test('invalid or free fares are excluded from ranking',()=>{
 assert.equal(C.scoreFlights([...options,{price:0},{price:Infinity},{price:'oops'}],[1,1,1]).length,2);
});
test('unsafe image schemes and credentials are rejected',()=>{
 assert.equal(C.safeImageURL('javascript:alert(1)'),'');
 assert.equal(C.safeImageURL('https://user:pass@example.com/foo'),'');
 assert.equal(C.safeImageURL('https://example.com/img.png'),'https://example.com/img.png');
});
test('calendar dates are local and offer IDs are constrained',()=>{
 assert.equal(C.localDateISO(new Date(2027,0,2,22,0)),'2027-01-02');
 assert.equal(C.validOfferId('off_123abc'),true);
 assert.equal(C.validOfferId("off_'onclick"),false);
});
