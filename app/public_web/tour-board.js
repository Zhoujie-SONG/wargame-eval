import * as THREE from './vendor/three.module.min.js';

// Draw the two diagrams once in local plate coordinates.
function diagram(profile) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  ctx.translate(512, 512);
  ctx.rotate(Math.PI / 4);
  const polar = (r, i) => [r * Math.cos(i * Math.PI / 3), r * Math.sin(i * Math.PI / 3)];
  function path(points, width, alpha, fill = false) {
    ctx.beginPath();
    points.forEach(([x,y]) => ctx.lineTo(x,y));
    if (fill) {
      ctx.closePath();
      ctx.fillStyle = 'rgba(92,255,234,.23)';
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255,255,255,' + alpha + ')';
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  const nodes = profile
    ? [410,305,430,345,274,378].map(polar)
    : [[-476,74],[-243,-62],[-206,-274],[-67,-465],[-32,142],[202,-28],[388,143],[60,382],[-64,-213],[406,-192]];
  if (profile) {
    for (let i=0; i<6; i++) {
      path([[0,0],polar(473,i)],2,.55);
      path(Array.from({length:7},(_,j)=>polar(79*(i+1),j)),2,.55);
    }
    path(nodes,6,1,true);
  } else {
    for (const branch of [[1,2,3],[1,4,5,6],[4,7]]) path(branch.map(i=>nodes[i]),4,.55);
    path([0,1,8,5,9].map(i=>nodes[i]),7,1);
  }
  for (const [x,y] of nodes) {
    const glow = ctx.createRadialGradient(x,y,0,x,y,90);
    glow.addColorStop(0,'#ffffffa0');
    glow.addColorStop(1,'#fff0');
    ctx.fillStyle=glow;
    ctx.fillRect(x-90,y-90,180,180);
    ctx.beginPath();
    ctx.arc(x,y,29,0,Math.PI*2);
    ctx.strokeStyle='#fff';
    ctx.lineWidth=4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x,y,13,0,Math.PI*2);
    ctx.fillStyle='#fff';
    ctx.fill();
  }
  return new THREE.CanvasTexture(canvas);
}

const vertex = `
uniform float relief;
varying vec2 coord;
varying float altitude;
varying vec3 local;
float hill(vec2 p, vec2 c, vec2 span) {
  vec2 d=(p-c)/span;
  return exp(-dot(d,d));
}
void main(){
  coord=uv;
  local=position;
  vec2 p=uv-.5;
  vec2 q=p+.024*sin(23.*p.yx)+.013*cos(43.*p);
  altitude=(hill(q,vec2(-.2,.13),vec2(.19,.25))+.68*hill(q,vec2(.2,-.12),vec2(.16,.2))
    +.43*hill(q,vec2(.24,.27),vec2(.135,.2)))*smoothstep(.0,.12,.5-max(abs(p.x),abs(p.y)));
  vec3 v=position;
  v.z+=altitude*relief;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(v,1.);
}`;

const fragment = `
uniform vec3 tone;
uniform float opacity, relief, scan;
uniform sampler2D graphic;
varying vec2 coord;
varying float altitude;
varying vec3 local;
float hexEdge(vec2 uv) {
  vec2 cell=vec2(1.,1.73205);
  vec2 a=mod(uv,cell)-cell*.5;
  vec2 b=mod(uv-cell*.5,cell)-cell*.5;
  vec2 v=abs(dot(a,a)<dot(b,b)?a:b);
  float d=.5-max(v.x,dot(v,vec2(.5,.866025)));
  return 1.-smoothstep(0.,max(fwidth(d),.012),d);
}
void main(){
  vec2 p=coord-.5;
  float edge=.5-max(abs(p.x),abs(p.y));
  float rim=1.-smoothstep(.001,.006,edge);
  float glint=exp(-abs(p.x+p.y-.4)*9.);
  float sweep=exp(-abs(p.x-p.y-scan)*11.);
  float grid=hexEdge(coord*16.);
  vec3 color=tone*(.32+.20*glint+.33*sweep+.12*grid+.20*(.5-p.y));
  if(relief>0.){
    float level=altitude*18.;
    float line=1.-smoothstep(0.,max(.03,fwidth(level)*1.2),abs(fract(level+.5)-.5));
    vec3 n=normalize(cross(dFdx(local+vec3(0.,0.,altitude*relief)),dFdy(local+vec3(0.,0.,altitude*relief))));
    color+=tone*(.32*altitude+.16*n.x+.15*grid)+vec3(.24,.46,.67)*line*smoothstep(.02,.15,altitude);
    float a=length((p-vec2(-.18,.13))*vec2(1.,1.));
    float b=length(p-vec2(.19,-.12));
    float r=min(a,b);
    color+=(a<b ? vec3(1.,.4,.17):vec3(.43,.95,1.))*
      (1.6*exp(-r*32.)+exp(-abs(r-.054)*240.)+.5*exp(-abs(r-.086)*260.));
  } else {
    color+=mix(tone,vec3(1.),.7)*texture2D(graphic,coord).a;
  }
  color+=rim*(.5+.42*glint)+.13*exp(-edge*35.);
  gl_FragColor=vec4(color,opacity*(.91+.09*rim));
}`;

