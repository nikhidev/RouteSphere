import {test,expect} from "@playwright/test";
async function login(page,role){
 await page.goto("/");
 await page.getByLabel("Email address").fill(role+"@routesphere.test");
 await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD);
 await page.getByRole("button",{name:"Sign in",exact:true}).click();
}
test("dispatcher gets map, queue, and shipment detail",async({page})=>{
 await login(page,"dispatcher");
 await expect(page.getByRole("heading",{name:"Dispatch board"})).toBeVisible();
 await expect(page.getByRole("button",{name:"RS-2041 map marker"})).toBeVisible();
 await expect(page.getByRole("region",{name:"Shipment queue"})).toContainText("RS-2044");
 if(process.env.ROUTE_CAPTURE==="true")await page.screenshot({path:"output/evidence/dashboard.png"});
 await page.getByRole("button",{name:"RS-2041 map marker"}).click();
 await expect(page.getByRole("region",{name:"RS-2041 activity"})).toContainText("West Loop");
});
test("customer mobile tracking hides the map and history",async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await login(page,"customer");
 await expect(page.getByRole("heading",{name:"Track shipments"})).toBeVisible();
 await expect(page.getByRole("region",{name:"Shipment queue"})).toContainText("RS-2041");
 await expect(page.getByRole("region",{name:"Simulated dispatch map"})).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
