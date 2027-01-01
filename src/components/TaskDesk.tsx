import React, {useEffect, useState} from 'react';
import {ArrowUp, Clock, ListChecks, Monitor, Newspaper, PanelsTopLeft, X} from 'lucide-react';
import type {PokatRoutine} from '../../shared/types';
import {BRIEF, QUICK, type Job} from '../agent/desk';

const labels = {waiting:'대기 중',running:'진행 중',stopped:'중단됨',done:'응답 완료',failed:'확인 필요'};
export const TaskDesk:React.FC<{
  draft:string; computer:boolean; jobs: Job[]; routines:PokatRoutine[]; paused:boolean; status:string; saved:boolean;
  close:()=>void; enqueue:(text:string)=>void; remove:(id:string)=>void;
  stop:()=>void; pause:()=>void; clear:()=>void;
}> = ({draft,computer,jobs,routines,paused,status,saved,close,enqueue,remove,stop,pause,clear})=>{
  const [text,setText]=useState(draft);
  const [windows,setWindows]=useState<string[]>([]);
  const [loading,setLoading]=useState(false);
  const chooseWindow=async()=>{
    setError('');setLoading(true);
    try{
      const titles=(await window.pokat.listWindows()).map(w=>w.title).filter(t=>t && t!=='Pokat');
      const unique=titles.filter(t=>titles.indexOf(t)===titles.lastIndexOf(t));
      setWindows(unique);
      if (!unique.length) setError('제목으로 구분 가능한 창이 없습니다.');
    }catch{setError('창을 가져오지 못했습니다.')}
    finally{setLoading(false)}
  };
  const [time,setTime]=useState('09:00');
  const [daily,setDaily]=useState(false);
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape')close()};
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[close]);
  const submit=async()=>{
    const prompt=text.trim();
    if(!prompt || saving) return;
    setError('');
    if(!daily){
      if(jobs.filter(j=>j.state==='waiting').length>=15){setError('대기 중인 작업은 최대 15개입니다.');return;}
      enqueue(prompt);setText('');return;
    }
    if(QUICK.slice(1).includes(prompt)){setError('이 작업은 PC 권한이 필요해 직접 실행해야 합니다.');return;}
    if(!time) {setError('시간을 지정하세요.'); return;}
    if(routines.some(r=>r.enabled && r.prompt===prompt && r.schedule.dailyTime===time)){setError('같은 시간에 이미 예약된 작업입니다.');return;}
    setSaving(true);
    try{
      await window.pokat.upsertRoutine({id:'desk_'+crypto.randomUUID(),name:prompt.slice(0,32),prompt,enabled:true,createdAt:Date.now(),schedule:{kind:'daily',dailyTime:time},enableComputerUse:false,enableTerminal:false,notifyOnComplete:true});
      setError('매일 '+time+'에 예약했습니다. 허브의 예약 탭에서 관리할 수 있습니다.');
      setText('');setDaily(false);
    }catch{setError('예약을 저장하지 못했습니다. 다시 시도하세요.')}
    finally{setSaving(false)}
  };
  return <div className="fixed inset-0 z-50 flex justify-end bg-black/20" onMouseDown={e=>{if(e.target===e.currentTarget) close()}}>
    <aside role="dialog" aria-label="작업 관리" className="anim-tab flex flex-col h-full w-[420px] max-w-full bg-white dark:bg-base-900 text-base-900 dark:text-base-100 border-l hairline text-[13px]">
      <header className="flex items-center gap-2 p-5 border-b hairline">
        <ListChecks size={18}/><h2 className="text-[15px] font-semibold flex-1">작업 관리</h2>
        <button className="btn-ghost" onClick={pause}>{paused?'대기열 재개':'대기열 일시 정지'}</button>
        <button className="btn-ghost" onClick={close} aria-label="작업 창 닫기"><X size={16}/></button>
      </header>
      <div className="p-5 border-b hairline space-y-3">
        <div className="flex items-center gap-1">
          {QUICK.map((title,i)=>{const Icon=[Newspaper,Monitor,PanelsTopLeft][i];return <button key={title} className="btn-secondary px-2 text-xs" onClick={()=>{setText(title);setDaily(false);setError('')}}><Icon size={14}/>{title}</button>})}
        </div>
        <div className="rounded-xl border hairline p-3 focus-within:border-base-400">
          {windows.length>0 && !daily && <select className="field mb-2 w-full" aria-label="대상 창" value="" onChange={e=>{
            setText('대상 창 '+JSON.stringify(e.target.value)+'에서 '+text);setWindows([]);
          }}><option disabled value="">작업할 창 선택</option>{windows.map(t=><option key={t} value={t}>{t}</option>)}</select>}
          <textarea autoFocus rows={3} maxLength={3000} aria-label="맡길 작업" className="w-full resize-none bg-transparent leading-relaxed outline-none" placeholder="예) 다운로드 폴더에서 이번 주에 받은 PDF를 찾아 표로 정리해 줘" value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter' && e.ctrlKey && !e.nativeEvent.isComposing)void submit()}}/>
          <div className="flex items-center gap-1">
            <button className="btn-ghost px-1" onClick={()=>{setDaily(!daily);setError('')}} aria-pressed={daily}><Clock size={14}/>{daily?'매일':'예약'}</button>
            {!daily && computer && <button className="btn-ghost" disabled={loading} onClick={()=>void chooseWindow()}>{loading?'확인 중':'창 선택'}</button>}
            {daily && <input type="time" aria-label="매일 실행 시각" className="field" value={time} onChange={e=>setTime(e.target.value)}/>}
            <button className="btn-primary ml-auto" disabled={!text.trim() || saving} onClick={()=>void submit()}>{daily?'예약 저장':'작업 추가'}<ArrowUp size={14}/></button>
          </div>
        </div>
        <p role="status" className="text-xs leading-relaxed text-base-600 dark:text-base-400">{error || (!saved?'저장 공간이 부족해 기록이 유지되지 않을 수 있습니다.': daily?'앱이 실행 중일 때 동작합니다. 예약에서는 PC 제어와 터미널을 끕니다.': text===BRIEF?'오늘 일정과 할 일, 연결한 메일함별 미확인 메일 최대 5건을 읽습니다.':'각 요청은 이전 대화 없이 순서대로 실행됩니다. 앱을 다시 열면 남은 요청은 중단됩니다.')}</p>
      </div>
      <div className="overflow-y-auto px-5 flex-1">
        {!jobs.length && <p className="mt-10 text-center text-base-600 dark:text-base-400">아직 맡긴 작업이 없습니다.</p>}
        {jobs.map(j=><article key={j.id} className="py-4 border-b hairline space-y-2">
          <div className="flex items-center gap-2 text-xs text-base-600 dark:text-base-400">
            <span>{labels[j.state]}</span><span>{new Date(j.time).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span>
            <div className="flex-1"/>
            {j.state==='running'?<button className="text-red-500" onClick={stop}>중단</button>:<>
              {j.state!=='waiting'&&<button onClick={()=>{setText(j.prompt);setDaily(false);setError('')}}>다시 작성</button>}
              <button onClick={()=>remove(j.id)}>{j.state==='waiting'?'취소':'기록 삭제'}</button>
            </>}
          </div>
          <p className="font-medium break-words whitespace-pre-wrap">{j.prompt}</p>
          {j.state==='running'?<p className="text-xs">{status}</p>:j.summary&&<p className="text-xs text-base-600 dark:text-base-400 whitespace-pre-wrap break-words leading-relaxed">{j.summary.replace(/^#+\s+/gm,'').replace(/\*\*/g,'')}</p>}
        </article>)}
      </div>
      <footer className="p-4 flex items-center justify-between border-t hairline text-xs text-base-600 dark:text-base-400">
        <span>전체 결과는 대화에서 확인하세요.</span><button onClick={clear}>완료 기록 지우기</button>
      </footer>
    </aside>
  </div>
}
