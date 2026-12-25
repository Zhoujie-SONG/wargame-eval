"""Offline cinematic backdrop. Requires NumPy, OpenCV, ModernGL, imageio-ffmpeg."""
from pathlib import Path
import math
import subprocess
import sys
import cv2 as cv
import numpy as np
import moderngl as gl
from imageio_ffmpeg import get_ffmpeg_exe

WEB = Path(__file__).resolve().parents[1] / 'app/public_web'
W, H = 3840, 2160
FPS, SECONDS = 30, 12
S = W / 1672
# Screen-space anchors in the original illustration.
PADS = [(974,604, .84), (1021,640, 1.), (1280,684, 1.12)]
BEACONS = [(1036,427), (1267,383)]
TOKENS = [(1293,533),(1488,506),(1420,615)]
rng = np.random.default_rng(13)


def clean_plate():
    im_u8 = cv.imread(str(WEB/'bg-final.png'))
    h0, w0 = im_u8.shape[:2]
    im = im_u8.astype(np.float32)

    # Precisely traced polylines for all 4 baked-in static orange arcs in bg-final.png (1672x941),
    # leaving the hillside rocks, tanks, and illuminated ground hexagonal pads 100% untouched.
    curves = [
        [(1034,426),(1090,432),(1142,444),(1186,460),(1216,478),(1238,500),(1256,518),(1274,537)],
        [(973,605),(1007,560),(1041,524),(1079,496),(1118,476),(1155,468),(1190,473),(1228,492),(1248,510),(1260,522),(1274,537)],
        [(1001,635),(1045,592),(1083,559),(1119,536),(1158,516),(1190,506),(1228,492),(1270,482),(1304,478),(1348,477),(1390,483),(1430,496),(1476,518)],
        [(976,604),(1011,582),(1051,564),(1085,556),(1115,555),(1152,560),(1196,577),(1226,598),(1255,627),(1280,677)],
    ]
    wide_corridor = np.zeros((h0, w0), np.uint8)
    tight_corridor = np.zeros((h0, w0), np.uint8)
    ultra_tight = np.zeros((h0, w0), np.uint8)
    tx_map = np.zeros((h0, w0), np.float32)
    ty_map = np.zeros((h0, w0), np.float32)
    t_cnt = np.zeros((h0, w0), np.float32)
    for c in curves:
        pts = np.array(c, dtype=np.int32)
        cv.polylines(wide_corridor, [pts], False, 255, 18)
        cv.polylines(tight_corridor, [pts], False, 255, 9)
        cv.polylines(ultra_tight, [pts], False, 255, 5)
        for p0, p1 in zip(c[:-1], c[1:]):
            dx, dy = p1[0] - p0[0], p1[1] - p0[1]
            norm = float(math.hypot(dx, dy)) + 1e-6
            seg = np.zeros((h0, w0), np.uint8)
            cv.line(seg, p0, p1, 255, 9)
            m = seg > 0
            tx_map[m] += dx / norm
            ty_map[m] += dy / norm
            t_cnt[m] += 1.0
    arc_ang = np.arctan2(ty_map, tx_map)
    has_ang = t_cnt > 0

    yy, xx = np.mgrid[:h0, :w0]
    b, g, r = im[:, :, 0], im[:, :, 1], im[:, :, 2]

    # Step 1: Locally invert the wide additive orange halo strictly inside wide_corridor
    # so rock grain and white hex edges outside the 2px core stay 100% sharp.
    is_warm_arc = (wide_corridor > 0) & (r > b + 4)
    clean_valid = (~cv.dilate(is_warm_arc.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool) & (b > 6)).astype(np.float32)

    def smooth_ratio(num, den, valid, sigma=7.0):
        w_num = cv.GaussianBlur(num * valid, (0, 0), sigma)
        w_den = cv.GaussianBlur(den * valid, (0, 0), sigma)
        fallback = float(np.median(num[valid > 0.5] / np.maximum(den[valid > 0.5], 1.0)))
        out = np.where(w_den > 1e-2, w_num / np.maximum(w_den, 1e-2), fallback)
        return np.clip(out, 0.58, 1.05)

    k_rb = smooth_ratio(r, b, clean_valid, sigma=7.0)
    k_gb = smooth_ratio(g, b, clean_valid, sigma=7.0)

    corridor_soft = cv.GaussianBlur((wide_corridor > 0).astype(np.float32), (0, 0), 2.2)
    excess_r = np.maximum(0.0, r - b * k_rb - 0.5) * corridor_soft
    r1 = np.clip(r - excess_r, 0, 255)
    g1 = np.clip(g - excess_r * 0.45, 0, 255)
    b1 = np.clip(b - excess_r * 0.05, 0, 255)
    rem_g = np.maximum(0.0, g1 - b1 * k_gb - 0.5) * np.clip(excess_r / 5.0, 0, 1)
    g1 = np.clip(g1 - rem_g, 0, 255)
    deoranged = np.stack([b1, g1, r1], axis=2)

    # Step 2: Restrict inpainting strictly to the razor-thin ~3px arc ridge centerline (zero hillside speckles).
    warm_excess = np.maximum(0.0, r - b * k_rb)
    warm_ridge = warm_excess - cv.GaussianBlur(warm_excess, (0, 0), 1.8)
    r_ridge = r - cv.GaussianBlur(r, (0, 0), 1.4)
    core = (
        ((tight_corridor > 0) & (
            ((warm_ridge > 6.0) & (warm_excess > 7.5))
            | ((r_ridge > 9.5) & (warm_excess > 5.0))
        ))
        | ((ultra_tight > 0) & (warm_excess > 30.0))
    )
    core_mask = cv.dilate(core.astype(np.uint8) * 255, cv.getStructuringElement(cv.MORPH_CROSS, (3, 3)), iterations=1)
    mask_bool = core_mask > 0
    base_fixed = cv.inpaint(deoranged.astype(np.uint8), core_mask, 2, cv.INPAINT_TELEA).astype(np.float32)

    # Step 3: Bridge bright hex edges straight across the 3px arc thread and transfer crisp rock grain.
    ys, xs = np.where(mask_bool)
    lum = deoranged[:, :, 0] * 0.55 + deoranged[:, :, 1] * 0.35 + deoranged[:, :, 2] * 0.10
    clean_w = (~mask_bool).astype(np.float32)
    local_mean_lum = cv.GaussianBlur(np.where(~mask_bool, lum, 0.0), (0, 0), 9.0) / np.maximum(
        cv.GaussianBlur(clean_w, (0, 0), 9.0), 1e-3
    )
    deor_detail = deoranged - cv.GaussianBlur(deoranged, (0, 0), 2.2)
    angles = np.linspace(0, math.pi, 24, endpoint=False)
    bridged = base_fixed.copy()
    for y, x in zip(ys, xs):
        a_arc = float(arc_ang[y, x]) if has_ang[y, x] else None
        best_score = 0.0
        best_col = None
        base_l = float(local_mean_lum[y, x])
        for theta in angles:
            if a_arc is not None:
                diff = abs(((theta - a_arc + math.pi / 2) % math.pi) - math.pi / 2)
                if diff < math.radians(30):
                    continue
            dx, dy = math.cos(theta), math.sin(theta)
            p_pos = p_neg = None
            for d in range(1, 6):
                nx, ny = int(round(x + dx * d)), int(round(y + dy * d))
                if 0 <= nx < w0 and 0 <= ny < h0 and not mask_bool[ny, nx]:
                    p_pos = (nx, ny, d)
                    break
            for d in range(1, 6):
                nx, ny = int(round(x - dx * d)), int(round(y - dy * d))
                if 0 <= nx < w0 and 0 <= ny < h0 and not mask_bool[ny, nx]:
                    p_neg = (nx, ny, d)
                    break
            if p_pos is None or p_neg is None:
                continue
            x1, y1, d1 = p_pos
            x2, y2, d2 = p_neg
            if d1 + d2 > 7:
                continue
            x1b, y1b = int(round(x + dx * (d1 + 1))), int(round(y + dy * (d1 + 1)))
            x2b, y2b = int(round(x - dx * (d2 + 1))), int(round(y - dy * (d2 + 1)))
            if not (0 <= x1b < w0 and 0 <= y1b < h0 and 0 <= x2b < w0 and 0 <= y2b < h0):
                continue
            l1 = min(float(lum[y1, x1]), float(lum[y1b, x1b]))
            l2 = min(float(lum[y2, x2]), float(lum[y2b, x2b]))
            min_l = min(l1, l2)
            if min_l > base_l + 18.0 and abs(l1 - l2) < 40.0:
                score = (min_l - base_l) - 0.4 * abs(l1 - l2) - 2.5 * (d1 + d2)
                if score > best_score:
                    best_score = score
                    t = d1 / float(d1 + d2)
                    best_col = (1.0 - t) * deoranged[y1, x1] + t * deoranged[y2, x2]
        if best_col is not None:
            bridged[y, x] = np.maximum(base_fixed[y, x], best_col)
        elif a_arc is not None:
            nx, ny = int(round(x - math.sin(a_arc) * 3.0)), int(round(y + math.cos(a_arc) * 3.0))
            if 0 <= nx < w0 and 0 <= ny < h0 and not mask_bool[ny, nx]:
                bridged[y, x] = np.clip(base_fixed[y, x] + deor_detail[ny, nx] * 0.65, 0, 255)

    im = np.clip(bridged, 0, 255).astype(np.float32)

    # Recover darker hillside color below the former static searchlight cones.
    mask = np.zeros((h0, w0), np.uint8)
    for bx,by in BEACONS:
        d = np.maximum(0,bx-xx)
        delta = yy-by-d*(.65 if bx<1100 else .79)
        ramp = np.clip((yy-by+2)/8,0,1)*np.clip((by+138-yy)/44,0,1)
        wash = np.exp(-((abs(delta)/(8+d*.32))**4))*ramp*(xx<bx+5)
        alt=cv.remap(im,(xx+235).astype('f'),(yy+2).astype('f'),cv.INTER_LINEAR)
        im += (alt-im)*wash[:,:,None]
        cv.circle(mask,(bx,by),5,255,-1)
    im = cv.inpaint(im.clip(0,255).astype('uint8'), mask, 5, cv.INPAINT_TELEA)
    large = cv.resize(im,(W,H),interpolation=cv.INTER_LANCZOS4)
    # Fine relief is procedural; the original remains the source of the broad contours.
    sharp = cv.addWeighted(large,1.42,cv.GaussianBlur(large,(0,0),1.6),-.42,0)
    grain = np.random.default_rng(41).normal(0,1.8,(H,W)).astype('f')
    grain *= np.clip((np.arange(H)[:,None]-790)/530,0,1)
    return np.clip(sharp+grain[:,:,None],0,255).astype('uint8')


