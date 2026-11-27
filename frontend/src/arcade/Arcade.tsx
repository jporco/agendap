import {useCallback,useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {api} from '../api';
import {Game,type Action} from './engine';
import type {ArcadeProps} from './EasterEgg';
import './arcade.css';
type Scores={leaders:{name:string;score:number;user_id:number}[];history:{name:string;score:number;lines:number;level:number;at:string}[]};
const fmt=(n:number)=>n.toLocaleString('pt-BR');
export default function Arcade({onClose,monitor=false,readOnly=false}:ArcadeProps){
  const dialog=useRef<HTMLDialogElement>(null),canvas=useRef<HTMLCanvasElement>(null),game=useRef<Game|null>(null),ticket=useRef(''),mounted=useRef(true);
  const [revealed,reveal]=useState(false),[state,setState]=useState<'idle'|'starting'|'playing'|'paused'|'finished'>('idle');
  const [revision,render]=useState(0),[scores,setScores]=useState<Scores>({leaders:[],history:[]}),[tab,setTab]=useState<'leaders'|'history'>('leaders');
  const [message,setMessage]=useState(''),[saved,setSaved]=useState(false),[saving,setSaving]=useState(false),[closing,setClosing]=useState(false);
  const phase=useRef(state);phase.current=state;const savingRef=useRef(false);
  const request=useCallback(<T,>(path:string,body?:unknown)=>api<T>('/api/arcade/'+path+'/',{headers:monitor?{'X-Agenda-Monitor':'1'}:{},...(body!==undefined?{method:'POST',body:JSON.stringify(body)}:{})}),[monitor]);
  const loadScores=useCallback(()=>request<Scores>('scores').then(s=>{if(mounted.current)setScores(s);}).catch(()=>{if(mounted.current)setMessage('Não foi possível atualizar o placar.');}),[request]);
  useEffect(()=>{mounted.current=true;const previous=document.activeElement as HTMLElement;dialog.current?.showModal();dialog.current?.focus();return()=>{mounted.current=false;dialog.current?.close();previous?.focus?.();};},[]);
  useEffect(()=>{if(revealed)void loadScores();},[revealed,loadScores]);
  const persist=useCallback(async()=>{
    if(!game.current||readOnly||saved)return true;
    if(savingRef.current)return false;
    savingRef.current=true;setSaving(true);setMessage('Salvando partida…');
    try{await request('finish',{ticket:ticket.current,actions:game.current.actions});if(mounted.current){setSaved(true);setMessage('Partida salva no histórico.');void loadScores();}return true;}
    catch{if(mounted.current)setMessage('Sem confirmação do servidor. Tente salvar novamente antes de sair.');return false;}
    finally{savingRef.current=false;if(mounted.current)setSaving(false);}
  },[request,readOnly,saved,loadScores]);
  const close=useCallback(async()=>{
    phase.current='finished';setState('finished');
    if(!await persist())return;
    setClosing(true);
  },[persist]);
  useEffect(()=>{if(!closing)return;const id=window.setTimeout(onClose,220);return()=>clearTimeout(id);},[closing,onClose]);
  const start=async()=>{
    if(phase.current==='starting'||savingRef.current)return;
    phase.current='starting';setState('starting');setMessage('');setSaved(false);
    try{const run=readOnly?{seed:crypto.getRandomValues(new Uint32Array(1))[0],ticket:''}:await request<{seed:number;ticket:string}>('start',{});
      if(!mounted.current)return;ticket.current=run.ticket;game.current=new Game(run.seed);setState('playing');phase.current='playing';render(n=>n+1);dialog.current?.focus();
    }catch{if(mounted.current){setMessage('Não foi possível iniciar. Tente novamente.');setState('idle');phase.current='idle';}}
  };
  const act=useCallback((action:Action)=>{if(phase.current!=='playing'||!game.current)return;game.current.act(action);render(n=>n+1);if(game.current.over||game.current.actions.length>=10000){phase.current='finished';setState('finished');}},[]);
  useEffect(()=>{if(state==='finished'&&game.current&&!saved&&!savingRef.current)void persist();},[state,persist,saved]);
  const pause=useCallback(()=>setState(s=>{const next=s==='playing'?'paused':s==='paused'?'playing':s;phase.current=next;return next;}),[]);
  useEffect(()=>{
    let space=0;
    const key=(e:KeyboardEvent)=>{
      // The top-layer screen owns its keys, never the agenda beneath it.
      e.stopImmediatePropagation();
      if(e.code==='Escape'){e.preventDefault();void close();return;}
      if(!revealed&&e.code==='Space'){e.preventDefault();if(e.repeat)return;const now=performance.now();if(space&&now-space<=400){reveal(true);space=0;}else space=now;return;}
      if(!revealed||e.ctrlKey||e.altKey||e.metaKey)return;
      const action=({ArrowLeft:'L',ArrowRight:'R',ArrowUp:'T',ArrowDown:'D',Space:'H'} as Record<string,Action>)[e.code];
      if(action){e.preventDefault();if(!e.repeat||action==='L'||action==='R'||action==='D')act(action);}
      if(e.code==='KeyP'&&!e.repeat){e.preventDefault();pause();}
    };
    window.addEventListener('keydown',key,true);
    const hidden=()=>{if(document.hidden||!document.hasFocus())setState(s=>{if(s==='playing'){phase.current='paused';return 'paused';}return s;});};
    window.addEventListener('blur',hidden);document.addEventListener('visibilitychange',hidden);
    return()=>{window.removeEventListener('keydown',key,true);window.removeEventListener('blur',hidden);document.removeEventListener('visibilitychange',hidden);};
  },[revealed,act,pause,close]);
  const delay=game.current?.dropDelay;
  useEffect(()=>{
    if(state!=='playing'||delay===undefined)return;
    const id=window.setInterval(()=>act('D'),delay);return()=>clearInterval(id);
  },[state,act,delay]);
  useEffect(()=>{
    const ctx=canvas.current?.getContext('2d');if(!ctx)return;
    const cells=game.current?.cells()||Array(200).fill(0);ctx.fillStyle='#101b18';ctx.fillRect(0,0,240,480);
    const colors=['#172520','#8dd9b0','#d5dd86','#a1b7dd','#7fcbb8','#dbab87','#bd9ad3','#d2c9a2'];
    cells.forEach((v,i)=>{const x=i%10*24,y=Math.floor(i/10)*24;ctx.fillStyle=colors[v];ctx.fillRect(x+1,y+1,22,22);if(v){ctx.fillStyle='#ffffff35';ctx.fillRect(x+3,y+3,18,3);ctx.fillStyle='#00000035';ctx.fillRect(x+3,y+18,18,3);}});
  },[revision,revealed]);
  const g=game.current;
  return createPortal(<dialog ref={dialog} tabIndex={-1} aria-labelledby="arcade-title" className={`arcade-screen ${revealed?'is-revealed':''} ${closing?'is-closing':''}`} onCancel={e=>{e.preventDefault();void close();}}>
    <button className="arcade-close" aria-label="Fechar créditos" onClick={()=>void close()} disabled={saving}>×</button>
    <header className="arcade-credit"><span className="arcade-kicker">.COM INFORMÁTICA · 2026</span><h1 id="arcade-title">Desenvolvido por <strong>Luã Jesus</strong></h1><p>para .Com Informatica - 2026</p>{!revealed&&<small>Alguns espaços escondem boas surpresas.</small>}</header>
    {revealed&&<section className="arcade-content" aria-label="Jogo de blocos">
      <div className="arcade-game">
        <div className="arcade-heading"><h2>TETRIS <small>CLÁSSICO</small></h2><span>Nível {g?.level??1}</span></div>
        <div className="arcade-stats"><span>PONTOS <b>{fmt(g?.score||0)}</b></span><span>LINHAS <b>{g?.lines||0}</b></span><span>PRÓXIMA <span className="arcade-next" aria-label="Próxima peça">{g?.preview().map((r,j)=><span key={j}>{r.map((v,i)=><i key={i} style={{opacity:v?1:0}}/>)}</span>)||'—'}</span></span></div>
        <div className="arcade-board"><canvas ref={canvas} width={240} height={480} aria-label="Tabuleiro de Tetris, 10 colunas e 20 linhas"/>{state!=='playing'&&<div className="arcade-board-overlay"><b>{state==='paused'?'Pausa':state==='finished'?'Fim de partida':state==='starting'?'Preparando…':'Uma pausa para jogar'}</b><span>{state==='paused'?'Pressione P para continuar':state==='finished'?`${fmt(g?.score||0)} pontos`:'Complete linhas. Supere seu recorde.'}</span></div>}</div>
        <div className="arcade-actions">{(state==='idle'||state==='starting'||state==='finished')?<button disabled={state==='starting'||saving||!!g&&!saved&&!readOnly} onClick={()=>void start()}>{g?'Jogar novamente':'Iniciar partida'}</button>:<><button onClick={pause}>{state==='paused'?'Continuar':'Pausar'}</button><button onClick={()=>{phase.current='finished';setState('finished');}}>Encerrar</button></>}</div>
        <div className="arcade-touch" aria-label="Controles do jogo">{(['L','T','R','D','H'] as Action[]).map((a,i)=><button key={a} disabled={state!=='playing'} onClick={()=>act(a)} aria-label={['Mover à esquerda','Girar peça','Mover à direita','Descer','Soltar peça'][i]}>{['←','↻','→','↓','⤓'][i]}</button>)}</div>
        <p className="arcade-help">← → mover · ↑ girar · ↓ descer<br/>Espaço soltar · P pausar · Esc sair</p>
      </div>
      <aside className="arcade-results"><div className="arcade-tabs"><button aria-pressed={tab==='leaders'} onClick={()=>setTab('leaders')}>Ranking</button><button aria-pressed={tab==='history'} onClick={()=>setTab('history')}>Histórico</button></div>
        <p className="arcade-caption">{tab==='leaders'?'Melhor pontuação de cada usuário':'Últimas 20 partidas da equipe'}</p>
        <ol className="arcade-score-list">{tab==='leaders'?scores.leaders.map((r,i)=><li key={r.user_id}><span className="arcade-rank">{String(i+1).padStart(2,'0')}</span><span>{r.name}</span><b>{fmt(r.score)}</b></li>):scores.history.map((r,i)=><li key={i}><span>{r.name}<small>{new Date(r.at).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'})} · {r.lines} linhas · Nível {r.level}</small></span><b>{fmt(r.score)}</b></li>)}</ol>
        {!scores[tab].length&&<p className="arcade-caption">Ainda sem partidas registradas.</p>}
        {readOnly&&<p className="arcade-caption">Modo somente visualização: jogo local, sem registrar pontuação.</p>}
        <p className="arcade-message" role="status">{message}</p>
        {state==='finished'&&!saved&&g&&!readOnly&&<div className="arcade-actions"><button disabled={saving} onClick={()=>void persist()}>Tentar salvar novamente</button><button disabled={saving} onClick={()=>setClosing(true)}>Sair sem salvar</button></div>}
      </aside>
    </section>}
  </dialog>,document.body);
}
