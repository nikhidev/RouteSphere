import {defineConfig} from "@playwright/test";
export default defineConfig({testDir:"./e2e",use:{baseURL:process.env.ROUTE_WEB_URL??"http://127.0.0.1:44380"},reporter:"list"});