def paint_models(im):
    # Orthographic meshes are rendered at double resolution in each local tile.
    anchors=[]
    for ix,(cx,cy,k) in enumerate(PADS):
        size=round(110*S)
        l,t=round(cx*S)-size,round(cy*S)-size
        tile=im[t:t+2*size,l:l+2*size]
        m=cv.resize(tile,(4*size,4*size))
        def project(x,y,z):
            return np.array([x*.92-y*.39, x*.115+y*.28-z])
        def pt(v):
            return tuple(np.rint(2*size+2*S*k*project(*v)).astype('int32'))
        def color(rgb): return tuple(int(c) for c in rgb[::-1])
        def face(vertices,rgb):
            cv.fillConvexPoly(m,np.array([pt(v) for v in vertices]),color(rgb),cv.LINE_AA)
        def line(a,b,rgb,width=.36):
            cv.line(m,pt(a),pt(b),color(rgb),max(1,round(width*S*k*2)),cv.LINE_AA)
        def box(x,y,z,w,d,h,windows=False,shell=1.):
            a,b=x-w/2,x+w/2
            c,e=y-d/2,y+d/2
            f=z+h
            def mat(rgb):return [v*shell for v in rgb]
            face([(a,e,z),(b,e,z),(b,e,f),(a,e,f)],mat((32,39,44)))
            face([(b,c,z),(b,e,z),(b,e,f),(b,c,f)],mat((14,24,35)))
            face([(a,c,f),(b,c,f),(b,e,f),(a,e,f)],mat((74,86,95)))
            line((a,c,f),(b,c,f),(157,185,201))
            line((b,c,f),(b,e,f),(114,144,163))
            line((a,e,f),(b,e,f),(207,132,83))
            line((a,e,f),(a,e,z),(148,80,44))
            for u in np.arange(a+2,b-1,3):
                line((u,e,z),(u,e,f-.6),(13,21,31),.45)
                if windows:
                    for v in np.arange(z+2,f-1,4):
                        line((u-.6,e,v),(u+.75,e,v),rng.choice([[255,182,99],[255,213,152],[80,98,104],[21,25,32]]),.85)
            for v in np.arange(c+1,e-1,2.6):
                line((b,v,z),(b,v,f),(7,14,23),.5)
                if windows:
                    line((b,v,f-2),(b,v+1.3,f-2),(253,154,72),.7)
        # Raised platform, staggered modular buildings, service decks and roof beacons.
        box(0,0,0,55,31,2)
        box(13,-6,2,21,14,13,True)
        box(14,-7,15,12,8,2)
        box(-10,0,2,21,20,23+ix*3,True)
        z=25+ix*3
        box(-10,0,z,23,22,1.4)
        box(-10,0,z+1.4,16,14,5,True,.8)
        box(-10,0,z+6.4,18,16,1)
        box(-11,0,z+7.4,7,6,2)
        line((-11,0,z+9),(-11,0,z+21),(147,171,185),.7)
        line((-11,0,z+20),(-11,0,z+21),(255,100,54),1.2)
        box(10,8,2,23,12,8,True)
        for u in (4,10,16): box(u,8,10,4,7,2,False,.83)
        tile[:]=cv.resize(m,(size*2,size*2),interpolation=cv.INTER_AREA)
        anchors.append(project(-10,0,z+7.4)*k+[cx,cy])
    return anchors


