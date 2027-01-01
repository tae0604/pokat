// Run with node --experimental-strip-types --test scripts/desk.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BRIEF, PC, WINDOWS, quickKind, quickAnswer, briefing, loadJobs, saveJobs} from '../src/agent/desk.ts';
import {filterTools} from '../src/agent/tools.ts';

globalThis.window = globalThis;
test('route explicit requests without capturing longer instructions',()=>{
  assert.equal(quickKind('오늘 브리핑 해줘!'), BRIEF);
  assert.equal(quickKind('오늘 브리핑을 매일 보내줘'), null);
  assert.equal(quickKind('열린 창 목록'), WINDOWS);
  assert.equal(quickKind('내 PC 상태 알려줘'), PC);
});
test('restoring a queue never executes an unfinished task',()=>{
  const db=new Map();
  globalThis.localStorage={getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)};
  const jobs=['waiting','running','done'].map((state,i)=>({id:'job'+i,prompt:'test',state}));
  assert.equal(saveJobs(jobs),true);
  assert.deepEqual(loadJobs().map(j=>j.state),['stopped','stopped','done']);
});
test('window controls and snapshots respect disabled capabilities',async()=>{
  const opts={enableTerminal:false,enableComputerUse:false};
  const names=filterTools(opts).map(t=>t.name);
  for(const id of ['act_on_control','wait_for_window','run_terminal','inspect_ui','batch_actions']) assert(!names.includes(id));
  assert(filterTools({...opts,enableComputerUse:true}).find(t=>t.name==='act_on_control')?.mutating);
  for(const kind of [PC,WINDOWS]) assert.equal((await quickAnswer(kind,false,false,()=>false)).status,'error');
});
test('briefing reads enabled sources only, reports partial failure and shows no message body',async()=>{
  const calls=[];
  window.pokat={
    getPlugins:async()=>['email','calendar','imap_mail','outlook'].map(id=>({id,enabled:id!=='outlook',configured:true})),
    getActionItems:async()=>[{title:'해야 할 일',status:'open'},{title:'완료한 일',status:'done'}],
    executePluginAction:async(id,action,args)=>{
      calls.push([id,action,args]);
      if(id==='imap_mail')throw Error('unavailable');
      return {ok:true,data:id==='calendar'?[{title:'오늘 일정 A',startIso:'2027-01-01',allDay:true},{title:'내일 일정 B',startIso:'2027-01-02',allDay:true}]:[{from:'sender',subject:'Hello',body:'hidden text'}]};
    }
  };
  const body=await briefing(new Date(2027,0,1,9));
  assert.deepEqual(calls.map(c=>c[0]),['calendar','email','imap_mail']);
  assert(calls.every(c=>c[1]==='list'));
  assert(calls[1][2].unseenOnly);
  for(const word of ['오늘 일정 A','해야 할 일','Hello','조회 실패'])assert(body.includes(word));
  for(const word of ['완료한 일','내일 일정 B','hidden text']) assert(!body.includes(word));
});
test('stopped snapshots suppress results',async()=>{
  window.pokat={listWindows:async()=>[{title:'private window'}]};
  const output=await quickAnswer(WINDOWS,true,false,()=>true);
  assert.equal(output.status,'stopped');
  assert(!output.content.includes('private window'));
});
