from lib3 import *
s=reset(samples=72,cam=(0,-9,.3))
m=mat('pelo',Roughness=.5,Base_Color=(.012,.012,.015,1))
h=bpy.data.materials.new('h'); h.use_nodes=True; t=h.node_tree; t.nodes.clear(); a=t.nodes.new('ShaderNodeBsdfHairPrincipled'); a.parametrization='COLOR'; a.inputs['Color'].default_value=(.016,.015,.018,1); a.inputs['Roughness'].default_value=.28; a.inputs['Radial Roughness'].default_value=.4; u=t.nodes.new('ShaderNodeOutputMaterial'); t.links.new(a.outputs[0],u.inputs[0])
def f(X,Y,Z):
    A=np.abs(X)
    d=ell(X,Y,Z,(0,.1,.05),(1.18,1.0,1.02)); d=su(d,ell(A,Y,Z,(.55,-.45,-.35),(.52,.45,.42)),.25)
    d=su(d,ell(A,Y,Z,(.20,-1.04,-.42),(.29,.30,.23)),.12); d=su(d,ell(X,Y,Z,(0,-.98,-.70),(.25,.26,.17)),.12); d=su(d,cap(X,Y,Z,(0,-1.08,-.22),(0,-.72,.45),.13,.20),.2)
    e=cap(A,Y,Z,(.68,.05,.62),(.98,.05,1.62),.46,.05); e=np.maximum(e,(np.abs(Y-.05)-.16)); d=su(d,e,.16)
    d=sub(d,cap(A,Y,Z,(.72,-.22,.80),(.95,-.16,1.40),.25,.05),.08)
    d=su(d,cap(X,Y,Z,(0,.6,-.9),(0,.8,-2.6),.80,1.35),.5)
    d=sub(d,ell(A,Y,Z,(.44+.25*(Z-.08),-.98,.08+.0*A),(.25,.42,.17)),.05)
    # palpebra appena spiovente
    d=su(d,cap(A,Y,Z,(.20,-1.00,.20),(.74,-.72,.34),.06,.06),.10)
    return d
o=sdf('g',f,(-1.9,-1.5,-2.3),(1.9,2.0,1.9),170,m); o.data.materials.append(h)
# pelo: ciocche orientate dal muso verso fuori
v=np.array([p.co[:] for p in o.data.vertices]); n=np.array([p.normal[:] for p in o.data.vertices]); rng=np.random.default_rng(2)
ok=np.ones(len(v),bool)
for sx in(-1,1): ok&=(np.sqrt(((v[:,0]-sx*(.44+.25*(v[:,2]-.08)))/.245)**2+((v[:,2]-.08)/.17)**2)>1)|(v[:,1]>-.3)
ok&=~((np.abs(v[:,0])<.12)&(v[:,2]>-.36)&(v[:,2]<-.20)&(v[:,1]<-1.0))
ok&=(v[:,1]<1.2); ix=np.where(ok)[0]; K=150000; ix=rng.choice(ix,K); base=v[ix]+rng.normal(0,.009,(K,3)); no=n[ix]
c=np.array([0,-1.3,-.15]); flow=base-c; flow-=no*(flow*no).sum(1,keepdims=True); flow/=np.linalg.norm(flow,axis=1,keepdims=True)+1e-6
far=np.linalg.norm(base-c,axis=1); L=np.clip(.05+.12*(far-.45),.045,.30)*(.7+.6*rng.random(K)); L=np.where(base[:,2]<-.9,L*1.6,L); L=np.where(base[:,2]>.95,L*.45,L)
d1=no*.42+flow*.95+rng.normal(0,.12,(K,3)); d1/=np.linalg.norm(d1,axis=1,keepdims=True); d2=no*.12+flow*1.0+rng.normal(0,.12,(K,3))+np.array([0,0,-.18]); d2/=np.linalg.norm(d2,axis=1,keepdims=True)
P=np.stack([base-no*.01,base+d1*L[:,None]*.33,base+(d1*.5+d2*.5)*L[:,None]*.68,base+(d1*.35+d2*.65)*L[:,None]],1)
cu=bpy.data.hair_curves.new('pelo'); cu.add_curves([4]*K); cu.position_data.foreach_set('vector',P.reshape(-1).astype('f')); r=np.tile([.0042,.0036,.0026,.0006],K).astype('f')
cu.attributes.new('radius','FLOAT','POINT').data.foreach_set('value',r); cu.materials.append(h); H=bpy.data.objects.new('pelo',cu); bpy.context.scene.collection.objects.link(H)
# baffi
W=[];
for sx in(-1,1):
    for i in range(11):
        a=rng.uniform(-.35,.45); p=np.array([sx*rng.uniform(.20,.38),-1.25,rng.uniform(-.50,-.36)]); q=np.array([sx,-.25,a*.9]); L_=rng.uniform(.7,1.25); W.append([p,p+q*L_*.35,p+q*L_*.7+[0,.05,-.02],p+q*L_+[0,.15,-.14]])