def drone():
    # A separate transparent sprite for the animated aerial layer.
    m=np.zeros((192,384,4),np.uint8)
    def poly(p,c):cv.fillConvexPoly(m,np.array(p),(*c,255),cv.LINE_AA)
    for sign in [-1,1]:
        for side in [-1,1]:
            x,y=192+sign*117+side*27,92+side*29
            cv.ellipse(m,(x,y-18),(46,8),0,0,360,(175,220,255,65),-1,cv.LINE_AA)
            cv.ellipse(m,(x,y-18),(45,7),0,0,360,(185,219,239,150),2,cv.LINE_AA)
            cv.line(m,(192,98),(x,y),(9,17,24,255),14,cv.LINE_AA)
            cv.line(m,(192,93),(x,y-5),(109,141,163,255),3,cv.LINE_AA)
            cv.rectangle(m,(x-9,y-18),(x+9,y+6),(8,18,30,255),-1)
            cv.circle(m,(x,y+4),5,(255,96,48,255) if sign<0 else (116,245,255,255),-1)
    poly([(138,99),(167,78),(228,80),(244,91),(215,129),(164,125)],(5,14,21))
    poly([(138,99),(167,78),(228,80),(244,91),(204,105)],(59,83,103))
    poly([(148,97),(169,82),(208,82),(179,95)],(122,155,175))
    cv.line(m,(155,108),(186,111),(107,225,255,255),4)
    cv.circle(m,(172,128),10,(17,27,32,255),-1)
    return m

