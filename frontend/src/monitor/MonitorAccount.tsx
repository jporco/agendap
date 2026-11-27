import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Panel,Field,PasswordInput,ErrorBox,Submit} from '../components';
import {setCsrf} from '../api';
import {monitorApi} from './api';
import './account.css';
export function MonitorAccount({onLeave}:{onLeave:()=>void}){
 const [menu,setMenu]=useState<{x:number;y:number}|null>(null),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[done,setDone]=useState(false),[error,setError]=useState('');
 const [password,setPassword]=useState(''),[confirm,setConfirm]=useState('');
 const menuRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(!menu)return;menuRef.current?.querySelector('button')?.focus();
  const outside=(e:PointerEvent)=>{if(!menuRef.current?.contains(e.target as Node))setMenu(null);};
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape'||e.key==='Tab')setMenu(null);};
  const close=()=>setMenu(null);
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key);window.addEventListener('resize',close);window.addEventListener('scroll',close,true);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key);window.removeEventListener('resize',close);window.removeEventListener('scroll',close,true);};
 },[menu]);
 const show=(x:number,y:number)=>setMenu({x:Math.max(8,Math.min(x,window.innerWidth-190)),y:Math.max(8,Math.min(y,window.innerHeight-60))});
 return <><button type="button" className="monitor-leave" onClick={onLeave} aria-haspopup="menu" title="Sair · botão direito para opções da conta" onContextMenu={e=>{e.preventDefault();show(e.clientX,e.clientY);}} onKeyDown={e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){e.preventDefault();const r=e.currentTarget.getBoundingClientRect();show(r.left,r.bottom);}}}>Sair</button>
 {menu&&createPortal(<div ref={menuRef} className="monitor-account-menu" role="menu" aria-label="Minha conta" style={{left:menu.x,top:menu.y}}><button role="menuitem" onClick={()=>{setMenu(null);setError('');setDone(false);setOpen(true);}}>Alterar senha</button></div>,document.body)}
 {open&&<Panel title="Alterar minha senha" onClose={()=>{if(!busy){setOpen(false);setPassword('');setConfirm('');}}}>
 <form className="panel-body monitor-password-form" onSubmit={async e=>{e.preventDefault();if(busy||done)return;setError('');if(password!==confirm){setError('As senhas não coincidem.');return;}setBusy(true);try{const r=await monitorApi<{csrf:string}>('/api/profile/password/',{method:'POST',body:JSON.stringify({new_password:password,confirmation:confirm})});setCsrf(r.csrf);setPassword('');setConfirm('');setDone(true);}catch(e){setError(e instanceof Error?e.message:'Não foi possível alterar a senha.');}finally{setBusy(false);}}}>
 {done?<p role="status">Senha alterada com sucesso.</p>:<><Field label="Nova senha"><PasswordInput value={password} onChange={e=>{setPassword(e.target.value);setError('');}} autoComplete="new-password" minLength={8} maxLength={128} required disabled={busy}/></Field><Field label="Confirmar nova senha"><PasswordInput value={confirm} onChange={e=>{setConfirm(e.target.value);setError('');}} autoComplete="new-password" maxLength={128} required disabled={busy}/></Field><p className="muted">Use pelo menos 8 caracteres. Evite senhas comuns.</p><ErrorBox message={error}/></>}
 <div className="dialog-actions"><button type="button" className="button secondary" disabled={busy} onClick={()=>{setOpen(false);setPassword('');setConfirm('');}}>{done?'Fechar':'Cancelar'}</button>{!done&&<Submit busy={busy}>Salvar senha</Submit>}</div>
 </form></Panel>}
 </>;
}
