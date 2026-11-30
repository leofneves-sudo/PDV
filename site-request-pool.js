const {performance}=require('node:perf_hooks');
const {setTimeout:delay}=require('node:timers/promises');

function createRequestPool({concurrency=2,burst=4,refillMs=2000,windowLimit=14,windowMs=30000,minIntervalMs=250,
  clock=()=>performance.now(),wait=delay}={}) {
  let active=0,pumping=false,tokens=burst,refilledAt=clock(),lastStart=-Infinity,blockedUntil=0;
  let starts=[];
  const queue=[];
  const abortReason=signal=>signal?.reason || new DOMException('Consulta cancelada.','AbortError');
  function remaining(time) {
    starts=starts.filter(start=>start>time-windowMs);
    if(time>refilledAt){tokens=Math.min(burst,tokens+(time-refilledAt)/refillMs);refilledAt=time;}
    return Math.ceil(Math.max(0,blockedUntil-time,lastStart+minIntervalMs-time,
      tokens>=1?0:(1-tokens)*refillMs,starts.length>=windowLimit?starts[0]+windowMs-time:0));
  }
  function rejectQueued(error) {
    for(const item of queue.splice(0)){item.signal?.removeEventListener('abort',item.abort);item.reject(error);}
  }
  function kick(){pump().catch(rejectQueued);}
  async function pump() {
    if(pumping)return;
    pumping=true;
    try {
      while(queue.length && active<concurrency) {
        const item=queue[0],pause=remaining(clock());
        if(item.signal?.aborted){item.abort();continue;}
        if(pause>0) {
          try {await wait(pause,undefined,{signal:item.signal});}catch(error){if(!item.signal?.aborted)throw error;}
          continue;
        }
        queue.shift();item.signal?.removeEventListener('abort',item.abort);
        const time=clock();tokens-=1;lastStart=time;starts.push(time);active++;
        Promise.resolve().then(()=>{item.signal?.throwIfAborted();return item.task();})
          .then(item.resolve,item.reject).finally(()=>{active--;kick();});
      }
    } finally {pumping=false;}
  }
  function run(task,{signal}={}) {
    if(signal?.aborted)return Promise.reject(abortReason(signal));
    return new Promise((resolve,reject)=>{
      const item={task,signal,resolve,reject};
      item.abort=()=>{const index=queue.indexOf(item);if(index>=0){queue.splice(index,1);signal?.removeEventListener('abort',item.abort);reject(abortReason(signal));}};
      signal?.addEventListener('abort',item.abort,{once:true});queue.push(item);kick();
    });
  }
  function cooldown(milliseconds) {
    const until=clock()+Math.max(0,milliseconds);
    blockedUntil=Math.max(blockedUntil,until);refilledAt=Math.max(refilledAt,blockedUntil);tokens=Math.min(tokens,1);
  }
  return {run,cooldown};
}
module.exports={createRequestPool};