VERT = """
#version 330
void main(){
    vec2 uv=vec2(gl_VertexID==1 ? 2:0,gl_VertexID==2 ? 2:0);
    gl_Position=vec4(uv*2.-1.,0.,1.);
}
"""
FRAG = """
#version 330
uniform sampler2D plate, sprite, mist;
uniform float time;
uniform int passID;
uniform vec2 sources[3], roofs[3], lamps[2];
out vec4 pixel;
const float tau=6.283185307;
const vec2 res=vec2(3840,2160), size=vec2(1672,940);
const vec3 ice=vec3(.43,.76,1.),gold=vec3(1.,.43,.16);
float sq(float x){return x*x;}
float bloom(vec2 d,float r){return exp(-dot(d,d)/(r*r));}
vec3 cloud(vec2 uv,float phase){
    uv.x=1.-abs(1.-abs(uv.x-.194*phase));
    return texture(plate,uv).rgb;
}
void main(){
    vec2 uv=gl_FragCoord.xy/res,p=uv*size;
    float a=tau*time, fade=smoothstep(0.,1.,time);
    vec3 col=texture(plate,uv).rgb;
    if(p.y<294.){
        vec3 sky=mix(cloud(uv,time),cloud(uv,time-1.),fade);
        col=mix(col,sky,1.-smoothstep(218.,294.,p.y));
    }
    float n=texture(mist,uv*vec2(1.,2.)-vec2(time,0.)).r;
    float m=texture(mist,uv*vec2(2.,3.)-vec2(time,0.)).r;
    float f=max(0.,n+.57*m-.48+.1*sin(2.*a+p.x/130.));
    float band=exp(-sq((p.y-630.-.32*p.x+.00009*p.x*p.x)/50.));
    float valley=exp(-sq((p.y-420.-.07*p.x-42.*sin(p.x/390.))/62.));
    float ridge=exp(-sq((p.y-380.-27.*sin(p.x/281.))/49.));
    float haze=f*(.31*band+.32*valley+.15*exp(-sq((p.y-252.)/73.)))+.045*ridge;
    vec3 light=ice*haze*min(1.,col.b*3.);
    if(p.y>350.){
        float wave=pow(.5+.5*cos(3.*a-p.x/146.-p.y/340.),7.);
        float edge=col.b-.5*(texture(plate,uv+vec2(0.,.002)).b+texture(plate,uv-vec2(0.,.002)).b);
        light+=ice*wave*max(0.,edge-.025)*1.6;
        light+=gold*max(0.,col.r-col.b-.06)*pow(.5+.5*cos(a*3.-p.x/86.+p.y/144.),4.);
    }
    if(passID==1){pixel=vec4(col,1.);return;}
    if(passID==2){pixel=vec4(light,1.);return;}
    if(passID>=3)light=vec3(0);
    if(p.x>670. && p.y>310. && p.y<660.){
        for(int i=0;i<2;i++){
            vec2 v=p-lamps[i];
            float sweep=.77+.39*sin(a*(1.+float(i))+float(i)*2.1);
            vec2 dir=vec2(-cos(sweep),sin(sweep));
            float d=dot(v,dir),width=1.5+.154*max(d,0.);
            float side=dot(v,vec2(dir.y,-dir.x));
            float cone=exp(-sq(side/width))*smoothstep(-1.,2.,d)*(1.-smoothstep(50.,214.,d));
            light+=ice*cone*(.58+.28*n)/(1.+max(d,0.)*.009);
            light+=vec3(.84,.95,1.)*bloom(v,2.2)*1.7+ice*bloom(v,9.)*.46;
            light+=ice*bloom((v-dir*164.)*vec2(.75,1.8),32.)*.22;
        }
    }
    if(passID==3){pixel=vec4(light,1.);return;}
    if(passID>=4)light=vec3(0);
    if(p.x>840. && p.y>300. && p.y<760.){
        for(int i=0;i<3;i++){
            vec2 s=sources[i],e=roofs[i];
            float u=clamp((p.x-s.x)/(e.x-s.x),0.,1.);
            float rise=vec3(122.,97.,73.)[i];
            vec2 c=mix(s,e,u)-vec2(0.,4.*rise*u*(1.-u));
            float slope=(e.y-s.y-4.*rise*(1.-2.*u))/(e.x-s.x);
            float dist=length(p-c)/sqrt(1.+slope*slope);
            float q=fract(time*3.+float(i)*.333333);
            float spark=exp(-sq((q-.786)/.043));
            float travel=smoothstep(.12,.79,q);
            float head=exp(-sq((travel-u)*26.))*smoothstep(.10,.17,q)*(1.-smoothstep(.74,.82,q));
            float trail=exp(-sq((travel-u)*5.))*step(u,travel)*(1.-smoothstep(.75,.93,q));
            vec3 line=vec3(1.,.67,.4)*exp(-sq(dist/.55))+gold*.34*exp(-sq(dist/2.));
            light+=line*(.46+trail*.8+head);
            light+=gold*head*exp(-sq(dist/4.))*.86;
            light+=gold*(.27+exp(-sq((q-.13)/.035)))*bloom(p-s,4.);
            light+=gold*.23*bloom(p-e,18.);
            light+=spark*(gold*bloom(p-e,26.)+vec3(1.,.83,.5)*bloom(p-e,5.));
            light+=gold*exp(-sq((length((p-e)*vec2(1.,2.))-max(q-.78,0.)*160.)/1.3))*smoothstep(.78,.8,q)*(1.-smoothstep(.81,.97,q))*.55;
        }
    }
    if(passID==4){pixel=vec4(light,1.);return;}
    if(passID==5)light=vec3(0);
    // Rising motes on a looping sequence of staggered cells.
    if(p.y>365.){
        vec2 cell=vec2(99.,78.);
        vec2 q=p/cell;
        vec2 id=floor(q);
        float seed=fract(sin(dot(id,vec2(12.9898,78.233)))*43758.5453);
        float life=fract(2.*time+seed);
        vec2 drift=vec2(.25*sin(a+seed*64.),.42-.84*life);
        float particle=bloom((fract(q)-.5-drift)*cell,.83);
        light+=mix(gold,ice,smoothstep(400.,680.,p.x))*particle*.56*sq(sin(life*3.14159265))*smoothstep(365.,510.,p.y);
    }
    if(passID==5){pixel=vec4(light,1.);return;}
    col+=light;
    if(passID==6){pixel=vec4(col,1.);return;}
    if(p.y>130. && p.y<470.){
        for(int i=0;i<3;i++){
            vec2 center=vec2[3](vec2(362,312),vec2(1258,252),vec2(1426,295))[i];
            float phase=a+float(i)*2.25;
            center+=vec2(63.*sin(phase),15.*cos(phase)+4.*sin(phase*3.));
            float tilt=.07*cos(phase);
            vec2 d=mat2(1.,tilt,-tilt,1.)*(p-center);
            float span=vec3(84.,96.,56.)[i];
            vec2 st=d/vec2(span,span*.5)+.5;
            if(all(greaterThan(st,vec2(0.))) && all(lessThan(st,vec2(1.)))){
                vec4 drone=texture(sprite,st);
                col=mix(col,drone.rgb+ice*.032,drone.a);
                col+=gold*bloom(d-vec2(-.234,.078)*span,3.2)*(.42+.56*pow(.5+.5*cos(a*10.),12.));
                col+=ice*bloom(d-vec2(.375,.078)*span,3.)*.52;
            }
        }
    }
    pixel=vec4(col,1.);
}
"""


