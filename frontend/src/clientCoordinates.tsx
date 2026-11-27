import {useEffect, useState} from "react";
import {MapPin,Check,X} from "lucide-react";
import {api,send} from "./api";
import type {ClientAddress} from "./types";
import "./clientCoordinates.css";
type Point=ClientAddress&{latitude:number|null;longitude:number|null;located:boolean};
type Candidate={label?:string;latitude:number;longitude:number;city?:string};
export function CoordinateStatus({rows=[]}:{rows?:Point[]}) {
 const count=rows.filter(r=>r.located).length,complete=rows.length>0&&count===rows.length;
 return <span className={`client-coordinate-status ${complete?"located":"missing"}`} title={rows.map(r=>`${r.label}: ${r.located?"localizado":"sem coordenadas"}`).join("\n")||"Endereço não informado"}>
 {complete?<Check size={16}/>:<X size={16}/>}<span>{rows.length>1?`${count}/${rows.length}`:complete?"OK":""}</span></span>;
}
export function ClientCoordinates({
 client,
 address,
 id,
 enabled,
 onSaved,
 mapLatitude,
 mapLongitude,
}:{
 client:number;
 address:string;
 id:string;
 enabled:boolean;
 onSaved?:()=>void;
 mapLatitude?:string;
 mapLongitude?:string;
}) {
 const [open,setOpen]=useState(false),[latitude,setLatitude]=useState(""),[longitude,setLongitude]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[candidates,setCandidates]=useState<Candidate[]>();
 const canLocate=enabled&&!!address.trim()&&client>0;
 useEffect(()=>{
  if(mapLatitude==null||mapLongitude==null||!open)return;
  setLatitude(mapLatitude);setLongitude(mapLongitude);setMessage("");setCandidates(undefined);
 },[mapLatitude,mapLongitude,open]);
 async function load(){
  if(open){setOpen(false);return;}
  setOpen(true);setBusy(true);setError("");setMessage("");setCandidates(undefined);
  try{
   if(!address.trim())throw Error("Informe o endereço para localizar.");
   const rows=await api<Point[]>(`/api/clients/${client}/coordinates/`);
   const row=rows.find(r=>r.id===id&&r.address===address);
   setLatitude(String(row?.latitude??""));
   setLongitude(String(row?.longitude??""));
   if(!row) setMessage("Endereço ainda não salvo no cadastro. Busque e grave as coordenadas normalmente.");
  }catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 }
 return <div className="client-coordinate-control">
 <button type="button" className="button secondary compact" title="Conferir ou ajustar coordenadas deste endereço" disabled={!address.trim()||client<=0} onClick={()=>void load()}><MapPin size={14}/>Localização</button>
 {open&&<div className="client-coordinate-editor">
 <label>Latitude<input type="number" step="any" min="-90" max="90" value={latitude} disabled={!canLocate||busy} onChange={e=>{setLatitude(e.target.value);setMessage("");}}/></label>
 <label>Longitude<input type="number" step="any" min="-180" max="180" value={longitude} disabled={!canLocate||busy} onChange={e=>{setLongitude(e.target.value);setMessage("");}}/></label>
 {canLocate&&<button type="button" className="button secondary compact" disabled={busy} onClick={async()=>{setBusy(true);setError("");setMessage("");setCandidates(undefined);try{const result=await send<{point?:{latitude:number;longitude:number;city?:string};state:string;candidates?:Candidate[]}>(`/api/clients/${client}/coordinates/`,{address_id:id,address});if(result.point){setLatitude(String(result.point.latitude));setLongitude(String(result.point.longitude));setMessage(result.state==="automatic"?"Localização encontrada. Confira e salve.":"Localização aproximada. Confira as coordenadas antes de salvar.");}else if(result.candidates?.length){setCandidates(result.candidates);setMessage("Selecione uma correspondência ou informe as coordenadas.");}else setMessage("Não foi possível localizar automaticamente. Informe as coordenadas manualmente.");}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Buscar endereço</button>}
 {canLocate&&<button type="button" className="button primary compact" disabled={busy||latitude===""||longitude===""} onClick={async()=>{setBusy(true);setError("");try{await send(`/api/clients/${client}/coordinates/`,{address_id:id,address,latitude:Number(latitude),longitude:Number(longitude)},"PATCH");setMessage("Coordenadas salvas.");onSaved?.();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Salvar coordenadas</button>}
 {latitude&&longitude&&<a className="button secondary compact" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${encodeURIComponent(latitude)}&mlon=${encodeURIComponent(longitude)}#map=18/${encodeURIComponent(latitude)}/${encodeURIComponent(longitude)}`}>Conferir no mapa</a>}
 {!!candidates?.length&&<div className="client-coordinate-candidates">{candidates.map(row=><button type="button" key={`${row.latitude},${row.longitude}`} className="button secondary compact" onClick={()=>{setLatitude(String(row.latitude));setLongitude(String(row.longitude));setCandidates(undefined);setMessage("");}}>{row.label||`${row.latitude}, ${row.longitude}`}</button>)}</div>}
 {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
 </div>}
 </div>;
}
