// These examples are fictional and exist only in this design preview.
const mac = (name,chip,picture,state) => ({name,chip,picture,state});
const fleet = [
  { name:"@finch", face:0, city:"Brisbane", country:"Australia", zone:"Australia/Brisbane", lon:153.03, lat:-27.47, first:true,
    macs:[mac("m2-max","M2 Max","pro-16","Leased"),mac("m4-mini","M4","mini-cube","Idle")] },
  { name:"@sora", face:1, city:"Tokyo", country:"Japan", zone:"Asia/Tokyo", lon:139.69, lat:35.68,
    macs:[mac("m1-air","M1","air-m1","Idle"),mac("m3-pro","M3 Pro","pro-14","Running a job")] },
  { name:"@junwei", face:4, city:"Singapore", country:"Singapore", zone:"Asia/Singapore", lon:103.82, lat:1.35,
    macs:[mac("m3-air","M3","air-13","Idle")] },
  { name:"@ravi", face:2, city:"Bengaluru", country:"India", zone:"Asia/Kolkata", lon:77.59, lat:12.97,
    macs:[mac("m1-pro","M1 Pro","pro-14","Running a job"),mac("m2-studio","M2 Ultra","studio","Idle")] },
  { name:"@zuri", face:3, city:"Nairobi", country:"Kenya", zone:"Africa/Nairobi", lon:36.82, lat:-1.29,
    macs:[mac("m2-air","M2","air-15","Leased")] },
  { name:"@maja", face:5, city:"Helsinki", country:"Finland", zone:"Europe/Helsinki", lon:24.94, lat:60.17,
    macs:[mac("m4-pro","M4 Pro","pro-14","Idle")] },
  { name:"Lab-owned", city:"Lisbon", country:"Portugal", zone:"Europe/Lisbon", lon:-9.14, lat:38.72,
    macs:[mac("m1-mini","M1","mini-flat","Needs hands"),mac("m1-max","M1 Max","pro-16","Leased")] },
  { name:"@bia", face:8, city:"São Paulo", country:"Brazil", zone:"America/Sao_Paulo", lon:-46.63, lat:-23.55,
    macs:[mac("m3-max","M3 Max","pro-16","Idle"),mac("m4-air","M4","air-15","Idle")] },
  { name:"@miles", face:7, city:"New York", country:"United States", zone:"America/New_York", lon:-74.01, lat:40.71,
    macs:[mac("m4-max","M4 Max","studio","Running a job")] },
  { name:"@ash", face:6, city:"Vancouver", country:"Canada", zone:"America/Vancouver", lon:-123.12, lat:49.28,
    macs:[mac("m2-pro","M2 Pro","pro-14","Offline")] },
  { name:"@joss", macs:[mac("m2-mini","M2","mini-flat","Idle")] },
];
const colors={"Idle":"#74dca3","Leased":"#78beff","Running a job":"#78beff","Needs hands":"#ff7885","Offline":"#9298a3"};
const $=id=>document.getElementById(id);
const paths={
  list:"M8 5h13M8 12h13M8 19h13M3 5h.1M3 12h.1M3 19h.1",
  globe:"M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20",
  flask:"M9 3h6M10 3v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8",
  down:"M6 9l6 6 6-6",right:"M9 6l6 6-6 6",left:"M15 6l-6 6 6 6",
  plus:"M5 12h14M12 5v14",minus:"M5 12h14",
  target:"M20 12a8 8 0 1 0-16 0 8 8 0 1 0 16 0M12 1v4m0 14v4M1 12h4m14 0h4M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  play:"M6 4v16l14-8Z",pause:"M6 4h3v16H6zm9 0h3v16h-3z",
  expand:"M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5",
  shrink:"M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5",
  drag:"M7 11V5a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v7q0 7-6 7-4 0-6-3l-4-6q-1-3 2-2l2 2Z",
  lab:"M4 5h16v12H4ZM2 20h20", moon:"M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z",
  sun:"M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4",
};
function icon(key) {
  const fill=key==="play"||key==="pause"?"currentColor":"none";
  return '<svg viewBox="0 0 24 24" fill="'+fill+'" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[key]+'"/></svg>';
}
document.querySelectorAll("[data-icon]").forEach(el=>el.innerHTML=icon(el.dataset.icon));
Object.keys(colors).forEach(state=>$("state").add(new Option(state,state)));