def renderer():
    base=clean_plate()
    anchors=paint_models(base)
    ctx=gl.create_standalone_context()
    program=ctx.program(vertex_shader=VERT,fragment_shader=FRAG)
    program['sources'].value=TOKENS
    program['roofs'].value=[tuple(p) for p in anchors]
    program['lamps'].value=BEACONS
    # Periodic, multi-scale noise with continuous edges.
    mist=np.zeros((512,1024),np.float32)
    for cols,rows,weight in [(12,16,.6),(24,32,.3),(64,64,.16),(132,128,.08)]:
        data=rng.normal(size=(rows,cols)).astype('f')
        y,x=np.mgrid[:512,:1024].astype('f')
        mist+=weight*cv.remap(data,x*cols/1024,y*rows/512,cv.INTER_CUBIC,borderMode=cv.BORDER_WRAP)
    mist=(127+64*mist).clip(0,255).astype('uint8')[:,:,None]
    textures=[]
    for i,(name,data) in enumerate([('plate',cv.cvtColor(base,cv.COLOR_BGR2RGB)),('sprite',drone()),('mist',mist)]):
        tex=ctx.texture((data.shape[1],data.shape[0]),data.shape[2],data.tobytes())
        tex.repeat_x=tex.repeat_y=name=='mist'
        tex.use(i)
        textures.append(tex)
        program[name].value=i
    vao=ctx.vertex_array(program,[])
    fb=ctx.simple_framebuffer((W,H))
    fb.use()
    def render(t, pass_id=0):
        program["passID"].value=pass_id
        program['time'].value=t
        vao.render(vertices=3)
        return fb.read(components=3)
    return render


