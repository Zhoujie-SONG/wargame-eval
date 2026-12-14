"""Render the portal atmosphere offline with numpy, Pillow and imageio-ffmpeg."""
from pathlib import Path
import subprocess
import numpy as np
from PIL import Image, ImageFilter, ImageChops
from imageio_ffmpeg import get_ffmpeg_exe

WEB = Path(__file__).resolve().parents[1] / 'app/public_web'
W, H, FPS, SECONDS = 1672, 940, 30, 12
rng = np.random.default_rng(21)
base = Image.open(WEB / 'bg-final.png').convert('RGB').crop((0, 0, W, H))
r,g,b = [np.asarray(c, np.float32) for c in base.split()]
Y,X = np.ogrid[:H,:W]
X,Y = X.astype('f'),Y.astype('f')


def gray(a):
    return Image.fromarray(np.clip(a,0,255).astype('uint8'))


def tint(mask, color):
    return Image.merge('RGB', tuple(mask.point(lambda v:v*k) for k in color))


def noise(w,h):
    src = Image.fromarray(rng.standard_normal((h,w)).astype('f'))
    return np.asarray(src.resize((W//2,H//2),Image.Resampling.BICUBIC))


# Separate fine luminous lines from broad terrain shading.
edge = b - np.asarray(base.getchannel('B').filter(ImageFilter.GaussianBlur(2)))
mesh = gray((edge-9)*2.85*np.clip((Y-340)/125,0,1))
warm = gray((r-b-12)*1.75*(r>102))
hot = warm.filter(ImageFilter.GaussianBlur(9))
# Mirror the source beyond both edges. Wrapping the darker left sky into
# the bright right edge would create a moving vertical seam.
WIND, FLOW = 324, 186
cloud = Image.fromarray(np.pad(np.asarray(base)[:292],
                               ((0,0),(WIND+1,WIND+1),(0,0)),mode='reflect'))
fade = np.clip((292-Y[:292])/56,0,1)
sky = gray(255*fade**2*(3-2*fade)*np.clip((b[:292]-8)/26,0,1))
mist = noise(11,15)*.57 + noise(22,36)*.31 + noise(55,86)*.19 + noise(119,145)*.1
mist = np.pad(mist, ((0,0),(FLOW+1,FLOW+1)),mode='reflect')


def wind(offset):
    start = WIND + 1 - offset
    i = int(start)
    # Interpolate fractional pixels for smooth drift at 30 fps.
    return Image.blend(cloud.crop((i,0,i+W,292)),
                       cloud.crop((i+1,0,i+W+1,292)),start-i)


def flow(offset):
    start = FLOW + 1 - offset
    i = int(start)
    f = start-i
    return (1-f)*mist[:,i:i+W//2]+f*mist[:,i+1:i+1+W//2]


x,y = X[:,::2],Y[::2]
belt = np.exp(-((y-(630+.32*x-.00009*x*x))/50)**2)
valley = np.exp(-((y-(414+.07*x+45*np.sin(x/390)))/56)**2)
haze = np.clip(b[::2,::2]/84,0,1)*(belt*42 + valley*48 + 20*np.exp(-((y-260)/75)**2))
# Broad, low-contrast light scattered along the distant ridge.
ridge = np.exp(-((y-382-27*np.sin(x/281))/47)**2) * np.clip(b[::2,::2]/86,0,1)
dust = rng.uniform(size=(132,4))


def frame(t):
    a = t*2*np.pi
    out = base.copy()
    mix = t*t*(3-2*t)
    drift = Image.blend(wind(t*WIND), wind((t-1)*WIND), mix)
    out.paste(drift,(0,0),sky)
    field = (1-mix)*flow(t*FLOW) + mix*flow((t-1)*FLOW)
    fog = haze*np.maximum(0,field+.62+.22*np.sin(2*a+x/130))
    fog += ridge*(7 + 4*np.sin(a-x/158) + 5*np.maximum(field,0))
    for sx,sy,phase in [(1036,428,0),(1267,384,2)]:
        d = sx-x
        axis = y-sy-d*(.69+.16*np.sin(a+phase))
        fog += (d>0)*np.exp(-(axis/(6+.15*np.maximum(d,0)))**2-d.clip(0)/115)*57
    glow = gray(fog).resize((W,H),Image.Resampling.BILINEAR)
    out = ImageChops.add(out,tint(glow,(.49,.78,1)))
    # A soft double wave follows the existing cool and amber highlights.
    wave = (.5+.5*np.cos(3*a-X/146-Y/340))**7
    light = ImageChops.multiply(mesh,gray(wave*252))
    out = ImageChops.add(out,tint(light,(.29,.71,1)))
    pulse = gray((.5+.5*np.cos(3*a-X/86+Y/144))**4*218)
    amber = ImageChops.multiply(ImageChops.add(hot,warm),pulse)
    out = ImageChops.add(out,tint(amber,(1,.55,.21)))
    # Sparse motes with individual lifetimes; no random state changes per frame.
    for px,py,seed,radius in dust:
        life = (t*2+seed)%1
        cx = int(px*W+life*98+9*np.sin(a+px*15))
        cy = int(400+py*535-life*152)
        if 4<=cx<W-4 and 4<=cy<H-4:
            strength = np.sin(np.pi*life)**2*(78+radius*102)
            color = (1,.53,.27) if cx<480 else (.48,.81,1)
            for dx,dy,factor in [(0,0,1),(1,0,.31),(-1,0,.31),(0,1,.31),(0,-1,.31)]:
                pos = (cx+dx,cy+dy)
                out.putpixel(pos,tuple(min(255,int(v+c*strength*factor)) for v,c in zip(out.getpixel(pos),color)))
    return out


if __name__ == '__main__':
    dest = WEB / 'portal-atmosphere.mp4'
    draft = dest.with_suffix('.tmp.mp4')
    cmd = [get_ffmpeg_exe(),'-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24',
           '-s',f'{W}x{H}','-r',str(FPS),'-i','-','-an','-c:v','libx264','-crf','16',
           '-preset','fast','-pix_fmt','yuv420p','-movflags','+faststart',str(draft)]
    with subprocess.Popen(cmd,stdin=subprocess.PIPE) as encoder:
        for n in range(FPS*SECONDS):
            encoder.stdin.write(frame(n/(FPS*SECONDS)).tobytes())
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError('Background encoding failed')
    draft.replace(dest)
    print(dest, dest.stat().st_size)
