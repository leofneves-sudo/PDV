const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const {createRequestPool}=require('../site-request-pool');

test('fila compartilha duas vagas, mantém a ordem e libera a vaga quando uma consulta falha',{timeout:3000},async()=>{
  const pool=createRequestPool({burst:20,windowLimit:20,minIntervalMs:0});
  let active=0,maximum=0;const started=[],releases=[];
  const tasks=Array.from({length:6},(_,index)=>pool.run(async()=>{
    active++;maximum=Math.max(maximum,active);started.push(index);
    try {await new Promise(resolve=>releases.push(resolve));return index;}finally{active--;}
  }));
  for(let attempt=0;attempt<100 && started.length<2;attempt++)await delay(1);
  assert.deepEqual(started,[0,1]);assert.equal(maximum,2);
  while(started.length<6 || active) {
    for(const release of releases.splice(0))release();await delay(1);
  }
  assert.deepEqual(await Promise.all(tasks),[0,1,2,3,4,5]);assert.equal(maximum,2);
  const failed=pool.run(()=>{throw Error('Falha de teste');});
  const following=pool.run(()=>7);
  await assert.rejects(failed,/Falha de teste/);assert.equal(await following,7);
});

test('consultas curtas começam sem pausa fixa, mas lotes longos respeitam a frequência e a janela compartilhada',async()=>{
  let time=0;const starts=[],pauses=[];
  const pool=createRequestPool({clock:()=>time,wait:async pause=>{pauses.push(pause);time+=pause;}});
  for(let index=0;index<40;index++)await pool.run(()=>starts.push(time));
  assert.ok(starts[3]<1000);
  for(let index=1;index<starts.length;index++)assert.ok(starts[index]-starts[index-1]>=250);
  for(const end of starts)assert.ok(starts.filter(start=>start>end-30000 && start<=end).length<=14);
  assert.ok(pauses.some(pause=>pause>2000));
});

test('limite informado pelo site suspende toda a fila e permite retomar sem outra rajada',async()=>{
  let time=0;const starts=[];
  const pool=createRequestPool({clock:()=>time,wait:async pause=>{time+=pause;}});
  await pool.run(()=>starts.push(time));pool.cooldown(12000);
  await pool.run(()=>starts.push(time));await pool.run(()=>starts.push(time));
  assert.equal(starts[0],0);assert.ok(starts[1]>=12000);assert.ok(starts[2]-starts[1]>=2000);
});

test('cancelar uma consulta aguardando orçamento remove a espera e não bloqueia consultas futuras',{timeout:3000},async()=>{
  let time=0,started=false;
  const pool=createRequestPool({burst:1,refillMs:100000,minIntervalMs:0,clock:()=>time});
  await pool.run(()=>1);
  const controller=new AbortController();
  const waiting=pool.run(()=>{started=true;},{signal:controller.signal});
  controller.abort(Error('Consulta cancelada pelo teste'));
  await assert.rejects(waiting,/cancelada/);assert.equal(started,false);
  time=100000;assert.equal(await pool.run(()=>2),2);
});
