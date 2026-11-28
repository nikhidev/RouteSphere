import {Queue,Worker} from "bullmq";
import {pool,rows} from "./db.mjs";
const local=process.env.LOCAL_WORKER==="true";
const connection={host:process.env.REDIS_HOST??"127.0.0.1",maxRetriesPerRequest:null};
const queue=local?null:new Queue("route-notices",{connection});
export async function deliver(id){
 try{
  if(process.env.NOTICE_SANDBOX_DOWN==="true")throw Error("Sandbox offline");
  await pool.query("UPDATE notices SET delivered_at=now(),attempts=attempts+1,error=NULL WHERE id=$1 AND delivered_at IS NULL AND due_at<=now() AND attempts<5",[id]);
 }catch{
  await pool.query("UPDATE notices SET attempts=attempts+1,error='Notification sandbox unavailable',due_at=now()+power(2,attempts)*interval '5 seconds' WHERE id=$1 AND delivered_at IS NULL AND due_at<=now() AND attempts<5",[id]);
 }
}
const worker=local?null:new Worker("route-notices",job=>deliver(job.data.id),{connection});
worker?.on("error",e=>console.error("Notice worker:",e.name));
queue?.on("error",e=>console.error("Notice queue:",e.name));
let busy=false;
const timer=setInterval(async()=>{
 if(busy)return;busy=true;
 try{
  await pool.query("INSERT INTO notices(shipment_id,kind) SELECT id,'delayed' FROM shipments WHERE state<>'delivered' AND due_at<now() ON CONFLICT DO NOTHING");
  for(const {id} of await rows(pool,"SELECT id FROM notices WHERE delivered_at IS NULL AND due_at<=now() AND attempts<5 ORDER BY due_at LIMIT 30")){
   if(queue)await queue.add("deliver",{id},{jobId:id,removeOnComplete:true,removeOnFail:true});else await deliver(id);
  }
 }catch(e){console.error("Notice dispatch:",e.name);}finally{busy=false;}
},1500);
for(const signal of ["SIGINT","SIGTERM"])process.once(signal,async()=>{clearInterval(timer);await worker?.close();await queue?.close();await pool.end();});
