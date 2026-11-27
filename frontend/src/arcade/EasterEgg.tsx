import {useEffect,useState,type ComponentType,type RefObject} from 'react';
export type ArcadeProps={onClose:()=>void;monitor?:boolean;readOnly?:boolean};
export function EasterEgg({monitor=false,readOnly=false,agendaSearch,onShortcutSearch}:{
  monitor?:boolean;
  readOnly?:boolean;
  agendaSearch?:RefObject<HTMLInputElement|null>;
  onShortcutSearch?:()=>void;
}){
  const [Screen,setScreen]=useState<ComponentType<ArcadeProps>|null>(null);
  useEffect(()=>{
    if(Screen)return;
    let word='',last=0,pending=false,alive=true;
    const key=(e:KeyboardEvent)=>{
      const target=e.target;
      if(!(target instanceof Element))return;
      const search=agendaSearch?.current;
      const continuingSearch=search && target===search && word && 'creditos'.startsWith(word);
      if(e.repeat||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||
        (!continuingSearch && target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="dialog"],dialog'))){word='';return;}
      if(e.key.length!==1){word='';return;}
      const now=performance.now();if(now-last>1800)word='';last=now;
      word=(word+e.key.toLowerCase()).slice(-8);
      if(word==='creditos'&&!pending){
        e.preventDefault();
        word='';pending=true;
        void import('./Arcade').then(m=>{
          if(!alive)return;
          if(continuingSearch || search?.value.toLowerCase()==='credito')onShortcutSearch?.();
          setScreen(()=>m.default);
        }).catch(()=>{pending=false;});
      }
    };
    window.addEventListener('keydown',key,true);
    return()=>{alive=false;window.removeEventListener('keydown',key,true);};
  },[Screen,agendaSearch,onShortcutSearch]);
  return Screen?<Screen monitor={monitor} readOnly={readOnly} onClose={()=>setScreen(null)}/>:null;
}