wm=mat('baffi',Base_Color=(.8,.8,.8,1),Roughness=.3); W=np.array(W); cw=bpy.data.hair_curves.new('b'); cw.add_curves([4]*len(W)); cw.position_data.foreach_set('vector',W.reshape(-1).astype('f')); cw.attributes.new('radius','FLOAT','POINT').data.foreach_set('value',np.tile([.0035,.005,.0035,.0008],len(W)).astype('f')); cw.materials.append(wm); Wh=bpy.data.objects.new('b',cw); bpy.context.scene.collection.objects.link(Wh)
# naso
nm=mat('naso',Base_Color=(.035,.025,.03,1),Roughness=.32,Coat_Weight=.6); bump(nm,40,.3)
def g(X,Y,Z):
    A=np.abs(X); d=ell(X,Y,Z,(0,-1.30,-.27),(.125,.085,.075)); d=su(d,ell(X,Y,Z,(0,-1.30,-.34),(.045,.07,.07)),.05); return sub(d,ell(A,Y,Z,(.065,-1.39,-.29),(.03,.05,.018)),.015)
nose=sdf('n',g,(-.25,-1.5,-.5),(.25,-1.05,-.1),70,nm)
light((-3.5,1.5,3.5),1.6,520,(.75,.85,1)); light((4,1,2),1.2,480,(1,.82,.65)); light((0,-5.5,3.5),2.6,420); light((-3,-5,-.5),1.8,220,(.7,.8,1))
def grow(p,r):
    K=9000; q=rng.normal(size=(K,3)); q[:,1]=-abs(q[:,1]); q/=np.linalg.norm(q,axis=1,keepdims=True); base=np.array(p)+q*r; s=np.sign(p[0]); fl=np.array([s*.8,0,.45])+rng.normal(0,.2,(K,3)); fl-=q*(fl*q).sum(1,keepdims=True); fl/=np.linalg.norm(fl,axis=1,keepdims=True); L=(.045*(.7+.6*rng.random(K)))[:,None]
    P=np.stack([base,base+(q*.35+fl)*L*.33,base+(q*.25+fl)*L*.68,base+(q*.1+fl)*L],1); cu=bpy.data.hair_curves.new('l'); cu.add_curves([4]*K); cu.position_data.foreach_set('vector',P.reshape(-1).astype('f')); cu.attributes.new('radius','FLOAT','POINT').data.foreach_set('value',np.tile([.0042,.0036,.0026,.0006],K).astype('f')); cu.materials.append(h); o=bpy.data.objects.new('l',cu); bpy.context.scene.collection.objects.link(o); return o
all_=[o,H,Wh,nose]
b,c_,l=eyes('gatto',[((s*.44,-.66,.08),.275) for s in(-1,1)],all_,m,grow=grow,size=.80,white=(.05,.05,.05))
shot('gatto-corpo',all_,hold=b,off=c_+l)
w=headphones(1.24,1.04,-.36,.05,cup=.40,cz=-.08); shot('gatto-cuffie',w,hold=[o,H,nose],off=c_+l+[Wh]); save()
