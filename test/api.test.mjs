import assert from "node:assert/strict";
import {randomUUID,createHmac} from "node:crypto";
import {after,test} from "node:test";
import request from "supertest";
import {pool,one,transaction} from "../api/db.mjs";
process.env.NODE_ENV="test";
const {app}=await import("../api/server.mjs");
const {hashPassword}=await import("../api/auth.mjs");
const root="/api/v1",pw=randomUUID(),users=[],ships=[];
let vehicle;
async function actor(role){
 const email=randomUUID()+"@qa.example";
 const row=await one(pool,"INSERT INTO members(email,password_hash,role) VALUES($1,$2,$3) RETURNING id",[email,hashPassword(pw),role]);users.push(row.id);
 const a=request.agent(app);await a.post(root+"/auth/login").send({email,password:pw}).expect(200);return {id:row.id,a};
}
after(async()=>{
 try{await transaction(async db=>{
 for(const table of ["notices","proofs","positions","gps","transitions"])await db.query("DELETE FROM "+table+" WHERE shipment_id=ANY($1::uuid[])",[ships]);
 await db.query("DELETE FROM shipments WHERE id=ANY($1::uuid[])",[ships]);
 await db.query("DELETE FROM plans WHERE vehicle_id=$1",[vehicle??null]);
 await db.query("DELETE FROM maintenance WHERE vehicle_id=$1",[vehicle??null]);
 await db.query("DELETE FROM vehicles WHERE id=$1",[vehicle??null]);
 await db.query("DELETE FROM sessions WHERE account_id=ANY($1::uuid[])",[users]);
 await db.query("DELETE FROM members WHERE id=ANY($1::uuid[])",[users]);
 });}finally{await pool.end();}
});
test("assignment, ordered GPS, signed replay, proof, capacity, and privacy",async()=>{
 const dispatcher=(await actor("dispatcher")).a, driver=await actor("driver"), customer=await actor("customer"), other=await actor("customer");
 const admin=(await actor("admin")).a, warehouse=(await actor("warehouse")).a;
 vehicle=(await admin.post(root+"/fleet").send({plate:"QA-"+randomUUID(),capacity:10}).expect(201)).body.id;
 for(let i=0;i<2;i++){
  const item=(await dispatcher.post(root+"/shipments").send({reference:"QA-"+randomUUID(),customerId:customer.id,origin:"Depot",destination:"Dropoff",lat:41.89,lon:-87.64,load:6,dueAt:new Date(Date.now()+3600000).toISOString()}).expect(201)).body;
  ships.push(item.id);
 }
 await dispatcher.post(root+"/plans").send({vehicleId:vehicle,origin:{lat:41.88,lon:-87.645},shipmentIds:ships}).expect(409);
 await dispatcher.post(root+"/plans").send({vehicleId:vehicle,origin:{lat:41.88,lon:-87.645},shipmentIds:[ships[0]]}).expect(200);
 const responses=await Promise.all(ships.map(id=>dispatcher.post(root+"/shipments/"+id+"/assign").send({driverId:driver.id,vehicleId:vehicle})));
 assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
 const id=ships[responses.findIndex(r=>r.status===200)],path=root+"/shipments/"+id;
 await driver.a.post(path+"/status").send({state:"in_transit"}).expect(409);
 await warehouse.post(path+"/status").send({state:"loaded"}).expect(200);
 await driver.a.post(path+"/status").send({state:"in_transit"}).expect(200);
 const t=new Date();
 const newer={eventId:randomUUID(),recordedAt:t.toISOString(),lat:41.88,lon:-87.63};
 const older={eventId:randomUUID(),recordedAt:new Date(+t-120000).toISOString(),lat:41.81,lon:-87.61};
 await driver.a.post(path+"/gps").send({...newer,lat:100}).expect(400);
 assert.equal((await driver.a.post(path+"/gps").send(newer).expect(200)).body.projected,true);
 assert.equal((await driver.a.post(path+"/gps").send(older).expect(200)).body.projected,false);
 assert.equal((await driver.a.post(path+"/gps").send(newer).expect(200)).body.replayed,true);
 await driver.a.post(path+"/gps").send({...newer,lat:41.9}).expect(409);
 assert.equal((await driver.a.get(path+"/history").expect(200)).body.length,2);
 assert.equal((await driver.a.get(path).expect(200)).body.position.lat,newer.lat);
 await customer.a.get(path+"/history").expect(403);
 assert.equal((await customer.a.get(path).expect(200)).body.position,null);
 await customer.a.get(path+"/eta").expect(200);
 await other.a.get(path).expect(404);
 const secret=randomUUID()+randomUUID();process.env.GPS_WEBHOOK_SECRET=secret;
 const raw=JSON.stringify({...older,shipmentId:id});
 const tstamp=Math.floor(Date.now()/1000);
 const sig=tstamp+"."+createHmac("sha256",secret).update(tstamp+"."+raw).digest("hex");
 await request(app).post(root+"/webhooks/gps").type("json").set("X-Route-Signature",tstamp+"."+"0".repeat(64)).send(raw).expect(401);
 assert.equal((await request(app).post(root+"/webhooks/gps").type("json").set("X-Route-Signature",sig).send(raw).expect(200)).body.replayed,true);
 const proof={recipient:"Synthetic receiver",note:"QA handoff",filename:"proof.txt",contents:"VGVzdA=="};
 await driver.a.post(path+"/proof").send(proof).expect(200);
 assert.equal((await driver.a.post(path+"/proof").send(proof).expect(200)).body.replayed,true);
 await customer.a.get(path+"/proof").expect(200);await other.a.get(path+"/proof").expect(404);
 await driver.a.post(path+"/gps").send({...older,eventId:randomUUID()}).expect(200);
 assert.equal((await customer.a.get(path).expect(200)).body.state,"delivered");
 const notice=await one(pool,"UPDATE notices SET attempts=5,delivered_at=NULL,error='Synthetic failure' WHERE shipment_id=$1 AND kind='delivered' RETURNING id",[id]);
 await dispatcher.post(root+"/notices/"+notice.id+"/retry").send({}).expect(403);
 await admin.post(root+"/notices/"+notice.id+"/retry").send({}).expect(200);
 await admin.post(root+"/fleet/"+vehicle+"/maintenance").send({open:true,reason:"Service"}).expect(200);
 assert.equal((await admin.get(root+"/fleet").expect(200)).body.find(v=>v.id===vehicle).state,"maintenance");
});
