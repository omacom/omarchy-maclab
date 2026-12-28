export function createSphere(earth: HTMLCanvasElement) {
  const context = earth.getContext("webgl2", { alpha: true, antialias: false });
  if (!context) return null;
  const gl = context;
  const program = gl.createProgram()!;
  function shader(type: number, code: string) {
    const part = gl.createShader(type)!;
    gl.shaderSource(part, code);
    gl.compileShader(part);
    if (!gl.getShaderParameter(part, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(part) ?? "Shader failed");
    gl.attachShader(program, part);
    gl.deleteShader(part);
  }
  shader(
    gl.VERTEX_SHADER,
    `#version 300 es
    void main() {
      vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position = vec4(2.0 * p - 1.0, 0, 1);
    }`,
  );
  shader(
    gl.FRAGMENT_SHADER,
    `#version 300 es
    precision highp float;
    uniform sampler2D night;
    uniform sampler2D day;
    uniform vec2 sun;
    uniform vec3 shape;
    uniform vec2 view;
    uniform float flatness;
    out vec4 outputColor;
    void main() {
      vec2 p = (gl_FragCoord.xy - shape.xy) / shape.z;
      float roundness = 1. - flatness;
      float curve = max(.0001, roundness * 1.57079633);
      float halfHeight = 1. - .5 * flatness;
      float vertical = (p.y + flatness * view.y / 3.14159265) / halfHeight;
      float phi = asin(clamp(vertical,-1.,1.) * sin(curve)) * 1.57079633 / curve;
      float halfWidth = max(.0001, cos(phi)*roundness + flatness);
      float horizontal = p.x / halfWidth;
      float theta = asin(clamp(horizontal,-1.,1.) * sin(curve)) * (1.+flatness) * 1.57079633 / curve;
      float tilt = view.y * roundness;
      float front = cos(theta)*cos(phi);
      vec3 pos = mix(vec3(p, sqrt(max(0.,1.-dot(p,p)))),
        vec3(sin(theta)*cos(phi),sin(phi),front),step(.000001,flatness));
      float y = pos.y*cos(tilt) + pos.z*sin(tilt);
      float x = pos.z*cos(tilt) - pos.y*sin(tilt);
      float longitude = atan(pos.x,x) + view.x;
      vec2 uv = vec2(longitude, -asin(clamp(y,-1.,1.))) / vec2(6.2831853,3.14159265) + .5;
      float z = mix(max(0.,pos.z),1.,flatness);
      float r = flatness == 0. ? length(p) :
        1. + max((abs(vertical)-1.)*halfHeight,abs(p.x)-halfWidth);
      vec3 sampleColor = texture(night,uv).rgb;
      float hour = longitude - sun.x;
      float altitude = y*sin(sun.y) + length(vec2(x,pos.x))*cos(sun.y)*cos(hour);
      float daylight = smoothstep(-.11, .12, altitude);
      float twilight = exp(-abs(altitude)*17.);
      float lit = .45 + .55*max(0.,altitude);
      float relief = max(0., sampleColor.b - .045);
      vec3 sea = mix(vec3(.007,.019,.055),vec3(.02,.094,.18),lit);
      vec3 land = vec3(.33,.79,1.33) * pow(relief,.82) * (.76 + .66*lit);
      float light = pow(max(0., sampleColor.r - .55*sampleColor.b - .028),.72);
      vec3 cities = vec3(1.,.68,.32) * light * 1.92;
      vec2 meridian = uv * vec2(24.,12.);
      vec2 lines = abs(fract(meridian + .5) - .5) / (fwidth(meridian) + .0001);
      float grid = 1. - smoothstep(.06,.88,min(lines.x,lines.y));
      vec3 dark = sea + land*(1.-smoothstep(.10,.49,light)) + cities;
      vec3 blue = texture(day,uv).rgb;
      vec3 bright = blue * vec3(.92,1.04,1.09) + vec3(.015,.13,.23);
      vec3 surface = mix(dark, bright*(.62+.44*lit), daylight);
      surface += vec3(.49,.21,.064)*twilight + vec3(.03,.065,.09)*grid*z;
      vec3 glow = mix(vec3(.08,.33,.76),vec3(.17,.59,1.),lit);
      glow = mix(glow, vec3(1.,.55,.25), twilight * .88);
      vec3 rim = (glow*pow(1.-z,4.) + vec3(.64,.92,1.)*pow(1.-z,23.)) * (.22+1.2*lit);
      vec3 globe = surface * (.7+.3*z) + rim*roundness;
      float d = max(0.,r-1.);
      float halo = .65*exp(-d*90.) + .24*exp(-d*16.) + .06*exp(-d*5.);
      vec3 air = (glow*halo + vec3(.56,.86,1.)*exp(-d*310.)) * (.18 + lit);
      float edge = smoothstep(-.85,.85,(r-1.)*shape.z);
      outputColor = mix(vec4(globe,1.),vec4(air, min(1.,halo))*roundness,edge);
    }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Link failed");
  gl.useProgram(program);
  const bend = gl.getUniformLocation(program, "flatness");
  const shape = gl.getUniformLocation(program, "shape");
  const view = gl.getUniformLocation(program, "view");
  const solar = gl.getUniformLocation(program, "sun");
  const textures = [gl.createTexture(), gl.createTexture()];
  gl.uniform1i(gl.getUniformLocation(program, "day"), 1);
  const rad = Math.PI / 180;
  return {
    prepare(night: HTMLImageElement, day: HTMLImageElement) {
      [night, day].forEach((image, i) => {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, textures[i]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.generateMipmap(gl.TEXTURE_2D);
      });
    },
    illuminate(sun: { lat: number; lon: number }) {
      gl.uniform2f(solar, sun.lon * rad, sun.lat * rad);
    },
    draw(lon: number, lat: number, radius: number, flatness = 0) {
      gl.uniform1f(bend, flatness);
      gl.viewport(0, 0, earth.width, earth.height);
      gl.uniform3f(shape, earth.width / 2, earth.height / 2, radius);
      gl.uniform2f(view, lon * rad, lat * rad);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      textures.forEach((t) => gl.deleteTexture(t));
      gl.deleteProgram(program);
    },
  };
}
