"use client";
import {useEffect,useRef,useState,type FormEvent,type ReactNode} from "react";
import {QueryClient,QueryClientProvider,useQuery,useQueryClient} from "@tanstack/react-query";

type User={id:string;email:string;role:string};
type Ship={id:string;reference:string;origin:string;destination:string;load:number;state:string;due_at:string;latest_lat?:number;latest_lon?:number};
type Vehicle={id:string;plate:string;capacity:number;state:string;busy:boolean;reason?:string};
type Directory={people:{id:string;email:string;role:string}[];vehicles:Vehicle[]};
type Detail=Ship&{timeline:{state:string;created_at:string}[];proof?:{recipient:string;note:string;filename?:string};position?:{lat:number;lon:number;recorded_at:string}};
type Action=(path:string,body:object,success?:string)=>Promise<boolean>;
const root="/api/v1", val=(data:FormData,key:string)=>String(data.get(key)??"");
let refreshing:Promise<Response>|null=null;
async function request<T>(path:string,body?:object,retry=true):Promise<T>{
 const response=await fetch(root+path,body===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
 if(response.status===401&&retry&&!path.startsWith("/auth/")){
  refreshing??=fetch(root+"/auth/refresh",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}).finally(()=>{refreshing=null;});
  if((await refreshing).ok)return request<T>(path,body,false);
 }
 if(response.status===204)return undefined as T;
 const data=await response.json();if(!response.ok)throw Error(data.error??"Request failed.");return data;
}
function useData<T>(path:string,on=true,poll=false){return useQuery({queryKey:[path],queryFn:()=>request<T>(path),enabled:on,retry:false,refetchInterval:poll?4000:false});}
function Panel({title,children}:{title:string;children:ReactNode}){return <section className="panel" aria-label={title}><h2>{title}</h2>{children}</section>;}
function Field({name,label,type="text",initial,step}:{name:string;label:string;type?:string;initial?:string;step?:string}){return <label>{label}<input name={name} type={type} defaultValue={initial} step={step} required/></label>;}
function Pick({name,label,options}:{name:string;label:string;options:[string,string][]}){return <label>{label}<select name={name} required defaultValue=""><option value="">Choose…</option>{options.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>;}
function send(action:Action,path:string,data:(f:FormData)=>object,message?:string){return (event:FormEvent<HTMLFormElement>)=>{event.preventDefault();const form=event.currentTarget;void action(path,data(new FormData(form)),message).then(ok=>{if(ok)form.reset();});};}
const name=(state:string)=>state.replaceAll("_"," ");
function MapBoard({shipments,selected,select}:{shipments:Ship[];selected:string;select:(id:string)=>void}){
 const canvas=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  const c=canvas.current?.getContext("2d");if(!c)return;
  const w=900,h=500;c.fillStyle="#e9edda";c.fillRect(0,0,w,h);
  c.fillStyle="#d3e5d3";for(const [x,y,a,b] of [[30,40,130,90],[535,49,126,80],[195,330,112,90],[475,350,74,60]])c.fillRect(x,y,a,b);
  c.lineCap="round";c.lineWidth=12;c.strokeStyle="#f9f6e8";
  for(let x=-200;x<950;x+=62){c.beginPath();c.moveTo(x,0);c.lineTo(x+215,h);c.stroke();}
  for(let y=-100;y<650;y+=57){c.beginPath();c.moveTo(0,y);c.lineTo(w,y-90);c.stroke();}
  c.strokeStyle="#a2c8ca";c.lineWidth=24;c.beginPath();c.moveTo(700,-25);c.bezierCurveTo(790,130,565,235,796,345);c.bezierCurveTo(850,391,841,470,800,513);c.stroke();
  c.fillStyle="#a8cccf";c.beginPath();c.moveTo(828,0);c.lineTo(w,0);c.lineTo(w,h);c.lineTo(857,h);c.bezierCurveTo(895,332,820,255,850,160);c.closePath();c.fill();
  c.strokeStyle="#537b52";c.lineWidth=4;c.setLineDash([8,7]);c.beginPath();c.moveTo(182,366);c.lineTo(317,311);c.lineTo(373,222);c.lineTo(557,188);c.stroke();c.setLineDash([]);
  c.fillStyle="#526554";c.font="14px system-ui";c.fillText("CENTRAL WAREHOUSE",88,392);c.fillText("RIVER NORTH",543,151);c.fillText("WEST LOOP",340,199);
 },[]);
 return <section className="panel mapbox" aria-label="Simulated dispatch map"><canvas ref={canvas} width={900} height={500} aria-hidden="true"/><div className="map-title"><strong>Dispatch map</strong><p className="tabsnote">Simulated coverage · Chicago</p></div>
 {shipments.filter(s=>s.latest_lat!=null&&s.latest_lon!=null).map((s,i)=><button key={s.id} className="marker" style={{left:Math.max(12,Math.min(84,42+(s.latest_lon!+87.645)*700))+"%",top:Math.max(17,Math.min(83,49-(s.latest_lat!-41.88)*700))+"%"}} aria-label={s.reference+" map marker"} aria-pressed={s.id===selected} onClick={()=>select(s.id)}>{i+1}</button>)}
 <div className="legend tabsnote">● Latest recorded positions · Dashed line is illustrative</div></section>;
}
function Portal(){
 const query=useQueryClient();
 const [tab,setTab]=useState("Dispatch"),[selected,setSelected]=useState(""),[status,setStatus]=useState(""),[busy,setBusy]=useState(false);
 const [creating,setCreating]=useState(false);
 const registration=useData<{registrationEnabled:boolean}>("/auth/config");
 const session=useData<User>("/me"),user=session.data;
 const dispatch=!!user&&["dispatcher","admin"].includes(user.role);
 const list=useData<Ship[]>("/shipments",!!user,true);
 const direct=useData<Directory>("/directory",dispatch);
 const stats=useData<{shipments:number;moving:number;delivered:number;delayed:number}>("/analytics",!!user&&["dispatcher","admin","warehouse"].includes(user.role),true);
 const action:Action=async(path,body,message="Saved.")=>{
  setBusy(true);setStatus("");
  try{await request(path,body);
   if(path==="/auth/logout"){query.clear();query.setQueryData(["/me"],null);setSelected("");setTab("Dispatch");}
   else await query.invalidateQueries();
   setStatus(message);return true;
  }catch(error){setStatus((error as Error).message);return false;}finally{setBusy(false);}
 };
 if(session.isPending)return <main className="workspace">Loading…</main>;
 if(!user)return <main className="login"><div className="brand"><span>↗</span>RouteSphere</div><Panel title={creating?"Create a customer account":"Sign in"}><form key={String(creating)} onSubmit={send(action,creating?"/auth/register":"/auth/login",f=>({email:val(f,"email"),password:val(f,"password")}),"")}><Field name="email" label="Email address" type="email"/><Field name="password" label="Password" type="password"/>{creating&&<p>Use a password with at least 12 characters.</p>}<button className="primary" disabled={busy}>{creating?"Create account":"Sign in"}</button>{registration.data?.registrationEnabled&&<button type="button" disabled={busy} onClick={()=>{setCreating(!creating);setStatus("");}}>{creating?"Back to sign in":"Create an account"}</button>}</form>{status&&<p className="status space" role="status">{status}</p>}</Panel></main>;
 const menu=["Dispatch",...(dispatch?["New shipment","Route planning","Notifications"]:[]),...(["admin","dispatcher","warehouse"].includes(user.role)?["Fleet"]:[])];
 const shipments=list.data??[];
 const deskTitle=user.role==="driver"?"Driver tasks":user.role==="customer"?"Track shipments":user.role==="warehouse"?"Warehouse queue":"Dispatch board";
 return <><header className="mast"><div className="bar"><div className="brand"><span>↗</span>RouteSphere</div><nav className="nav" aria-label="Workspace">{menu.map(t=><button key={t} aria-current={t===tab?"page":undefined} onClick={()=>{setTab(t);setStatus("");}}>{t==="Dispatch"?deskTitle:t}</button>)}</nav><div className="account"><span className="tag">{user.role}</span><button className="secondary" disabled={busy} onClick={()=>void action("/auth/logout",{},"Signed out.")}>Sign out</button></div></div></header>
 <main className="workspace"><div className="heading"><div><h1>{tab==="Dispatch"?deskTitle:tab}</h1>{tab==="Dispatch"&&<p className="caption">Shipment progress, delivery windows and recorded positions.</p>}</div>{dispatch&&tab==="Dispatch"&&<button className="primary" onClick={()=>setTab("New shipment")}>New shipment</button>}</div>
 {status&&<p className="status" role="status">{status}</p>}
 {tab==="Dispatch"&&<>{stats.data&&<div className="metrics">{([["Total shipments",stats.data.shipments],["In transit",stats.data.moving],["Delivered",stats.data.delivered],["Delayed",stats.data.delayed]] as const).map(([label,value])=><div className="metric" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>}
 <div className={dispatch?"dispatch":"stack"}>{dispatch&&<MapBoard shipments={shipments} selected={selected} select={setSelected}/>}<section className="panel queue" aria-label="Shipment queue"><h2>Shipment queue</h2>{list.isError&&<p role="alert">{list.error.message}</p>}{!shipments.length&&<p>No visible shipments.</p>}{shipments.map(s=><button className="queue-item" key={s.id} aria-pressed={selected===s.id} onClick={()=>setSelected(s.id)}><div className="lineup"><strong>{s.reference}</strong><span className={"tag "+s.state}>{name(s.state)}</span></div><p>{s.destination}</p><p className="caption">{s.load} units · due {new Date(s.due_at).toLocaleString()}</p></button>)}</section></div>
 {selected&&<div className="space"><Shipment key={selected} id={selected} role={user.role} directory={direct.data} action={action} busy={busy}/></div>}</>}
 {tab==="New shipment"&&dispatch&&<Panel title="Shipment details"><form onSubmit={send(action,"/shipments",f=>({reference:val(f,"reference"),customerId:val(f,"customer"),origin:val(f,"origin"),destination:val(f,"destination"),lat:Number(val(f,"lat")),lon:Number(val(f,"lon")),load:Number(val(f,"load")),dueAt:new Date(val(f,"due")).toISOString()}),"Shipment created.")}><div className="grid"><Field name="reference" label="Reference"/><Pick name="customer" label="Customer" options={(direct.data?.people??[]).filter(p=>p.role==="customer").map(p=>[p.id,p.email])}/><Field name="origin" label="Origin" initial="Central warehouse"/><Field name="destination" label="Destination"/><Field name="lat" label="Latitude" type="number" step="any" initial="41.883"/><Field name="lon" label="Longitude" type="number" step="any" initial="-87.65"/><Field name="load" label="Load units" type="number" initial="1"/><Field name="due" label="Delivery deadline" type="datetime-local"/></div><button className="primary" disabled={busy}>Create shipment</button></form></Panel>}
 {tab==="Route planning"&&dispatch&&<Planner shipments={shipments} fleet={direct.data?.vehicles??[]}/>}
 {tab==="Fleet"&&<Fleet admin={user.role==="admin"} action={action} busy={busy}/>}
 {tab==="Notifications"&&dispatch&&<Notices admin={user.role==="admin"} action={action} busy={busy}/>}
 </main></>;
}
function Shipment({id,role,directory,action,busy}:{id:string;role:string;directory?:Directory;action:Action;busy:boolean}){
 const path="/shipments/"+id,detail=useData<Detail>(path,true,true),eta=useData<{minutes:number|null}>(path+"/eta",true,true),history=useData<{event_id:string;lat:number;lon:number;recorded_at:string}[]>(path+"/history",["driver","admin","dispatcher"].includes(role),true);
 const [error,setError]=useState("");
 if(detail.isError)return <p role="alert">{detail.error.message}</p>;
 const item=detail.data;if(!item)return <p>Loading shipment…</p>;
 const dispatch=["dispatcher","admin"].includes(role), driver=role==="driver";
 return <div className="grid"><Panel title={item.reference+" activity"}><p>{item.origin} to {item.destination}</p><p className="caption">ETA {eta.data?.minutes==null?"unavailable":eta.data.minutes+" min (simulated)"}</p>{item.timeline.map((t,i)=><p className="line" key={i}>{name(t.state)} · {new Date(t.created_at).toLocaleString()}</p>)}
 {item.proof&&<div className="line"><p>Received by {item.proof.recipient}</p><p>{item.proof.note}</p>{item.proof.filename&&<a href={root+path+"/proof"}>Download proof</a>}</div>}
 {["dispatcher","admin","warehouse"].includes(role)&&<p className="space"><a href={root+path+"/label"}>Download mock label</a></p>}</Panel>
 {dispatch&&item.state==="queued"&&<Panel title="Assign shipment"><form onSubmit={send(action,path+"/assign",f=>({driverId:val(f,"driver"),vehicleId:val(f,"vehicle")}))}><Pick name="driver" label="Driver" options={(directory?.people??[]).filter(p=>p.role==="driver").map(p=>[p.id,p.email])}/><Pick name="vehicle" label="Vehicle" options={(directory?.vehicles??[]).filter(v=>v.state==="ready").map(v=>[v.id,v.plate])}/><button className="primary" disabled={busy}>Assign driver and vehicle</button></form></Panel>}
 {item.state==="assigned"&&(dispatch||role==="warehouse")&&<Panel title="Warehouse loading"><button className="primary" disabled={busy} onClick={()=>void action(path+"/status",{state:"loaded"})}>Mark loaded</button></Panel>}
 {item.state==="loaded"&&(dispatch||driver)&&<Panel title="Departure"><button className="primary" disabled={busy} onClick={()=>void action(path+"/status",{state:"in_transit"})}>Start transit</button></Panel>}
 {(driver||dispatch)&&["assigned","loaded","in_transit","delivered"].includes(item.state)&&<Panel title="Simulated GPS"><form onSubmit={send(action,path+"/gps",f=>({eventId:crypto.randomUUID(),recordedAt:new Date().toISOString(),lat:Number(val(f,"lat")),lon:Number(val(f,"lon"))}),"GPS event recorded.")}><div className="grid"><Field name="lat" label="GPS latitude" type="number" step="any" initial="41.88"/><Field name="lon" label="GPS longitude" type="number" step="any" initial="-87.645"/></div><button className="small" disabled={busy}>Record GPS event</button></form>{history.data?.slice(0,5).map(g=><p className="line" key={g.event_id}>{g.lat}, {g.lon} · {new Date(g.recorded_at).toLocaleTimeString()}</p>)}</Panel>}
 {item.state==="in_transit"&&(driver||dispatch)&&<Panel title="Delivery proof"><form onSubmit={async event=>{event.preventDefault();const f=new FormData(event.currentTarget),file=f.get("file");
 let contents:string|undefined,filename:string|undefined;
 if(file instanceof File&&file.size){if(file.size>1048576){setError("Maximum file size is 1 MiB.");return;}filename=file.name;contents=btoa(Array.from(new Uint8Array(await file.arrayBuffer()),x=>String.fromCharCode(x)).join(""));}
 setError("");await action(path+"/proof",{recipient:val(f,"recipient"),note:val(f,"note"),filename,contents},"Delivered.");
 }}><Field name="recipient" label="Recipient"/><Field name="note" label="Handoff note"/><label>Attachment (optional)<input type="file" name="file"/></label><button className="primary" disabled={busy}>Record delivery</button></form>{error&&<p role="alert">{error}</p>}</Panel>}</div>;
}
function Planner({shipments,fleet}:{shipments:Ship[];fleet:Vehicle[]}){
 const [preview,setPreview]=useState<{distance_km:number;stops:{id:string;eta:string}[]}|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const history=useData<{id:string;result:{distance_km:number;stops:{id:string;eta:string}[]}}[]>("/plans",true,true);
 return <div className="stack"><Panel title="Estimate a route"><form onSubmit={async event=>{event.preventDefault();const f=new FormData(event.currentTarget);setError("");setPreview(null);setBusy(true);
 try{setPreview(await request("/plans",{vehicleId:val(f,"vehicle"),origin:{lat:Number(val(f,"lat")),lon:Number(val(f,"lon"))},shipmentIds:f.getAll("stop")}));}catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }}><Pick name="vehicle" label="Vehicle" options={fleet.filter(v=>v.state==="ready").map(v=>[v.id,v.plate+" · "+v.capacity+" units"])}/><div className="grid"><Field name="lat" label="Start latitude" type="number" step="any" initial="41.88"/><Field name="lon" label="Start longitude" type="number" step="any" initial="-87.65"/></div>
 <fieldset><legend>Queued stops</legend>{shipments.filter(s=>s.state==="queued").map(s=><label key={s.id} className="row"><input type="checkbox" name="stop" value={s.id} style={{width:"auto"}}/>{s.reference} · {s.destination}</label>)}</fieldset><button className="primary" disabled={busy}>Calculate route</button></form>{error&&<p className="status space" role="alert">{error}</p>}</Panel>
 {preview&&<Panel title="Route result"><p>{preview.distance_km} km · straight-line estimate</p>{preview.stops.map((s,i)=><p key={s.id} className="line">{i+1}. {shipments.find(x=>x.id===s.id)?.reference??s.id} · {new Date(s.eta).toLocaleString()}</p>)}</Panel>}
 <Panel title="Saved plans">{history.data?.map(p=><p key={p.id} className="line">{p.result.stops.length} stops · {p.result.distance_km} km</p>)}</Panel></div>;
}
function Fleet({admin,action,busy}:{admin:boolean;action:Action;busy:boolean}){
 const data=useData<Vehicle[]>("/fleet",true,true);
 return <div className="stack">{admin&&<Panel title="Add vehicle"><form onSubmit={send(action,"/fleet",f=>({plate:val(f,"plate"),capacity:Number(val(f,"capacity"))}))}><div className="grid"><Field name="plate" label="Plate"/><Field name="capacity" label="Capacity" type="number"/></div><button className="primary" disabled={busy}>Add vehicle</button></form></Panel>}<Panel title="Vehicle readiness">{data.data?.map(v=><div className="line" key={v.id}><div className="lineup"><strong>{v.plate}</strong><span className="tag">{v.busy?"assigned":v.state}</span></div><p>{v.capacity} units {v.reason&&" · "+v.reason}</p>{admin&&!v.busy&&<form className="space" onSubmit={send(action,"/fleet/"+v.id+"/maintenance",f=>({open:v.state==="ready",reason:v.state==="ready"?val(f,"reason"):"Maintenance completed"}))}>{v.state==="ready"&&<Field name="reason" label="Maintenance reason"/>}<button className="small" disabled={busy}>{v.state==="ready"?"Schedule maintenance":"Close maintenance"}</button></form>}</div>)}</Panel></div>;
}
function Notices({admin,action,busy}:{admin:boolean;action:Action;busy:boolean}){
 const data=useData<{id:string;kind:string;attempts:number;delivered_at?:string;error?:string}[]>("/notices",true,true);
 return <Panel title="Notification outbox">{data.data?.length?data.data.map(n=><div className="line lineup" key={n.id}><span>{n.kind} · {n.delivered_at?"Delivered":n.error??"Queued"} · {n.attempts} attempts</span>{admin&&n.attempts>=5&&!n.delivered_at&&<button className="small" disabled={busy} onClick={()=>void action("/notices/"+n.id+"/retry",{})}>Retry</button>}</div>):<p>No notifications yet.</p>}</Panel>;
}
export default function Page(){const [client]=useState(()=>new QueryClient({defaultOptions:{queries:{staleTime:1200}}}));return <QueryClientProvider client={client}><Portal/></QueryClientProvider>;}
