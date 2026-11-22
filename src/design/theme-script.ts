// Inline `<head>` script that sets `data-theme` before first paint (Req 45.5, 46.3).
// It reads `ghostlink_theme_mode` and the clock on the Driver App, or `ghostlink_dash_theme`
// on the Dashboard, so there is no flash of the wrong theme. It also sets `<meta name="theme-color">`.

import { resolveToken } from "./tokens";

export interface ThemeScriptOptions {
  /** `HH:mm` America/Port_of_Spain. */
  sunriseLocal: string;
  sunsetLocal: string;
}

/** Returns the source of a self-contained IIFE. Plain ES5 so it runs on old phone browsers. */
export function buildThemeScript(opts: ThemeScriptOptions): string {
  const colors: Record<string, string> = {};
  for (const name of ["driver-day", "driver-night", "dash-dark", "dash-light"] as const) {
    colors[name] = resolveToken(name, "bg") ?? "";
  }
  const params = JSON.stringify({ rise: opts.sunriseLocal, set: opts.sunsetLocal, colors });
  return `(function(){try{var p=${params};var d=document.documentElement;var t;` +
    `var dash=location.pathname.indexOf("/dashboard")===0;var s=null;` +
    `if(dash){try{s=localStorage.getItem("ghostlink_dash_theme")}catch(e){}t=s==="dash-light"?"dash-light":"dash-dark"}` +
    `else{var m="auto";try{m=localStorage.getItem("ghostlink_theme_mode")||"auto"}catch(e){}` +
    `if(m==="day")t="driver-day";else if(m==="night")t="driver-night";else{` +
    `var h=new Intl.DateTimeFormat("en-GB",{timeZone:"America/Port_of_Spain",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date());` +
    `t=h>=p.rise&&h<p.set?"driver-day":"driver-night"}}` +
    `d.setAttribute("data-theme",t);` +
    `var e=document.querySelector('meta[name="theme-color"]');` +
    `if(!e){e=document.createElement("meta");e.setAttribute("name","theme-color");document.head.appendChild(e)}` +
    `e.setAttribute("content",p.colors[t])}catch(e){}})();`;
}
