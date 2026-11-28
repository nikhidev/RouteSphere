import type {Metadata} from "next";
import "./styles.css";
export const metadata:Metadata={title:"RouteSphere",description:"Route and dispatch control"};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
