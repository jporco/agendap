import {useEffect,useRef,useState} from 'react';
import {api,dateTime,send} from './api';
import type {User} from './types';
type Row={id:string;body:string;sender:number;sender_name:string;created_at:string;can_reply:boolean;state:string;[key:string]:unknown};
export function MessageThread({id,sourceId,user,onReply}:{id:string;sourceId?:string;user:User;onReply:(row:Row)=>void}){
 const acknowledged=useRef(new Set<string>());
 const [rows,setRows]=useState<Row[]>([]),[offset,setOffset]=useState(0),[next,setNext]=useState<number|null>(null),[error,setError]=useState('');
 useEffect(()=>{setOffset(0);setRows([]);},[id]);
 useEffect(()=>{let alive=true;const load=()=>api<{results:Row[];next:number|null}>(`/api/team-messages/?thread=${id}&offset=${offset}`).then(result=>{if(alive){setRows(old=>{const map=new Map((offset?old:[]).map(r=>[r.id,r]));result.results.forEach(r=>map.set(r.id,r));return [...map.values()].sort((a,b)=>a.created_at.localeCompare(b.created_at));});setNext(result.next);setError('');}}).catch(e=>{if(alive)setError(e.message);});void load();const t=setInterval(()=>void load(),10000);return()=>{alive=false;clearInterval(t);};},[id,offset]);
 useEffect(()=>{if(user.read_only||document.hidden)return;const incoming=rows.filter(r=>r.sender!==user.id&&!acknowledged.current.has(r.id));if(!incoming.length)return;const at=new Date().toISOString();void send<{accepted:string[]}>('/api/team-messages/receipts/',{receipts:incoming.map(r=>({id:r.id,delivered_at:at,viewed_at:at}))}).then(r=>r.accepted.forEach(id=>acknowledged.current.add(id))).catch(()=>{});},[rows,user.id,user.read_only]);
 const others=rows.filter(r=>r.id!==id&&(!sourceId||r.id!==sourceId)&&r.state!=='deleted');
 if(!others.length&&!error&&next===null)return null;
 return <section className="message-thread" aria-label="Histórico da conversa"><h3>Outras mensagens da conversa</h3>{error&&<p role="alert">{error}</p>}{others.map(row=><article key={row.id}><strong>{row.sender===user.id?'Você':row.sender_name}</strong><small>{dateTime(row.created_at)}{row.state==='cancelled'?' · Cancelado':''}</small><p>{row.body}</p>{row.can_reply&&!user.read_only&&<button className="button secondary compact" onClick={()=>onReply(row)}>Responder</button>}</article>)}{next!==null&&<button className="button secondary" onClick={()=>setOffset(next)}>Carregar mensagens anteriores</button>}</section>;
}