export function createBoard(host) {
  const renderer=new THREE.WebGLRenderer({alpha:true, antialias:false, powerPreference:'low-power'});
  const scene=new THREE.Scene();
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,20);
  camera.position.z=5;
  const diagrams=[diagram(false),diagram(true)];
  const plates=[[.2,.65,1.],[1.,.37,.27],[.12,.91,.77]].map((rgb,i)=>{
    const group=new THREE.Group();
    const material=new THREE.ShaderMaterial({
      transparent:true,depthWrite:false,vertexShader:vertex,fragmentShader:fragment,
      uniforms:{
        tone:{value:new THREE.Vector3(...rgb)},opacity:{value:0},scan:{value:0},
        relief:{value:i?0:.16},graphic:{value:diagrams[i===2?1:0]},
      },
    });
    const face=new THREE.Mesh(new THREE.PlaneGeometry(1.26,1.26,i?1:96,i?1:96),material);
    const side=new THREE.Mesh(new THREE.BoxGeometry(1.26,1.26,.037),new THREE.MeshBasicMaterial({
      transparent:true,depthWrite:false,color:new THREE.Color(...rgb),opacity:0,
    }));
    side.position.z=-.02;
    const rim=new THREE.LineSegments(new THREE.EdgesGeometry(side.geometry),new THREE.LineBasicMaterial({
      color:0xbceaff,transparent:true,depthWrite:false,
    }));
    rim.position.z=side.position.z;
    group.add(side,rim,face);
    scene.add(group);
    return {group,material,side,rim,face};
  });
  const canvas=renderer.domElement;
  const fallback=()=>host.classList.remove('is-3d');
  canvas.addEventListener('webglcontextlost',fallback);
  host.append(canvas);
  let last=-1;
  const clamp=x=>Math.max(0,Math.min(1,x));
  const smooth=x=>clamp(x)**2*(3-2*clamp(x));
  return (p,width)=>{
    const size=Math.min(1180,Math.round(width*Math.max(1.25,devicePixelRatio)));
    if (canvas.width!==size) {
      renderer.setSize(size,size,false);
      last=-1;
    }
    if (renderer.getContext().isContextLost()) return;
    if (p===last && host.classList.contains('is-3d')) return;
    last=p;
    const lift=smooth((p-.18)/.62);
    const split=smooth((p-.45)/.5);
    plates.forEach(({group,material,side,rim,face},i)=>{
      const d=i+1-p;
      const weight=smooth(1-Math.abs(d));
      const strength=i===0?1-split+split*weight:weight;
      const alpha=(.21+.79*strength)*(i?split:1);
      const offset=Math.sign(d)*(smooth(Math.abs(d))*.395+.18*Math.max(0,Math.abs(d)-1));
      group.position.y=-offset*split;
      group.rotation.set(-1.29+.24*lift,0,.29+.495*lift);
      group.scale.setScalar(.895+.105*strength);
      material.uniforms.opacity.value=alpha;
      material.uniforms.scan.value=2.7*(p-.48)-i*2.7;
      material.uniforms.relief.value=i?0:.195-.05*lift;
      side.material.opacity=alpha*.46;
      rim.material.opacity=alpha*.86;
      // Fixed back-to-front order keeps the sheets continuous at crossings.
      side.renderOrder=(2-i)*3;
      rim.renderOrder=side.renderOrder+1;
      face.renderOrder=side.renderOrder+2;
    });
    renderer.render(scene,camera);
    host.classList.add('is-3d');
  };
}
