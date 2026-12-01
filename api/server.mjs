import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import {createHmac,timingSafeEqual,randomUUID} from "node:crypto";
import {z,ZodError} from "zod";
import {pool,one,rows,transaction} from "./db.mjs";
import {authRoutes,currentAccount} from "./auth.mjs";
const app=express(),base="/api/v1";
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const route=f=>(req,res,next)=>Promise.resolve().then(()=>f(req,res)).catch(next);
const uid=z.uuid(), label=z.string().trim().min(1).max(150), lat=z.number().min(-90).max(90), lon=z.number().min(-180).max(180);
const coordinate=z.object({lat,lon}), gps=coordinate.extend({eventId:uid,recordedAt:z.iso.datetime()});
const id=req=>uid.parse(req.params.id);
const allow=(u,...roles)=>{if(!roles.includes(u.role))fail(403,"This action requires a different role.");};
const visibility="($1 IN ('dispatcher','admin','warehouse') OR ($1='driver' AND s.driver_id=$2) OR ($1='customer' AND s.customer_id=$2))";
const get=(p,f)=>app.get(base+p,route(async(req,res)=>res.json(await f(req,req.user))));
const post=(p,f,status=200)=>app.post(base+p,route(async(req,res)=>res.status(status).json(await f(req,req.user))));
async function shipment(db,u,id,lock=false){
 const row=await one(db,`SELECT s.* FROM shipments s WHERE ${visibility} AND s.id=$3 ${lock?"FOR UPDATE":""}`,[u.role,u.id,id]);
 if(!row)fail(404,"Shipment unavailable.");return row;
}
async function processRoute(path,body){
 let result;
 try{result=await fetch((process.env.ANALYTICS_URL??"http://127.0.0.1:44382")+path,{method:"POST",headers:{"Content-Type":"application/json","X-Service-Key":process.env.SERVICE_KEY??""},body:JSON.stringify(body),signal:AbortSignal.timeout(3000)});}
 catch{fail(503,"Route service unavailable.");}
 if(result.status===422)fail(409,"No route satisfies the input constraints.");
 if(!result.ok)fail(503,"Route service unavailable.");
 return result.json();
}
async function ingest(db,item,input){
 if(Date.parse(input.recordedAt)>Date.now()+120000)fail(400,"GPS timestamp is too far in the future.");
 const added=await one(db,"INSERT INTO gps(shipment_id,event_id,recorded_at,lat,lon) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING event_id",[item.id,input.eventId,input.recordedAt,input.lat,input.lon]);
 if(!added){
  const old=await one(db,"SELECT recorded_at,lat,lon FROM gps WHERE shipment_id=$1 AND event_id=$2",[item.id,input.eventId]);
  if(+new Date(old.recorded_at)!==Date.parse(input.recordedAt)||old.lat!==input.lat||old.lon!==input.lon)fail(409,"Event ID already used with different GPS data.");
  return {accepted:true,replayed:true,projected:false};
 }
 const result=await db.query(`INSERT INTO positions VALUES($1,$2,$3) ON CONFLICT(shipment_id) DO UPDATE SET event_id=EXCLUDED.event_id,recorded_at=EXCLUDED.recorded_at
  WHERE (EXCLUDED.recorded_at,EXCLUDED.event_id)>(positions.recorded_at,positions.event_id)`,[item.id,input.eventId,input.recordedAt]);
 return {accepted:true,replayed:false,projected:result.rowCount===1};
}
const log=(db,id,actor,state)=>db.query("INSERT INTO transitions(shipment_id,actor_id,state) VALUES($1,$2,$3)",[id,actor,state]);
app.disable("x-powered-by");
app.use(helmet(),cookieParser(),(req,res,next)=>{
 const start=Date.now();req.requestId=randomUUID();res.set("X-Request-Id",req.requestId).set("Cache-Control","no-store");
 res.on("finish",()=>console.log(JSON.stringify({method:req.method,path:req.path,status:res.statusCode,ms:Date.now()-start})));
 if(req.method==="POST"&&!req.is("application/json"))return next(Object.assign(new Error("Send JSON."),{status:415}));
 next();
},express.json({limit:"2mb",verify(req,_res,bytes){if(req.originalUrl.startsWith(base+"/webhooks/"))req.rawBody=bytes;}}));
app.get("/health",(_req,res)=>res.json({status:"ok"}));
app.get("/ready",route(async(_req,res)=>{await pool.query("SELECT 1 FROM shipments LIMIT 1");res.json({status:"ready"});}));
const windows=new Map();
app.use([base+"/auth/login",base+"/auth/register"],(req,res,next)=>{
 const now=Date.now();for(const [key,v] of windows)if(v.end<=now)windows.delete(key);
 const v=windows.get(req.ip)??{end:now+60000,count:0};v.count++;windows.set(req.ip,v);
 if(v.count>25)return res.status(429).json({error:"Try again in one minute."});next();
});
authRoutes(app,route,fail);
post("/webhooks/gps",req=>{
 const key=process.env.GPS_WEBHOOK_SECRET??"",sig=req.get("X-Route-Signature")?.match(/^(\d{10})\.([a-f0-9]{64})$/);
 if(key.length<32)fail(404,"GPS webhook disabled.");
 if(!sig||!req.rawBody||Math.abs(Date.now()/1000-Number(sig[1]))>300)fail(401,"Invalid signature.");
 const mac=createHmac("sha256",key).update(sig[1]+".").update(req.rawBody).digest();
 if(!timingSafeEqual(mac,Buffer.from(sig[2],"hex")))fail(401,"Invalid signature.");
 const input=gps.extend({shipmentId:uid}).parse(req.body);
 return transaction(async db=>{
  const item=await one(db,"SELECT id,state FROM shipments WHERE id=$1 FOR UPDATE",[input.shipmentId]);
  if(!item)fail(404,"Shipment unavailable.");
  if(!["assigned","loaded","in_transit","delivered"].includes(item.state))fail(409,"Shipment is not assigned.");
  return ingest(db,item,input);
 });
});
app.use(base,(req,_res,next)=>currentAccount(req).then(u=>{if(!u)fail(401,"Sign in to continue.");req.user=u;next();}).catch(next));
get("/me",(_req,u)=>u);
get("/shipments",(req,u)=>{
 const page=z.coerce.number().int().min(1).max(500).parse(req.query.page??1);
 return rows(pool,`SELECT s.id,s.reference,s.origin,s.destination,s.load,s.state,s.due_at,s.driver_id,s.vehicle_id,
 CASE WHEN $1<>'customer' AND $1<>'warehouse' THEN g.lat END AS latest_lat,
 CASE WHEN $1<>'customer' AND $1<>'warehouse' THEN g.lon END AS latest_lon
 FROM shipments s LEFT JOIN positions p ON p.shipment_id=s.id LEFT JOIN gps g ON g.shipment_id=p.shipment_id AND g.event_id=p.event_id
 WHERE ${visibility} ORDER BY s.due_at,s.id LIMIT 100 OFFSET $3`,[u.role,u.id,(page-1)*100]);
});
get("/shipments/:id",async(req,u)=>{
 const item=await shipment(pool,u,id(req));
 const timeline=await rows(pool,"SELECT state,created_at FROM transitions WHERE shipment_id=$1 ORDER BY id",[item.id]);
 const proof=await one(pool,"SELECT recipient,note,filename,created_at FROM proofs WHERE shipment_id=$1",[item.id]);
 const position=["customer","warehouse"].includes(u.role)?null:await one(pool,"SELECT g.lat,g.lon,g.recorded_at FROM positions p JOIN gps g ON g.shipment_id=p.shipment_id AND g.event_id=p.event_id WHERE p.shipment_id=$1",[item.id]);
 delete item.lat;delete item.lon; delete item.customer_id;
 return {...item,timeline,proof,position};
});
get("/directory",async(_req,u)=>{
 allow(u,"dispatcher","admin");
 const people=await rows(pool,"SELECT id,email,role FROM members WHERE role IN ('customer','driver') ORDER BY email");
 return {people,vehicles:await rows(pool,"SELECT * FROM vehicles ORDER BY plate")};
});
post("/shipments",(req,u)=>transaction(async db=>{
 allow(u,"dispatcher","admin");
 const v=coordinate.extend({reference:label,customerId:uid,origin:label,destination:label,load:z.number().int().min(1).max(100000),dueAt:z.iso.datetime()}).parse(req.body);
 if(Date.parse(v.dueAt)<=Date.now())fail(400,"Choose a future delivery deadline.");
 if(!await one(db,"SELECT id FROM members WHERE id=$1 AND role='customer'",[v.customerId]))fail(404,"Customer unavailable.");
 const item=await one(db,"INSERT INTO shipments(reference,customer_id,origin,destination,lat,lon,load,due_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",[v.reference,v.customerId,v.origin,v.destination,v.lat,v.lon,v.load,v.dueAt]);
 await log(db,item.id,u.id,"queued");return item;
}),201);
post("/shipments/:id/assign",(req,u)=>transaction(async db=>{
 allow(u,"dispatcher","admin");
 const v=z.object({driverId:uid,vehicleId:uid}).parse(req.body),s=await shipment(db,u,id(req),true);
 if(s.state==="assigned"&&s.driver_id===v.driverId&&s.vehicle_id===v.vehicleId)return {state:s.state,replayed:true};
 if(s.state!=="queued")fail(409,"Only queued shipments can be assigned.");
 const driver=await one(db,"SELECT id FROM members WHERE id=$1 AND role='driver'",[v.driverId]);
 const vehicle=await one(db,"SELECT * FROM vehicles WHERE id=$1 FOR UPDATE",[v.vehicleId]);
 if(!driver||!vehicle)fail(404,"Driver or vehicle unavailable.");
 if(vehicle.state!=="ready"||vehicle.capacity<s.load)fail(409,"Vehicle is unavailable or exceeds capacity.");
 await db.query("UPDATE shipments SET driver_id=$1,vehicle_id=$2,state='assigned' WHERE id=$3",[driver.id,vehicle.id,s.id]);
 await log(db,s.id,u.id,"assigned");return {state:"assigned"};
}));
post("/shipments/:id/status",(req,u)=>transaction(async db=>{
 const next=z.enum(["loaded","in_transit"]).parse(req.body.state);
 allow(u,...(next==="loaded"?["warehouse","dispatcher","admin"]:["driver","dispatcher","admin"]));
 const s=await shipment(db,u,id(req),true);
 if(s.state===next)return {state:next,replayed:true};
 if(s.state!==(next==="loaded"?"assigned":"loaded"))fail(409,"Invalid shipment transition.");
 await db.query("UPDATE shipments SET state=$1 WHERE id=$2",[next,s.id]);await log(db,s.id,u.id,next);return {state:next};
}));
post("/shipments/:id/gps",(req,u)=>transaction(async db=>{
 allow(u,"driver","dispatcher","admin");const input=gps.parse(req.body);
 const s=await shipment(db,u,id(req),true);
 if(!["assigned","loaded","in_transit","delivered"].includes(s.state))fail(409,"Shipment is not assigned.");
 return ingest(db,s,input);
}));
get("/shipments/:id/history",async(req,u)=>{
 allow(u,"driver","dispatcher","admin");const s=await shipment(pool,u,id(req));
 return rows(pool,"SELECT event_id,recorded_at,received_at,lat,lon FROM gps WHERE shipment_id=$1 ORDER BY recorded_at DESC,event_id DESC LIMIT 200",[s.id]);
});
get("/shipments/:id/eta",async(req,u)=>{
 const s=await shipment(pool,u,id(req));
 const p=await one(pool,"SELECT g.lat,g.lon FROM positions p JOIN gps g ON g.shipment_id=p.shipment_id AND g.event_id=p.event_id WHERE p.shipment_id=$1",[s.id]);
 if(!p||s.state==="delivered")return {minutes:null};
 return processRoute("/eta",{origin:p,destination:{lat:s.lat,lon:s.lon}});
});
post("/shipments/:id/proof",(req,u)=>transaction(async db=>{
 allow(u,"driver","dispatcher","admin");
 const input=z.object({recipient:label,note:z.string().trim().min(1).max(1200),filename:z.string().regex(/^[\w .-]{1,120}$/).optional(),contents:z.base64().max(1398104).optional()}).refine(x=>!!x.filename===!!x.contents).parse(req.body);
 const s=await shipment(db,u,id(req),true);
 const data=input.contents?Buffer.from(input.contents,"base64"):null;
 if(data&&(!data.length||data.length>1048576))fail(400,"Maximum attachment size is 1 MiB.");
 if(s.state==="delivered"){
  const old=await one(db,"SELECT * FROM proofs WHERE shipment_id=$1",[s.id]);
  if(old?.recipient!==input.recipient||old.note!==input.note||old.filename!==(input.filename??null)||!(data?old.data?.equals(data):old.data===null))fail(409,"Delivery proof already exists.");
  return {state:"delivered",replayed:true};
 }
 if(s.state!=="in_transit")fail(409,"Shipment must be in transit.");
 await db.query("INSERT INTO proofs(shipment_id,recipient,note,filename,data) VALUES($1,$2,$3,$4,$5)",[s.id,input.recipient,input.note,input.filename,data]);
 await db.query("UPDATE shipments SET state='delivered' WHERE id=$1",[s.id]);
 await log(db,s.id,u.id,"delivered");
 await db.query("INSERT INTO notices(shipment_id,kind) VALUES($1,'delivered') ON CONFLICT DO NOTHING",[s.id]);return {state:"delivered"};
}));
app.get(base+"/shipments/:id/proof",route(async(req,res)=>{
 const s=await shipment(pool,req.user,id(req));
 const p=await one(pool,"SELECT filename,data FROM proofs WHERE shipment_id=$1",[s.id]);
 if(!p?.data)fail(404,"Attachment unavailable.");
 res.attachment(p.filename).type("application/octet-stream").send(p.data);
}));
app.get(base+"/shipments/:id/label",route(async(req,res)=>{
 allow(req.user,"dispatcher","warehouse","admin");const s=await shipment(pool,req.user,id(req));
 res.attachment("routesphere-label.txt").type("text/plain").send("SIMULATED SHIPPING LABEL\n"+s.reference+"\n"+s.origin+" → "+s.destination+"\n");
}));
get("/fleet",(_req,u)=>{
 allow(u,"dispatcher","warehouse","admin");
 return rows(pool,`SELECT v.*,m.id AS maintenance_id,m.reason,EXISTS(SELECT 1 FROM shipments s WHERE s.vehicle_id=v.id AND s.state IN ('assigned','loaded','in_transit')) AS busy
 FROM vehicles v LEFT JOIN maintenance m ON m.vehicle_id=v.id AND m.closed_at IS NULL ORDER BY v.plate`);
});
post("/fleet",(req,u)=>transaction(async db=>{
 allow(u,"admin");const v=z.object({plate:label,capacity:z.number().int().min(1).max(100000)}).parse(req.body);
 return one(db,"INSERT INTO vehicles(plate,capacity) VALUES($1,$2) RETURNING *",[v.plate,v.capacity]);
}),201);
post("/fleet/:id/maintenance",(req,u)=>transaction(async db=>{
 allow(u,"admin");const v=z.object({reason:label,open:z.boolean()}).parse(req.body),vehicle=await one(db,"SELECT * FROM vehicles WHERE id=$1 FOR UPDATE",[id(req)]);
 if(!vehicle)fail(404,"Vehicle unavailable.");
 if(v.open){
  if(await one(db,"SELECT id FROM shipments WHERE vehicle_id=$1 AND state IN ('assigned','loaded','in_transit')",[vehicle.id]))fail(409,"Vehicle has an active assignment.");
  await db.query("INSERT INTO maintenance(vehicle_id,reason) VALUES($1,$2) ON CONFLICT DO NOTHING",[vehicle.id,v.reason]);
 }else await db.query("UPDATE maintenance SET closed_at=now() WHERE vehicle_id=$1 AND closed_at IS NULL",[vehicle.id]);
 await db.query("UPDATE vehicles SET state=$1 WHERE id=$2",[v.open?"maintenance":"ready",vehicle.id]);return {saved:true};
}));
post("/plans",async(req,u)=>{
 allow(u,"dispatcher","admin");
 const v=z.object({vehicleId:uid,origin:coordinate,shipmentIds:z.array(uid).min(1).max(12)}).parse(req.body);
 if(new Set(v.shipmentIds).size!==v.shipmentIds.length)fail(400,"Select unique stops.");
 const vehicle=await one(pool,"SELECT * FROM vehicles WHERE id=$1 AND state='ready'",[v.vehicleId]);
 if(!vehicle)fail(404,"Vehicle unavailable.");
 const stops=await rows(pool,"SELECT id,lat,lon,load,window_start,due_at FROM shipments WHERE id=ANY($1::uuid[]) AND state='queued' ORDER BY id",[v.shipmentIds]);
 if(stops.length!==v.shipmentIds.length)fail(409,"All stops must be queued.");
 const input={origin:v.origin,capacity:vehicle.capacity,stops};
 const result=await processRoute("/plan",input);
 await pool.query("INSERT INTO plans(vehicle_id,actor_id,input,result) VALUES($1,$2,$3,$4)",[v.vehicleId,u.id,JSON.stringify(input),JSON.stringify(result)]);
 return result;
});
get("/plans",(_req,u)=>{allow(u,"dispatcher","admin");return rows(pool,"SELECT id,result,created_at FROM plans ORDER BY created_at DESC LIMIT 25");});
get("/analytics",(_req,u)=>{
 allow(u,"dispatcher","admin","warehouse");
 return one(pool,`SELECT count(*)::int AS shipments,count(*) FILTER(WHERE state='in_transit')::int AS moving,
 count(*) FILTER(WHERE state='delivered')::int AS delivered,count(*) FILTER(WHERE state<>'delivered' AND due_at<now())::int AS delayed,
 (SELECT count(*)::int FROM vehicles WHERE state='ready') AS ready_vehicles FROM shipments`);
});
get("/notices",(_req,u)=>{allow(u,"admin","dispatcher");return rows(pool,"SELECT * FROM notices ORDER BY due_at DESC LIMIT 100");});
post("/notices/:id/retry",async(req,u)=>{
 allow(u,"admin");const result=await one(pool,"UPDATE notices SET attempts=0,due_at=now(),error=NULL WHERE id=$1 AND delivered_at IS NULL AND attempts>=5 RETURNING id",[id(req)]);
 if(!result)fail(404,"Exhausted notification unavailable.");return result;
});
app.use((_req,res)=>res.status(404).json({error:"Endpoint unavailable."}));
app.use((error,req,res,_next)=>{
 if(error instanceof ZodError)return res.status(400).json({error:"Invalid input.",fields:error.issues.map(x=>x.path.join(".")),requestId:req.requestId});
 const status=error.status??(error.code==="23505"?409:500);
 if(status>=500)console.error(JSON.stringify({requestId:req.requestId,code:error.code??error.name}));
 res.status(status).json({error:error.status&&status<500?error.message:status===409?"Reference or active assignment already exists.":"Service could not finish the request.",requestId:req.requestId});
});
export {app};
if(process.env.NODE_ENV!=="test"){
 const server=app.listen(Number(process.env.API_PORT??44381),process.env.API_HOST??"127.0.0.1");
 for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>server.close(()=>pool.end()));
}
