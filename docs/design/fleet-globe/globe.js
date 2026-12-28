// Orthographic globe. The surface, cities and tour stops share one camera.
// Only the globe needs WebGL. Names, portraits and controls are HTML.
function createGlobe(onManual, onFailure) {
  const earth = document.getElementById("earth");
  const gl = earth.getContext("webgl2", { alpha: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  function shader(type, code) {
    const part = gl.createShader(type);
    gl.shaderSource(part, code);
    gl.compileShader(part);
    if (!gl.getShaderParameter(part, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(part));
    gl.attachShader(program, part);
  }
  shader(gl.VERTEX_SHADER, `#version 300 es
    void main() {
      vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position = vec4(2.0 * p - 1.0, 0, 1);
    }`);
  shader(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    uniform sampler2D night;
    uniform vec3 shape;
    uniform vec2 view;
    out vec4 outputColor;
    void main() {
      vec2 p = (gl_FragCoord.xy - shape.xy) / shape.z;
      float r = length(p);
      float z = sqrt(max(0., 1. - r*r));
      float y = p.y*cos(view.y) + z*sin(view.y);
      float x = z*cos(view.y) - p.y*sin(view.y);
      vec2 uv = vec2(atan(p.x,x) + view.x, -asin(clamp(y,-1.,1.))) / vec2(6.2831853,3.14159265) + .5;
      vec3 sampleColor = texture(night,uv).rgb;
      float lit = clamp(.56 + dot(p,vec2(-.36,.46)),.05,1.);
      float relief = max(0., sampleColor.b - .045);
      vec3 sea = mix(vec3(.007,.019,.055),vec3(.02,.094,.18),lit);
      vec3 land = vec3(.33,.79,1.33) * pow(relief,.82) * (.76 + .66*lit);
      float light = pow(max(0., sampleColor.r - .55*sampleColor.b - .028),.72);
      vec3 cities = vec3(1.,.68,.32) * light * 1.92;
      vec2 meridian = uv * vec2(24.,12.);
      vec2 lines = abs(fract(meridian + .5) - .5) / (fwidth(meridian) + .0001);
      float grid = 1. - smoothstep(.06,.88,min(lines.x,lines.y));
      vec3 surface = sea + land*(1.-smoothstep(.10,.49,light)) + cities + vec3(.035,.08,.11)*grid*z;
      vec3 glow = mix(vec3(.08,.33,.76),vec3(.17,.59,1.),lit);
      vec3 rim = (glow*pow(1.-z,4.) + vec3(.64,.92,1.)*pow(1.-z,23.)) * (.22+1.2*lit);
      vec3 globe = surface * (.7+.3*z) + rim;
      float d = max(0.,r-1.);
      float halo = .65*exp(-d*90.) + .24*exp(-d*16.) + .06*exp(-d*5.);
      vec3 air = (glow*halo + vec3(.56,.86,1.)*exp(-d*310.)) * (.18 + lit);
      float edge = smoothstep(-.85,.85,(r-1.)*shape.z);
      outputColor = mix(vec4(globe,1.),vec4(air, min(1.,halo)),edge);
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  let touring=false, tourFrame, tourStart;
  const shape = gl.getUniformLocation(program, "shape");
  const view = gl.getUniformLocation(program, "view");
  const texture = new Image();
  let ready = false;
  texture.onload = () => {
    try {
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.generateMipmap(gl.TEXTURE_2D);
      ready = true;
      draw();
    } catch { onFailure(); }
  };
  texture.onerror = onFailure;
  texture.src = window.previewAssets?.["earth.jpg"] ?? "earth.jpg";
  earth.addEventListener("webglcontextlost", onFailure);

  const sky = document.getElementById("stars").getContext("2d");
  const pen = document.getElementById("paths").getContext("2d");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const rad = Math.PI/180;
  let width, height, dpr, radius;
  let lon = 116, lat = 5, scale = 1, frame = 0;
  let places = [], current, pins = [];
  const clamp = (n, a, b) => Math.max(a,Math.min(b,n));
  const wrap = n => n - 360 * Math.floor((n + 180)/360);

  function resize() {
    width = earth.clientWidth;
    height = earth.clientHeight;
    if (!width || !height) return;
    dpr = Math.min(devicePixelRatio,2);
    for (const c of [earth,sky.canvas,pen.canvas]) {
      c.width = Math.round(width*dpr);
      c.height = Math.round(height*dpr);
    }
    gl.viewport(0,0,earth.width,earth.height);
    sky.setTransform(dpr,0,0,dpr,0,0);
    pen.setTransform(dpr,0,0,dpr,0,0);
    let seed = 84;
    const random = () => (seed = seed*16807%2147483647)/2147483647;
    for (let i=0; i<width*height/410; i++) {
      const x = random()*width, y = random()*height, k = random()**5;
      sky.fillStyle = "rgba(194,219,255," + (.14 + .6*k) + ")";
      sky.beginPath();
      sky.arc(x,y,.3+.64*k,0,2*Math.PI);
      sky.fill();
      if (k>.97) {
        const shine = sky.createRadialGradient(x,y,0,x,y,4);
        shine.addColorStop(0,"#88bbff50");
        shine.addColorStop(1,"#5599ff00");
        sky.fillStyle=shine;
        sky.fillRect(x-4,y-4,8,8);
      }
    }
    draw();
  }

  function project(city) {
    const a = (city.lon-lon)*rad, b = city.lat*rad;
    const x = Math.sin(a)*Math.cos(b), y = Math.sin(b), z = Math.cos(a)*Math.cos(b);
    return [x, y*Math.cos(lat*rad)-z*Math.sin(lat*rad), z*Math.cos(lat*rad)+y*Math.sin(lat*rad)];
  }

  // Great circles describe the order of the tour, never measured network routes.
  function arc(a,b,active) {
    const angle = Math.acos(clamp(a.reduce((s,f,i)=>s+f*b[i],0),-1,1));
    if (angle<.001) return;
    const point = t => {
      const lift = 1 + Math.sin(Math.PI*t)*angle*.108;
      const u = lift*Math.sin((1-t)*angle)/Math.sin(angle);
      const v = lift*Math.sin(t*angle)/Math.sin(angle);
      const [x,y,z] = a.map((n,i)=>n*u+b[i]*v);
      if (z<0 && x*x+y*y<1) return null;
      return [width/2+x*radius,height/2-y*radius];
    };
    pen.beginPath();
    let connected = false;
    for(let i=0;i<=120;i++) {
      const p = point(i/120);
      if (p) connected ? pen.lineTo(...p) : pen.moveTo(...p);
      connected=!!p;
    }
    pen.strokeStyle = active ? "#caff04" : "#b0dfff9c";
    pen.lineWidth = active ? 1.5 : 1;
    pen.setLineDash(active ? [] : [2.5,4]);
    pen.stroke();
    pen.setLineDash([]);
    if (active) {
      const t=touring&&!reduced.matches?clamp((performance.now()-tourStart-1000)/4150,0,1):.5;
      const mid=point(t);
      if (!mid) return;
      pen.save();
      if (touring && !reduced.matches) {
        pen.lineWidth=2.5;
        for(let i=0;i<15;i++) {
          const p=point(Math.max(0,t-i*.005));
          if(!p) break;
          pen.fillStyle="rgba(255,255,200,"+(1-i/15)+")";
          pen.beginPath(); pen.arc(...p,2-i*.1,0,Math.PI*2); pen.fill();
        }
      }
      pen.shadowBlur=9;
      pen.shadowColor="#caff04";
      pen.fillStyle="#f5ffcd";
      pen.beginPath(); pen.arc(...mid,2.6,0,Math.PI*2); pen.fill();
      pen.restore();
    }
  }

  function draw() {
    if (!ready || !width || !height) return;
    radius=Math.max(1, Math.min(width*.438, height*.426, height/2-(width<760?70:54))) * scale;
    gl.uniform3f(shape,earth.width/2,earth.height/2,radius*dpr);
    gl.uniform2f(view,lon*rad,lat*rad);
    gl.drawArrays(gl.TRIANGLES,0,3);
    overlays();
  }
  function overlays() {
    pen.clearRect(0,0,width,height);
    const points=places.map(project);
    if (places.length>1) {
      const index = places.indexOf(current);
      points.forEach((point,i) => {
        if (points.length>2 || i===index) arc(point,points[(i+1)%points.length],i===index);
      });
    }

    const cap=document.querySelector(".caption");
    const boxes=[{x:0,y:0,w:cap.offsetLeft+cap.offsetWidth+12,h:cap.offsetTop+cap.offsetHeight+8}];
    function fits(x,y,w,h) {
      if (x<6 || x+w>width-6 || y<7 || y+h>height-7) return false;
      if ((y<70 && x+w>width-85) || y+h>height-65) return false;
      return boxes.every(b => x>b.x+b.w+3 || x+w+3<b.x || y>b.y+b.h+3 || y+h+3<b.y);
    }
    const visible=[];
    const order = places.map((_,i)=>i).sort((a,b)=>
      Number(places[b]===current)-Number(places[a]===current) || points[b][2]-points[a][2]);
    for(const i of order) {
      const [x,y,z]=points[i], pin=pins[i], city=places[i];
      const dx=width/2+radius*x, dy=height/2-radius*y;
      if (z<.025 || dx<0 || dy<0 || dx>width || dy>height) {pin.hidden=true; continue;}
      const active=city===current;
      const color=active ? "#caff04" : "#d4f2ff";
      pen.fillStyle=color;
      pen.beginPath(); pen.arc(dx,dy,active?4:2.8,0,Math.PI*2); pen.fill();
      pen.strokeStyle=color+"85";
      pen.beginPath(); pen.arc(dx,dy,active?9:6,0,Math.PI*2); pen.stroke();

      const distance = width<520 ? 37 : 47;
      const offset = [-distance,distance].find(d=>fits(dx-22,dy+d-22,44,44));
      if (offset===undefined) {pin.hidden=true; continue;}
      const center=dy+offset;
      pen.strokeStyle=color;
      pen.beginPath(); pen.moveTo(dx,dy); pen.lineTo(dx,center); pen.stroke();
      boxes.push({x:dx-22,y:center-22,w:44,h:44});
      pin.hidden=false;
      pin.style.transform="translate3d("+Math.round(dx-22)+"px,"+Math.round(center-22)+"px,0)";
      visible.push({pin,dx,center,x,city});
    }
    for (const {pin,dx,center,x,city} of visible) {
      const w=city.labelWidth, h=innerWidth<=760?20:38;
      const west=[x<0,x>=0].find(left=>fits(left?dx-w-32:dx+32,center-h/2,w,h));
      pin.classList.toggle("west",!!west);
      pin.classList.toggle("compact",west===undefined);
      if (west!==undefined) boxes.push({x:west?dx-w-32:dx+32,y:center-h/2,w,h});
    }
  }

  function focus(city, instant=false) {
    cancelAnimationFrame(frame);
    if (!city) { draw(); return; }
    const l=lon, b=lat, s=scale;
    // Keep nearby stops in shot, with space for the selected label.
    const off = city.first ? 36 : 12;
    const dl=wrap(city.lon-off-l), db=(city.first?5:city.lat*.74)-b;
    const duration = instant || reduced.matches ? 0 : 600+Math.abs(dl)*5;
    const start=performance.now();
    const move = time => {
      const t=duration ? clamp((time-start)/duration,0,1) : 1;
      const p=t*t*(3-2*t);
      lon=wrap(l+dl*p); lat=b+db*p;
      scale=s + (1-s)*p - Math.sin(p*Math.PI)*.1;
      draw();
      if (t<1) frame=requestAnimationFrame(move);
    };
    move(start);
  }

  const manual = () => { cancelAnimationFrame(frame); onManual(); };
  const zoom = v => { manual(); scale=clamp(scale*v,.66,2.4); draw(); };
  let drag;
  earth.onpointerdown=e=>{
    if (drag || e.button!==0) return;
    manual();
    drag={x:e.clientX,y:e.clientY,id:e.pointerId,l:lon,b:lat};
    earth.setPointerCapture(e.pointerId);
  };
  earth.onpointermove=e=>{
    if (drag?.id!==e.pointerId) return;
    const factor=60/radius;
    lon=wrap(drag.l-(e.clientX-drag.x)*factor);
    lat=clamp(drag.b+(e.clientY-drag.y)*factor,-86,86);
    draw();
  };
  earth.onlostpointercapture=()=>drag=undefined;
  earth.addEventListener("wheel", e=>{
    if (e.ctrlKey || Math.abs(e.deltaX)>Math.abs(e.deltaY)) return;
    e.preventDefault(); zoom(Math.exp(-.0015*e.deltaY));
  },{passive:false});
  earth.onkeydown=e=>{
    const arrows={ArrowUp:[0,12],ArrowDown:[0,-12],ArrowLeft:[-18,0],ArrowRight:[18,0]};
    if (arrows[e.key]) {
      manual();
      lon=wrap(lon+arrows[e.key][0]); lat=clamp(lat+arrows[e.key][1],-86,86);
      draw();
    } else if (e.key==="Home") { manual(); focus(current); }
    else if (["-","+","="].includes(e.key)) zoom(e.key === "-" ? 0.8 : 1.25);
    else return;
    e.preventDefault();
  };
  new ResizeObserver(resize).observe(earth);
  return {
    zoom,
    tour(on) {
      touring=on;
      cancelAnimationFrame(tourFrame);
      if (!on || reduced.matches) {draw(); return;}
      let previous=0;
      function loop(now) {
        if (now-previous>33 && now-tourStart>1000 && ready) {
          overlays();
          previous=now;
        }
        tourFrame=requestAnimationFrame(loop);
      }
      tourFrame=requestAnimationFrame(loop);
    },
    show(list,selected,nodes,instant) {
      tourStart=performance.now();
      places=list; current=selected; pins=nodes;
      const mobile=innerWidth<=760;
      places.forEach(city=>{
        pen.font=(city===selected?"500 16px":"500 14px")+" Geist,sans-serif";
        city.labelWidth=Math.ceil(Math.max(pen.measureText(city.city).width,mobile?0:city.name.length*7))+8;
      });
      focus(current,instant);
    },
    home() {manual(); focus(current);}
  };
}
