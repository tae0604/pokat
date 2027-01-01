import type {ChatMessage, PokatCalendarEvent, PluginId} from '../../shared/types';

export const BRIEF = '오늘 브리핑';
export const PC = 'PC 상태 보고서';
export const WINDOWS = '열린 창 목록';
export const QUICK = [BRIEF, PC, WINDOWS];
export type Job = {id:string; prompt:string; state:'waiting'|'running'|'stopped'|'done'|'failed'; summary?:string; time:number};
const storeKey='pokat.tasks.v1';

export function loadJobs(): Job[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey) || '[]') as Job[];
    return saved.filter(j=>typeof j?.prompt==='string' && j.id).slice(0,50).map(j=>
      j.state==='running'||j.state==='waiting' ? {...j,state:'stopped',summary:'앱 재시작으로 보류됨. 실행 결과를 확인한 후 다시 요청하세요.'}:j);
  } catch { return []; }
}

export function saveJobs(jobs:Job[]) {
  try { localStorage.setItem(storeKey,JSON.stringify(jobs)); return true; } catch {return false;}
}

export function quickKind(prompt:string) {
  const text=prompt.trim().replace(/[.!?]+$/,'').replace(/\s+/g,'');
  if (/^(오늘|아침|데일리)(업무)?브리핑(해줘|해줘요|보여줘|부탁해)?$/.test(text)) return BRIEF;
  if (/^(내)?(PC|컴퓨터)상태(보고서|보여줘|알려줘|확인해줘|점검해줘)$/i.test(text)) return PC;
  if (/^(지금)?열(려있는|린)창(목록)?(보여줘|알려줘)?$/.test(text)) return WINDOWS;
  return null;
}

const clean = (s:unknown) => String(s ?? '').replace(/[\r\n\t]/g,' ').slice(0,150).replace(/[\\`*_[\]<>|#~]/g, c=>'\\'+c);
async function timed<T>(request:Promise<T>, ms=15000):Promise<T>{
  let timer=0;
  try {return await Promise.race([request,new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(Error('응답 시간 초과')),ms)})]);}
  finally {window.clearTimeout(timer)}
}

async function readPlugin(id:PluginId, args:Record<string,unknown>){
  const result=await timed(window.pokat.executePluginAction(id,'list',args));
  if(!result.ok || !Array.isArray(result.data)) throw Error('연결 상태 확인 필요');
  return result.data;
}

export async function briefing(now=new Date()) {
  const api=window.pokat;
  const [plugins,tasks]=await Promise.allSettled([timed(api.getPlugins()),timed(api.getActionItems())]);
  const active=(id:string)=>plugins.status==='fulfilled'&&plugins.value.some(p=>p.id===id && p.enabled && p.configured);
  const calendars=active('calendar');
  const sources:PluginId[]=[];
  if(active('email')) sources.push('email');
  if(active('outlook')) sources.push('outlook');
  if(active('imap_mail')) sources.push('imap_mail');
  const [events,...boxes]=await Promise.allSettled([
    calendars ? readPlugin('calendar',{days:2}) : timed(api.getCalendarEvents()),
    ...sources.map(id=>readPlugin(id,{limit:5,unseenOnly:true}))
  ]);
  const lines=['## '+now.toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'short'})+' 브리핑','',calendars?'### 오늘 일정':'### 오늘 일정 (로컬)'];
  if(events.status==='rejected') lines.push('일정을 불러오지 못했습니다. 캘린더 연결을 확인하세요.');
  else {
    const dateKey=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0');
    const today=(events.value as PokatCalendarEvent[]).filter(e=>e.allDay?e.startIso.slice(0,10)===dateKey:new Date(e.startIso).toDateString()===now.toDateString()).sort((a,b)=>Date.parse(a.startIso)-Date.parse(b.startIso));
    if(!today.length) lines.push('등록된 일정이 없습니다.');
    for(const e of today.slice(0,12)) lines.push('- '+(e.allDay?'종일':new Date(e.startIso).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'}))+'  '+clean(e.title));
  }
  lines.push('','### 미완료 할 일');
  if(tasks.status==='rejected') lines.push('할 일을 불러오지 못했습니다.');
  else {
    const open=tasks.value.filter(t=>t.status==='open').sort((a,b)=>(a.dueAt??Infinity)-(b.dueAt??Infinity)||Number(b.priority==='high')-Number(a.priority==='high'));
    if(!open.length) lines.push('남은 할 일이 없습니다.');
    for(const t of open.slice(0,8)) lines.push('- '+(t.dueAt && t.dueAt<now.getTime()?'**기한 지남** ':t.priority==='high'?'**중요** ':'')+clean(t.title)+(t.dueAt?' ('+new Date(t.dueAt).toLocaleDateString('ko-KR')+')':''));
  }
  lines.push('','### 읽지 않은 메일');
  if(plugins.status==='rejected') lines.push('플러그인 상태를 불러오지 못했습니다.');
  else if(!sources.length) lines.push('설정에서 메일을 연결하면 제목과 발신자를 표시합니다.');
  boxes.forEach((box,i)=>{
    lines.push('', '**'+({email:'Gmail',outlook:'Outlook',imap_mail:'IMAP'} as Record<string,string>)[sources[i]]+'**');
    if(box.status==='rejected') lines.push('조회 실패. 플러그인에서 연결을 확인하세요.');
    else if(!box.value.length) lines.push('읽지 않은 메일이 없습니다.');
    else for(const m of box.value.slice(0,5)) lines.push('- '+clean(m.subject||'제목 없음')+' — '+clean(m.from));
  });
  return lines.join('\n');
}

export async function quickAnswer(kind:string,computer:boolean,terminal:boolean,shouldAbort:()=>boolean):Promise<ChatMessage> {
  let content='', errorText:string|undefined;
  try {
    if(kind===BRIEF) content=await briefing();
    if(kind===WINDOWS){
      if(!computer) throw Error('컴퓨터 제어를 켜야 창 목록을 볼 수 있습니다.');
      const wins=await timed(window.pokat.listWindows());
      content='### 열려 있는 창 '+wins.length+'개\n'+wins.map(w=>'- '+(w.isForeground?'**활성** ':'')+clean(w.title)).join('\n');
    }
    if(kind===PC){
      if(!computer && !terminal) throw Error('PC 상태를 확인하려면 컴퓨터 제어 또는 터미널 권한이 필요합니다.');
      const t=await timed(window.pokat.getSystemTelemetry());
      content=['### 현재 PC 상태','- CPU 사용률 '+t.cpuPercent+'%','- 메모리 '+t.usedRamGb+' / '+t.totalRamGb+' GB ('+t.memoryLoadPct+'%)','- 디스크 여유 공간 '+t.freeDiskGb+' / '+t.totalDiskGb+' GB','- 열린 창 '+t.openWindowCount+'개',t.hasBattery?' - 배터리 '+t.batteryPercent+'%':'',t.freeDiskGb<8?'\n디스크 여유 공간이 8 GB 미만입니다. 큰 파일을 먼저 확인하세요.':''].join('\n');
    }
  } catch(e){errorText=String(e);}
  const stopped=shouldAbort();
  return {role:'assistant',id:'desk_'+Date.now(),createdAt:Date.now(),content:stopped?'작업을 중단했습니다.':content,errorText,status:stopped?'stopped':errorText?'error':'done'};
}
