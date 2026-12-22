import numpy as np, math
from PIL import Image, ImageDraw, ImageFilter, ImageChops
import os; A=os.environ.get('ANGELI','./')  # cartella con le foto di partenza
rng=np.random.default_rng(11)
SRC=dict(ginocchio='ginocchio',pittura='pittura',profilo='profilo',disegno='disegno')
def load(k): return Image.open(A+SRC[k]+'.jpg').convert('RGB')
def smooth(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def noise(h,w,base,oct=5):
    out=np.zeros((h,w)); amp=1
    for o in range(oct):
        g=rng.random((max(2,int(h/base*2**o))+2,max(2,int(w/base*2**o))+2))
        out+=amp*np.asarray(Image.fromarray((g*255).astype('uint8')).resize((w,h),Image.BICUBIC),float)/255; amp*=.5
    return (out-out.min())/(out.max()-out.min())
def finish(a,grain=.022,fringe=2):
    """a: HxW (0..1). Grana, righe e un filo di aberrazione cromatica."""
    h,w=a.shape[:2]
    if a.ndim==2: a=np.repeat(a[...,None],3,2)
    a=a.copy(); a[:,fringe:,0]=a[:,:-fringe,0].copy(); a[:,:-fringe,2]=a[:,fringe:,2].copy()
    g=np.asarray(Image.fromarray((rng.random((h//2+1,w//2+1))*255).astype('uint8')).resize((w,h),Image.BILINEAR),float)/255-.5
    a+=(g*grain*2)[...,None]*(.35+a)
    a[a<.012]=0
    return Image.fromarray((np.clip(a,0,1)*255).astype('uint8'))
def pixelate(a,cells,size):
    h,w=a.shape[:2]
    for _ in range(cells):
        s=int(size*rng.choice([.5,1,2])); y=int(rng.integers(0,h-s*3)); x=int(rng.integers(0,w-s*6)); H=s*int(rng.integers(1,3)); W=s*int(rng.integers(2,6))
        b=a[y:y+H,x:x+W]
        if b.mean()<.06: continue
        q=s//2 or 1; b=b[::q,::q]; a[y:y+H,x:x+W]=np.repeat(np.repeat(b,q,0),q,1)[:H,:W]
    return a
def place(im,W,H,scale,cx,cy,crop=None,colour=False):
    """im ingrandita a `scale` volte la larghezza W, centrata in cx,cy (frazioni)"""
    if crop: im=im.crop(tuple(int(c*s) for c,s in zip(crop,(im.width,im.height)*2)))
    w=int(W*scale); h=int(w*im.height/im.width); im=im.resize((w,h),Image.LANCZOS)
    im=im.filter(ImageFilter.UnsharpMask(3,60,2))
    c=Image.new('RGB',(W,H)); c.paste(im,(int(W*cx-w/2),int(H*cy-h/2)))
    a=np.asarray(c,float)/255
    if not colour: a=np.repeat(a.mean(2,keepdims=True),3,2)
    # bordi dell'immagine che svaniscono nel nero
    x0,y0=W*cx-w/2,H*cy-h/2; yy,xx=np.mgrid[0:H,0:W]
    m=smooth(x0,x0+w*(.14 if W<H else .34),xx) if x0>0 else 1
    m=m*(1-smooth(x0+w*.86,x0+w,xx)) if x0+w<W-1 else m
    if y0>0: m=m*smooth(y0,y0+h*.14,yy)
    if y0+h<H-1: m=m*(1-smooth(y0+h*.72,y0+h,yy))
    return a*(m[...,None] if np.ndim(m) else m)
def curve(a,k=1.12,b=.03): return np.clip((a-b)*k,0,1)
def feather(d,x,y,ang,l,w,lum,al=255):
    n=26; c,s=math.cos(ang),math.sin(ang); L=[];R=[]; bend=.10
    def P(t,o): px=t*l; py=o+bend*l*t*t; return (x+c*px-s*py,y+s*px+c*py)
    for i in range(n+1):
        t=i/n; k=min(1,t*7)**.6*(1-max(0,(t-.80)/.20)**2.2)**.5 if t<1 else 0
        L.append(P(t,-w*.42*k)); R.append(P(t,w*.58*k))
    v=int(255*lum); d.polygon(L+R[::-1],fill=(v,v,v,al))
    for i in range(int(l/5)):   # barbe
        t=.06+.92*i/(l/5); q=min(n-1,int(t*n)); base=P(max(0,t-.09),0)
        for side,e in ((L,1),(R,1)):
            z=int(v*rng.uniform(.62,1.0)); d.line([base,side[q]],fill=(z,z,z,al),width=2)
    for i in range(int(l/46)):  # spacchi
        q=int(rng.integers(6,n-2)); t=q/n; side=L if rng.random()<.5 else R; d.line([P(max(0,t-.07),0),side[q]],fill=(0,0,0,170),width=3)
    d.line(R,fill=(0,0,0,235),width=5); d.line(L,fill=(min(255,v+40),)*3+(al,),width=2)
    d.line([P(i/n,0) for i in range(n)],fill=(int(v*.55),)*3+(al,),width=max(2,int(w*.05)))
def wing(S,size,side=1,open=1.0):
    """Ala vista da dietro, radice in basso verso il corpo: remiganti, secondarie e tre file di copritrici."""
    im=Image.new('RGBA',(S,S)); d=ImageDraw.Draw(im); x0,y0=S*.10,S*.60
    def arm(u): # spalla -> polso -> mano
        return x0+size*(.42*u+.10*u*u), y0-size*(.46*math.sin(u*1.75)*open)
    rows=[(17,.62,.105,(1.55,-.62),.80),(17,.42,.10,(1.60,-.40),.88),(16,.27,.088,(1.65,-.2),.95),(15,.17,.07,(1.7,.05),1.0),(14,.10,.055,(1.75,.3),1.0)]
    for r,(n,l,w,(a0,a1),lum) in enumerate(rows):
        for i in range(n):
            u=i/(n-1); x,y=arm(u); ang=a0+(a1-a0)*u**1.12+rng.normal(0,.018)
            ll=size*l*(.62+.5*math.sin(.35+u*2.0))*rng.uniform(.96,1.04)
            feather(d,x,y,ang,ll,size*w*(1-.25*u),lum*rng.uniform(.86,1.0))
    return im if side==1 else im.transpose(Image.FLIP_LEFT_RIGHT)
def glow(a,rs=((8,.35),(40,.5),(120,.45))):
    im=Image.fromarray((np.clip(a,0,1)*255).astype('uint8')); out=a.copy()
    for r,k in rs: out=1-(1-out)*(1-k*np.asarray(im.filter(ImageFilter.GaussianBlur(r)),float)/255)
    return out
def smoke(W,H,cy=.8,amt=.35):
    n=noise(H,W,W*.7,5); yy=np.mgrid[0:H,0:W][0]/H; return amt*np.clip(n-.35,0,1)*np.exp(-((yy-cy)/.33)**2)*1.6
def melt(im,W,H,scale,cx,cy,crop,at):
    """La luce che cola: a blocchi di colonne l'ultima riga si allunga verso il basso."""
    a=place(im,W,H,scale,cx,cy,crop)[...,0]; x=0
    while x<W:
        w=int(rng.choice([4,8,12,20,34])); y=int(H*at*rng.uniform(.62,1.12)); n=H-y
        band=a[y:y+1,x:x+w]; k=np.exp(-np.arange(n)/(H*rng.uniform(.05,.30)))[:,None]
        if rng.random()<.82: a[y:,x:x+w]=np.maximum(a[y:,x:x+w]*.25,np.repeat(band,n,0)*k)
        if rng.random()<.16: d=int(rng.integers(10,70)); y1=int(rng.integers(0,int(H*at))); a[y1:y1+d*3,x:x+w]=np.roll(a[y1:y1+d*3,x:x+w],d,0)
        x+=w
    return glow(a,((14,.25),(70,.4)))
def halo(W,H,cx,cy,R): # figura assente: solo ali e alone
    m=min(W,H); S=int(R*2.6); w=wing(S,R*1.25)
    c=Image.new('RGB',(W,H)); X,Y=int(W*cx),int(H*cy)
    for s in (1,-1):
        q=(w if s==1 else w.transpose(Image.FLIP_LEFT_RIGHT)); ox=X-int(S*.10) if s==1 else X-S+int(S*.10); c.paste(q,(ox,Y-int(S*.60)),q)
    a=np.asarray(c.convert('L'),float)/255; yy,xx=np.mgrid[0:H,0:W]
    r=np.hypot((xx-X)/1.0,(yy-(Y-R*.62))/.30); ring=np.exp(-((r-R*.26)/(R*.018))**2)
    b=np.asarray(Image.fromarray((a*255).astype('uint8')).filter(ImageFilter.GaussianBlur(R/70)),float)/255
    lit=np.clip(1.25-np.abs(xx-X)/(R*1.7),0,1)*np.clip(1.1-(yy-(Y-R*.5))/(R*1.1),.0,1.3)   # piu' luce verso la schiena, punte che si perdono
    n=noise(H,W,R*.5,5); a=curve(np.maximum(a*.55,b*1.25)*lit*(.55+.75*n),1.35,.10)
    for _ in range(26): # graffi e colature
        x=int(X+rng.normal(0,R*.8)); y=int(Y+rng.uniform(-.1,.35)*R); l=int(R*rng.uniform(.15,.8)); w1=int(rng.integers(1,6)); x=min(max(x,8),W-9); a[y:y+l,x:x+w1]=np.maximum(a[y:y+l,x:x+w1],rng.uniform(.12,.7)*np.linspace(1,0,len(a[y:y+l]))[:,None])
    a=np.maximum(a,ring*.98); a=1-(1-glow(a,((5,.45),(34,.6),(130,.55))))*(1-smoke(W,H,cy+.18,.5))
    return a
def wings_asset():
    """Le ali del dipinto, senza corpo e senza fondo: bianco con trasparenza."""
    p=load('pittura'); p=p.resize((1100,int(1100*p.height/p.width)),Image.LANCZOS).filter(ImageFilter.UnsharpMask(3,70,2)); a=curve(np.asarray(p.convert('L'),float)/255,1.25,.10)
    H,W=a.shape; yy,xx=np.mgrid[0:H,0:W]
    a*=smooth(.13*H,.20*H,yy)*(1-smooth(.56*H,.80*H,yy))*smooth(0,.03*W,xx)*(1-smooth(.97*W,W,xx))
    a*=1-smooth(.36*H,.47*H,yy)*np.exp(-((xx-.5*W)/(.15*W))**4)   # via il corpo
    y0,y1=int(.13*H),int(.80*H)
    for n,x0,x1 in (('sx',0,int(.52*W)),('dx',int(.48*W),W)):
        q=(np.clip(a[y0:y1,x0:x1],0,1)*255).astype('uint8'); w=np.full_like(q,255); Image.merge('RGBA',[Image.fromarray(w)]*3+[Image.fromarray(q)]).save(f'ala-{n}.png')
if __name__=='__main__':
    wings_asset()
    T,WD=(900,1950),(1600,1000)
    def out(n,a,k,**q): finish(a,**q).save(f'{n}-{k}.png')
    g=load('ginocchio'); a=curve(place(g,*T,1.12,.55,.20,(0,.40,1,1)),1.2); out('libreria',a,'tall')
    a=curve(place(g,*WD,.70,.73,.42,(0,.30,1,1)),1.2); out('libreria',a,'wide')
    p=load('pittura'); out('preferiti',curve(place(p,*T,1.42,.50,.235)),'tall'); out('preferiti',curve(place(p,*WD,.66,.68,.50)),'wide')
    f=load('profilo'); out('cerca',curve(place(f,*T,1.18,.46,.23,colour=True)),'tall'); out('cerca',curve(place(f,*WD,.62,.70,.52,colour=True)),'wide')
    q=load('disegno'); out('playlist',curve(place(q,*T,1.30,.50,.23,(.0,.04,1,.86),colour=True),1.1,.05),'tall'); out('playlist',curve(place(q,*WD,.62,.70,.48,(.0,.04,1,.86),colour=True),1.1,.05),'wide')
    yy=np.mgrid[0:T[1],0:T[0]][0]/T[1]
    out('coda',curve(melt(g,*T,2.0,.60,.16,(.0,.42,.75,.86),.30),1.25,.02),'tall',fringe=3); out('coda',curve(melt(g,*WD,.95,.74,.36,(.0,.42,.75,.86),.62),1.25,.02),'wide',fringe=3)
    out('personalizza',pixelate(halo(*T,.5,.235,345),22,20)*(1-smooth(.40,.60,yy)*.85),'tall'); out('personalizza',pixelate(halo(*WD,.68,.50,430),22,20),'wide')
