import {randomUUID} from "node:crypto";
import {hashPassword} from "../api/auth.mjs";
import {one,pool,transaction} from "../api/db.mjs";
const members = [["dispatcher","dispatcher"],["driver","driver"],["warehouse","warehouse"],["customer","customer"],["admin","admin"],["other","customer"]];
const passwords = process.env.ACCOUNT_PASSWORDS
  ? JSON.parse(process.env.ACCOUNT_PASSWORDS)
  : Object.fromEntries(members.map(([name])=>[name,process.env.DEMO_PASSWORD]));
const publicSignup = process.env.PUBLIC_SIGNUP === "true";
const minimum = publicSignup ? 16 : 10;
if(members.some(([name])=>typeof passwords[name]!=="string"||passwords[name].length<minimum||passwords[name].length>128))throw new Error("Supply a valid password for each assigned account.");
if(publicSignup&&new Set(members.map(([name])=>passwords[name])).size!==members.length)throw new Error("Public deployments require different passwords for assigned accounts.");
try{
 await transaction(async db=>{
  if(await one(db,"SELECT 1 FROM members WHERE email='dispatcher@routesphere.test'"))return;
  const users={};
  for(const [name,role] of members){
   users[name]=(await one(db,"INSERT INTO members(email,password_hash,role) VALUES($1,$2,$3) RETURNING id",[name+"@routesphere.test",hashPassword(passwords[name]),role])).id;
  }
  const van=await one(db,"INSERT INTO vehicles(plate,capacity) VALUES('RS-104',24) RETURNING id");
  await db.query("INSERT INTO vehicles(plate,capacity) VALUES('RS-218',40),('RS-306',16)");
  for(const [ref,destination,lat,lon,load,state,hours] of [["RS-2041","West Loop",41.883,-87.65,8,"in_transit",2],["RS-2042","River North",41.899,-87.633,6,"queued",4],["RS-2043","South Loop",41.86,-87.626,12,"queued",6],["RS-2044","Near North Side",41.918,-87.637,4,"queued",7]]){
   const active=state==="in_transit";
   const item=await one(db,"INSERT INTO shipments(reference,customer_id,driver_id,vehicle_id,origin,destination,lat,lon,load,state,due_at) VALUES($1,$2,$3,$4,'Central warehouse',$5,$6,$7,$8,$9,now()+$10::int*interval '1 hour') RETURNING id",[ref,users.customer,active?users.driver:null,active?van.id:null,destination,lat,lon,load,state,hours]);
   await db.query("INSERT INTO transitions(shipment_id,actor_id,state) VALUES($1,$2,$3)",[item.id,users.dispatcher,state]);
   if(active){
    const event=randomUUID();
    await db.query("INSERT INTO gps(shipment_id,event_id,recorded_at,lat,lon) VALUES($1,$2,now(),41.88,-87.645)",[item.id,event]);
    await db.query("INSERT INTO positions SELECT shipment_id,event_id,recorded_at FROM gps WHERE shipment_id=$1 AND event_id=$2",[item.id,event]);
   }
  }
 });
}finally{await pool.end();}