const count = (n,noun) => n+" "+noun+(n===1?"":"s");
const cityName = host => host.city || "Location not shared";
function portrait(host) {
  if (host.face==null) return '<span class="face" aria-hidden="true">'+(host.city?icon("lab"):host.name.slice(1,3).toUpperCase())+'</span>';
  return '<span class="face portrait" aria-hidden="true" style="--x:'+host.face%3*50+'%;--y:'+Math.floor(host.face/3)*50+'%"></span>';
}
function statusOf(m) {
  return '<span class="state" style="--dot:'+colors[m.state]+'">'+m.state+'</span>';
}
function picture(m) {
  const file = m.picture + ".svg";
  const src = window.previewAssets?.[file] ?? "../../../web/components/fleet/macpics/" + file;
  return '<img src="' + src + '" alt="">';
}
const fold = str => str.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
let hosts=[],stops=[],selected,timer,globe,tableView=false;
const clocks = new Map(fleet.filter(h=>h.zone).map(h=>[h.zone,new Intl.DateTimeFormat("en-GB",{hour:"2-digit",minute:"2-digit",timeZone:h.zone})]));
function localTime(host) {
  return host.zone ? clocks.get(host.zone).format(new Date()) : "";
}
function timeLine(host) {
  if (!host.zone) return count(host.macs.length,"Mac");
  const time=localTime(host);
  const hour=Number(time.slice(0,2));
  return "<i>"+icon(hour>=6&&hour<18?"sun":"moon")+"</i><time>"+time+"</time> local<span>"+count(host.macs.length,"Mac")+"</span>";
}
function focusPanel() {
  const h=selected;
  if (!h) { $("focus").innerHTML="<h2>No Macs in view</h2>"; return; }
  const location=cityName(h)+(h.country && h.country!==h.city?", "+h.country:"");
  $("focus").innerHTML='<div class="profile">'+portrait(h)+'<div><h2>'+h.name+'</h2><p>'+location+
    '</p></div></div><div class="place">'+timeLine(h)+'</div><div class="macs">'+h.macs.map(m=>
    '<div class="machine">'+picture(m)+'<div><b>'+m.name+'</b><small>'+m.chip+'</small></div>'+statusOf(m)+'</div>').join("")+'</div>';
}
function directory() {
  const query=fold($("search").value.trim());
  const results=hosts.filter(h=>fold([h.name,cityName(h),h.country,...h.macs.flatMap(m=>[m.name,m.chip])].join(" ")).includes(query));
  $("total").textContent=results.length;
  $("people").replaceChildren(...results.map(h=>{
    const row=document.createElement("button");
    row.className="person";
    row.dataset.name=h.name;
    row.setAttribute("aria-pressed",h===selected);
    row.innerHTML=portrait(h)+'<span class="who">'+h.name+'<small>'+cityName(h)+'</small></span><span class="when"><time>'+
      localTime(h)+'</time><small>'+count(h.macs.length,"Mac")+'</small></span>';
    row.onclick=()=>{stop(); choose(h); if(innerWidth<=760) window.scrollTo(0,0);};
    return row;
  }));
  if (!results.length) $("people").innerHTML='<p class="empty">No matches. Try a different name or state.</p>';
}
function setPins() {
  const buttons=stops.map(h=>{
    const pin=document.createElement("button");
    pin.hidden=true;
    const badge=h.macs.length>1?'<span class="badge" aria-hidden="true">'+h.macs.length+'</span>':"";
    pin.innerHTML=portrait(h)+badge+'<span class="tag">' +h.city+'<small> '+h.name+'</small></span><span class="sr-only">, '+count(h.macs.length,"Mac")+'</span>';
    pin.onclick=()=>{stop(); choose(h);};
    return pin;
  });
  $("pins").replaceChildren(...buttons);
}
function choose(host,instant=false) {
  if ($("search").value && !Array.from($("people").children).some(row=>row.dataset.name===host?.name)) {
    $("search").value="";
    directory();
  }
  selected=host;
  focusPanel();
  for (const row of $("people").children) {
    if (!row.dataset.name) continue;
    const selectedRow=row.dataset.name===host?.name;
    row.setAttribute("aria-pressed",selectedRow);
    if (selectedRow && innerWidth>760) {
      const box=row.getBoundingClientRect(), view=$("people").getBoundingClientRect();
      if(box.top<view.top || box.bottom>view.bottom) $("people").scrollTop+=box.top-view.top-4;
    }
  }
  const index=stops.indexOf(host);
  const nodes=[...$("pins").children];
  nodes.forEach((pin,i)=>pin.setAttribute("aria-pressed",i===index));
  globe?.show(stops,stops[index],nodes,instant);
  $("home").disabled=index<0;
  const next=stops[(index+1)%stops.length];
  $("next").title=next?"Next stop · "+next.city:"Next stop";
  $("progress").textContent=timer ? (index+1)+" / "+stops.length : "";
}
function renderTable() {
  const machines=hosts.flatMap(host=>host.macs.map(m=>({...m,host})));
  const groups=[...new Set(machines.map(m=>m.chip.split(" ")[0]))].sort();
  $("message").textContent=(machines.length?count(machines.length,"Mac"):"No Macs in view")+
    (globe?"":" · Globe unavailable. Showing the same fleet in the table.");
  $("table").innerHTML=groups.map(group=>'<h2>'+group+'</h2><table aria-label="'+group+' Macs"><thead><tr><th>Machine</th><th>Chip</th><th>State</th><th>Host</th><th>City</th></tr></thead><tbody>'+
    machines.filter(m=>m.chip.split(" ")[0]===group).map(m=>{
      const link=globe && m.host.city?'<button data-host="'+m.host.name+'" title="Show on globe">'+m.name+'</button>':m.name;
      return '<tr><td><div>'+picture(m)+link+'</div></td><td>'+m.chip+'</td><td>'+statusOf(m)+'</td><td><div>'+portrait(m.host)+m.host.name+
        '</div></td><td>'+cityName(m.host)+'</td></tr>';
    }).join("")+'</tbody></table>').join("");
  $("table").querySelectorAll("button").forEach(button=>button.onclick=()=>{
    setView(false);
    choose(hosts.find(h=>h.name===button.dataset.host));
  });
}
function update() {
  stop();
  const state=$("state").value;
  hosts=fleet.map(h=>({...h,macs:h.macs.filter(m=>!state||m.state===state)})).filter(h=>h.macs.length);
  stops=hosts.filter(h=>h.city);
  const n=stops.reduce((total,h)=>total+h.macs.length,0);
  const unplaced=hosts.reduce((total,h)=>total+h.macs.length,0)-n;
  $("counts").innerHTML="<b>"+count(n,"Mac")+"</b> mapped<span>·</span><b>"+stops.length+"</b> "+(stops.length===1?"city":"cities")+
    (unplaced?'<span>·</span><button id="unplaced" title="Show Macs with no shared location">'+unplaced+' unplaced</button>':"");
  if(unplaced) $("unplaced").onclick=()=>{
    stop();
    choose(hosts.find(h=>!h.city));
  };
  for (const id of ["prev","next","play"]) $(id).disabled=stops.length<2;
  setPins();
  directory();
  choose(stops.find(h=>h.name===selected?.name)||hosts[0], !selected);
  if (tableView) renderTable();
}
function step(delta) {
  if(!stops.length) return;
  const i=stops.indexOf(selected);
  choose(stops[((i<0 && delta<0?0:i)+delta+stops.length)%stops.length]);
}
function stop() {
  if(timer) globe?.tour(false);
  clearInterval(timer); timer=undefined;
  $("play").innerHTML="<i>"+icon("play")+"</i><span>World tour</span>";
  $("play").setAttribute("aria-label","Start world tour");
  $("progress").textContent="";
}
function expand(on) {
  document.body.classList.toggle("wide",on);
  const name=on?"Show hosts":"Expand globe";
  $("expand").title=name;
  $("expand").setAttribute("aria-label",name);
  $("expand").innerHTML="<i>"+icon(on?"shrink":"expand")+"</i>";
  document.querySelector("aside").inert=on;
  document.querySelector("header").inert=on;
}
function setView(table) {
  stop();
  tableView=table;
  $("list").setAttribute("aria-pressed",table);
  $("map").setAttribute("aria-pressed",!table);
  $("space").hidden=table;
  document.querySelector("aside").hidden=table;
  $("rows").hidden=!table;
  if(table) renderTable();
  window.scrollTo(0,0);
}
function fallback() {
  globe=null;
  expand(false);
  $("map").disabled=true;
  setView(true);
}
$("state").onchange=update;
$("map").onclick=()=>setView(false);
$("list").onclick=()=>setView(true);
$("expand").onclick=()=>expand(!document.body.classList.contains("wide"));
$("search").oninput=directory;
$("search").onkeydown=e=>{if(e.key==="Enter") $("people").querySelector("button")?.click();};
$("home").onclick=()=>globe.home();
$("plus").onclick=()=>globe.zoom(1.25);
$("minus").onclick=()=>globe.zoom(.8);
$("prev").onclick=()=>{stop(); step(-1);};
$("next").onclick=()=>{stop(); step(1);};
$("play").onclick=()=>{
  if(timer) return stop();
  $("play").innerHTML="<i>"+icon("pause")+"</i><span>Pause tour</span>";
  $("play").setAttribute("aria-label","Pause world tour");
  timer=setInterval(()=>step(1),5200);
  globe.tour(true);
  step(1);
};
document.addEventListener("visibilitychange",()=>{if(document.hidden) stop();});
document.addEventListener("keydown",e=>{
  if(e.key==="Escape") {stop(); expand(false);}
});
setInterval(()=>{
  if(document.hidden || tableView || !selected) return;
  document.querySelector(".place").innerHTML=timeLine(selected);
  for(const row of document.querySelectorAll(".person"))
    row.querySelector("time").textContent=localTime(hosts.find(h=>h.name===row.dataset.name));
},15000);

try { globe=createGlobe(stop,fallback); } catch(error) { console.warn(error); }
update();
if (!globe) fallback();
