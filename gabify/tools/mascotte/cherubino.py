from lib3 import *
reset(samples=72,cam=(0,-11.9,.25),at=(0,0,.28),lens=64)
gold=mat('oro',Metallic=1.0,Roughness=.22,Base_Color=(.83,.55,.20,1)); bump(gold,14,.35,8,.02)
rings=[];wings=[]
for R,rx,rz,n in((1.28,72,18,16),(1.66,101,-24,20)):
    before=set(things()); rot=(Matrix.Rotation(math.radians(rz),4,'Y')@Matrix.Rotation(math.radians(rx),4,'X'))
    bpy.ops.mesh.primitive_torus_add(major_radius=R,minor_radius=.10,major_segments=160,minor_segments=24); o=bpy.context.object; o.data.materials.append(gold); smooth(o); o.matrix_world=rot@Matrix.Diagonal((1,1,1.35,1))
    for k in(-1,1):
        bpy.ops.mesh.primitive_torus_add(major_radius=R,minor_radius=.028,major_segments=160,minor_segments=12); o=bpy.context.object; o.data.materials.append(gold); smooth(o); o.matrix_world=rot@Matrix.Translation((0,0,k*.125))
    for i in range(n):
        a=2*math.pi*i/n; p=rot@Vector((math.cos(a)*(R+.07),math.sin(a)*(R+.07),0)); d=(p.normalized()*.55+Vector((0,-1,.0))*.75).normalized()
        eye(p,.105,d+Vector((random.uniform(-.2,.2),0,random.uniform(-.2,.2))),iris=((.02,.07,.13),(.20,.52,.70)),size=.55)
    rings.append([o for o in things() if o not in before])
# penne: rachide e barbe appena curve
fm=mat('penna',Base_Color=(.62,.61,.59,1),Roughness=.65,Subsurface_Weight=.15,Sheen_Weight=.4)
def feather(L,W):
    V=[];F=[];nu,nv=26,8
    for i in range(nu+1):
        u=i/nu; w=W*(math.sin(math.pi*min(1,u*.86+.10))**.55)*(1-.25*u); w*=1 if u<.97 else .4
        for j in range(-nv,nv+1):
            t=j/nv; notch=.05*max(0,math.sin(u*37+3*(t>0)))**12*abs(t); V.append((L*(u+.10*abs(t)*(.3+u)-notch),w*t*(1.15 if t>0 else .75),.10*W*(1-t*t)*2-.10*L*u*u+.015*math.sin(j*2.2+u*90*(.2))*W))
    q=2*nv+1
    for i in range(nu):
        for j in range(2*nv): a=i*q+j; F.append((a,a+1,a+q+1,a+q))
    b=len(V)
    for i in range(13):
        u=i/12
        for k in range(6): c=k*math.pi/3; r=.035*W*(1.6-1.2*u)*2; V.append((L*(u*.97-.06),r*math.cos(c),.10*W*2-.10*L*u*u+r*math.sin(c)+.01))
    for i in range(12):
        for k in range(6): F.append((b+i*6+k,b+i*6+(k+1)%6,b+i*6+6+(k+1)%6,b+i*6+6+k))
    return V,F
def wing(base,a0,a1,L0,L1,side,y):
    out=[]; wings.append(out)
    rows=((13,1.0,.21,0),(12,.62,.19,-.06),(11,.36,.15,-.11),(9,.2,.11,-.15))
    for n,k,W,dy in rows:
        for i in range(n):
            t=i/(n-1); ang=math.radians(a0+(a1-a0)*t+random.uniform(-2,2)); L=(L0+(L1-L0)*math.sin(t*math.pi*.62))*k*random.uniform(.94,1.05)
            V,F=feather(L,W*random.uniform(.92,1.08)); o=mesh('p',V,F,fm); out.append(o)
            arm=.75*t; p=Vector((side*(base[0]+arm*math.cos(math.radians(a1*.8))),y+dy+.012*i,base[1]+arm*math.sin(math.radians(a1*.8))))
            M=Matrix.Rotation(-ang,4,'Y')@Matrix.Rotation(math.radians(90+random.uniform(-7,7)),4,'X')
            if side<0: M=Matrix.Diagonal((-1,1,1,1))@M
            o.matrix_world=Matrix.Translation(p)@M
for s in(1,): wing((.55,.45),6,74,1.75,2.55,s,.75); wing((.55,-.35),-74,-8,1.35,1.9,s,1.0)
light((-3.5,-4.5,5),2.0,520,(1,.95,.88)); light((4,-2,2),1,260,(.75,.85,1),sy=4); light((0,3.5,4.5),3,480,(1,.9,.75)); light((0,-6,-3),2.5,70,(.6,.7,1)); light((-4,-1,-1),.6,140,(1,.75,.5),sy=3)
INFO['cherubino-centro']=spot((0,0,0),1); INFO['cherubino-ali']=[spot((.55,0.75,.45),.1),spot((.55,1,-.35),.1)]
R=rings[0]+rings[1]; W=wings[0]+wings[1]
shot('cherubino-ala-su',wings[0],off=R+wings[1]); shot('cherubino-ala-giu',wings[1],off=R+wings[0])
shot('cherubino-anello1',rings[0],off=W+rings[1]); shot('cherubino-anello2',rings[1],off=W+rings[0])
for o in R+W: o.hide_render=True
b,c,l=eyes('cherubino',[((0,-.05,0),.80)],[],gold,lid=1.05,size=.52); save()