if __name__=='__main__':
    render=renderer()
    if '--preview' in sys.argv:
        for n in (0,1,2):
            rgb=np.frombuffer(render(n*.091),np.uint8).reshape(H,W,3)
            cv.imwrite(f'portal-check{n}.jpg',cv.resize(rgb[:,:,::-1],(1672,940),interpolation=cv.INTER_AREA))
        sys.exit()
    dest=WEB/'portal-4k.mp4'
    temp=dest.with_suffix('.tmp.mp4')
    args=['-c:v','h264_nvenc','-preset','p5','-rc','vbr','-cq','16','-b:v','20M','-maxrate','40M','-bufsize','40M']
    if '--cpu' in sys.argv:
        args=['-c:v','libx264','-preset','fast','-crf','16']
    cmd=[get_ffmpeg_exe(),'-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24',
         '-s',f'{W}x{H}','-r',str(FPS),'-i','-','-an',*args,'-pix_fmt','yuv420p','-movflags','+faststart',str(temp)]
    with subprocess.Popen(cmd,stdin=subprocess.PIPE) as encoder:
        for n in range(FPS*SECONDS):
            data=render(n/(FPS*SECONDS))
            if n==0:
                rgb=np.frombuffer(data,np.uint8).reshape(H,W,3)
                cv.imwrite(str(WEB/'portal-4k.webp'),rgb[:,:,::-1],[cv.IMWRITE_WEBP_QUALITY,94])
            encoder.stdin.write(data)
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError('Encoding failed')
    temp.replace(dest)
    print(dest,dest.stat().st_size)
