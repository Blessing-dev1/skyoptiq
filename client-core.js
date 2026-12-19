/* Pure frontend helpers, shared with local automated tests. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.SkyOptiqCore=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const nonnegative=v=>Number.isFinite(Number(v))?Math.max(0,Number(v)):0;
  function scoreFlights(flights,weights){
    const usable=flights.filter(f=>Number.isFinite(Number(f.price))&&Number(f.price)>0);
    if(!usable.length)return [];
    let w=weights.map(nonnegative),sum=w.reduce((a,b)=>a+b,0);
    if(!sum){w=[1,1,1];sum=3;}
    const keys=['price','stops','duration'];
    const values=keys.map(k=>usable.map(f=>nonnegative(f[k])));
    const low=values.map(a=>Math.min(...a)),hi=values.map(a=>Math.max(...a));
    return usable.map(f=>{
      const n=keys.map((k,i)=>(nonnegative(f[k])-low[i])/(hi[i]-low[i]||1));
      const penalty=n.reduce((a,x,i)=>a+x*w[i]/sum,0);
      return {...f,score:Number(Math.max(0,Math.min(10,10-penalty*10)).toFixed(1)),nP:n[0],nS:n[1],nD:n[2]};
    });
  }
  function safeImageURL(value){
    try{const url=new URL(String(value));return url.protocol==='https:'&&!url.username&&!url.password?url.href:'';}catch(_){return '';}
  }
  function localDateISO(date=new Date()){
    const pad=i=>String(i).padStart(2,'0');
    return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate());
  }
  function validOfferId(value){return /^off_[A-Za-z0-9_-]{1,100}$/.test(String(value||''));}
  return {scoreFlights,safeImageURL,localDateISO,validOfferId};
});
