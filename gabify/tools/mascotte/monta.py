# Dai render agli strati leggeri per l'app: python monta.py CARTELLA_RENDER ../../ui/pets
import sys, json, os, numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
src,out=sys.argv[1:3]; os.makedirs(out,exist_ok=True); info=json.load(open(src+'/info.json')); N=560
def rd(n): return np.asarray(Image.open(f'{src}/{n}.png').convert('RGBA')).astype(float)/255
def wr(n,a,size=None,q=84):
    im=Image.fromarray((np.clip(a,0,1)*255+.5).astype('uint8'),'RGBA')
    if size: im=im.resize((size,size),Image.LANCZOS)
    im.save(f'{out}/{n}.webp',quality=q,alpha_quality=88,method=6)
def crop(a,e):
    im=Image.fromarray((np.clip(a,0,1)*255+.5).astype('uint8'),'RGBA'); x,y,r=[v*N for v in e]; s=max(72,round(r*2*1.05)); return np.asarray(im.resize((s,s),Image.BICUBIC,box=(x-r,y-r,x+r,y+r))).astype(float)/255
def cover(a,e,g):
    """Riflessi e ombre in un solo velo: nero dove l'occhio e' in ombra, bianco dove brilla."""
    sh=crop(rd(a+'-ombra'),e); li=crop(rd(a+'-luce'),e); L=sh[...,:3].mean(-1); top=np.percentile(L[sh[...,3]>.9],96); dark=np.clip(1-L/top,0,1)*sh[...,3]*g
    hi=li[...,:3]*li[...,3:]; hi=np.clip((hi-.05)*1.1,0,1); al=np.maximum(dark,hi.max(-1)); return np.dstack([hi/np.maximum(al,1e-3)[...,None],al])
LOOK={'cherubino':.35,'mercurio':.75,'teschio':.6,'gatto':.6}
for k,g in LOOK.items():
    for i,e in enumerate(info[k]['eyes']):
        n=k+('' if len(info[k]['eyes'])==1 else 'sd'[i]); wr(n+'-globo',crop(rd(k+'-globo'),e)); wr(n+'-velo',cover(k,e,g)); wr(n+'-palpebra',crop(rd(k+'-palpebra'),e))
for k in('azzurra','arancio','gialla'):
    a=rd('iride-'+k); m=a.shape[0]; y,x=np.mgrid[0:m,0:m]; r=np.hypot(x-m/2+.5,y-m/2+.5)/(m/2); a[...,3]=np.clip((1-r)/.05,0,1); wr('iride-'+k,a,176)
for n in('cherubino-ala-su','cherubino-ala-giu','cherubino-anello1','cherubino-anello2','mercurio-corpo','mercurio-cuffie','teschio-corpo','teschio-mandibola','teschio-cuffie','gatto-cuffie'):
    a=rd(n); a[...,:3]=np.clip(a[...,:3]*(1.1 if '-ala-' in n else 1),0,1); wr(n,a)
wr('mercurio-goccia',rd('mercurio-goccia'),72)
# miniature per Personalizza
def mini(name,key,iris,under,over,run=0,slit=False):
    S=Image.new('RGBA',(N,N)); op=lambda n: Image.open(f'{out}/{n}.webp').convert('RGBA')
    def layer(n):
        im=op(n.lstrip('-')); im=im.transpose(Image.FLIP_LEFT_RIGHT) if n[0]=='-' else im; S.alpha_composite(im)
    for n in under: layer(n)
    for i,(x,y,r) in enumerate(info[key]['eyes']):
        n=key+('' if len(info[key]['eyes'])==1 else 'sd'[i]); w=round(2*r*N); at=(round((x-r)*N),round((y-r)*N)); S.alpha_composite(op(n+'-globo').resize((w,w)),at); k=round(w*info[key]['iris'])
        ir=np.asarray(op('iride-'+iris).resize((k,k))).astype(float)/255; yy,xx=(np.mgrid[0:k,0:k]+.5)/k-.5; d=np.hypot(xx/(.07 if slit else .2),yy/(.42 if slit else .2)); ir=ir.copy(); ir[...,:3]*=np.clip((d-1)*8,0,1)[...,None]
        S.alpha_composite(Image.fromarray((ir*255).astype('uint8'),'RGBA'),(round(x*N-k/2),round(y*N-k/2))); S.alpha_composite(op(n+'-velo').resize((w,w)),at)
    for n in over: layer(n)
    b=S.getbbox(); c=((b[0]+b[2])/2,(b[1]+b[3])/2); h=max(b[2]-b[0],b[3]-b[1])/2+6; S.crop([round(v) for v in(c[0]-h,c[1]-h,c[0]+h,c[1]+h)]).resize((208,208),Image.LANCZOS).save(f'{out}/mini-{name}.webp',quality=86,alpha_quality=90,method=6)
mini('cherub','cherubino','azzurra',['cherubino-ala-su','-cherubino-ala-su','cherubino-ala-giu','-cherubino-ala-giu','cherubino-anello2','cherubino-anello1'],[])
mini('mercury','mercurio','azzurra',[],['mercurio-corpo']); mini('skull','teschio','arancio',['teschio-mandibola'],['teschio-corpo'])
# gatto: orecchie, testa e corpo si staccano con sfumature nascoste sotto il pezzo davanti
c=rd('gatto-corpo'); y,x=np.mgrid[0:N,0:N]/N; st=lambda v,a,b: np.clip((v-a)/(b-a),0,1)**2*(3-2*np.clip((v-a)/(b-a),0,1))
def part(m): a=c.copy(); a[...,3]*=m; return a
side=np.abs(x-.5); base=.245+(.33-.245)*st(side,.10,.25)      # linea dove l'orecchio entra nella testa
wr('gatto-orecchio',part((1-st(y,base+.05,base+.075))*st(x,.56,.585)))
wr('gatto-orecchios',part((1-st(y,base+.05,base+.075))*(1-st(x,.415,.44))))
neck=.695-.05*st(side,.08,.24)
wr('gatto-testa',part(st(y,base-.012,base+.02)*(1-st(y,neck-.02,neck+.035)*(side<.215))*(1-st(y,.755,.775))))
wr('gatto-busto',part(st(y,neck-.075,neck-.05)*(1-st(side,.27,.285)*(y<.75))*(1-st(side,.10,.14)*(1-st(y,.655,.69)))*(1-np.clip((np.hypot((x-.5)/.72,(y-.14)/.84)-.76)/.24,0,1))))
mini('cat','gatto','gialla',['gatto-busto'],['gatto-orecchio','gatto-orecchios','gatto-testa'],slit=True)
json.dump(info,open(out+'/../../tools/mascotte/info.json','w'),indent=1)
t=sum(os.path.getsize(out+'/'+f) for f in os.listdir(out)); print(len(os.listdir(out)),'file',t//1024,'KB')
