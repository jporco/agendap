import { createRoot } from "react-dom/client";
import { useState } from "react";
import { ClientOverview, ClientEmailCounter } from "../../src/clientOverview";
import { ServiceQuotas } from "../../src/serviceQuotas";
import type { Client } from "../../src/types";
import "../../src/styles.css";
document.documentElement.dataset.theme=new URLSearchParams(location.search).get("theme")||"light";
function Fixture(){const [view,setView]=useState(false);return <main style={{padding:16,maxWidth:1100,margin:"auto"}}><button onClick={()=>setView(true)}>Abrir cliente</button><ClientEmailCounter/>{view&&<ClientOverview clientId={1} onClose={()=>setView(false)}/>}<ServiceQuotas editable clients={[{id:1,active:true,data:{name:"Cliente Um"}},{id:2,active:true,data:{name:"Cliente Dois"}}] as Client[]} onChange={async()=>{document.body.dataset.refreshed="true";}}/></main>};createRoot(document.getElementById("root")!).render(<Fixture/>);
