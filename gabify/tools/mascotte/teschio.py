from lib3 import *
reset(samples=72,cam=(0,-9,.15)); studio(.75)
m=mat('osso',Metallic=1.0,Roughness=.16,Base_Color=(.62,.64,.68,1)); bump(m,5,.12,8,.03)
def teeth(d,A,Y,Z,z,h):
    for i in range(6):
        x=.075+i*.135; y=-1.10+.42*(x/.8)**2; w=.066-.003*i; d=su(d,ell(A,Y,Z,(x,y+.02*(z<-1),z),(w,.085,h)),.018)
    return d
def f(X,Y,Z):
    A=np.abs(X)
    d=ell(X,Y,Z,(0,.25,.55),(1.18,1.42,1.12)); d=su(d,ell(X,Y,Z,(0,-.55,.35),(.86,.62,.62)),.3)
    d=su(d,ell(A,Y,Z,(.72,-.62,-.28),(.34,.36,.20)),.16); d=su(d,cap(A,Y,Z,(.80,-.60,-.26),(1.05,.25,-.12),.13,.10),.12)
    d=su(d,ell(X,Y,Z,(0,-.62,-.62),(.50,.52,.42)),.18)
    d=su(d,cap(A,Y,Z,(.16,-1.06,.24),(.74,-.88,.40),.13,.09),.14)
    d=sub(d,ell(A,Y,Z,(.43,-1.08,.02),(.315,.62,.27)),.09)
    n=ell(A,Y,Z,(.10,-1.12,-.38),(.115,.34,.23)); d=sub(d,n,.05)
    d=sub(d,ell(A,Y,Z,(.62,-.72,-.72),(.20,.30,.20)),.12)
    return teeth(d,A,Y,Z,-.90,.135)
def g(X,Y,Z):
    A=np.abs(X)
    j=cap(A,Y,Z,(.92,.12,-.55),(.70,-.25,-1.22),.17,.17); j=su(j,cap(A,Y,Z,(.70,-.25,-1.22),(.18,-.92,-1.46),.17,.20),.14); j=su(j,ell(X,Y,Z,(0,-.95,-1.45),(.34,.22,.20)),.12); j=su(j,cap(A,Y,Z,(.46,-.62,-1.12),(.0,-.98,-1.12),.12,.12),.10)
    return teeth(j,A,Y,Z,-1.09,.115)
up=sdf('t',f,(-1.5,-1.6,-1.9),(1.5,1.9,1.9),270,m); jaw=sdf('j',g,(-1.3,-1.4,-1.9),(1.3,.5,-.2),230,m)
light((-3.5,-3.5,4),1.8,480); light((4,-1.5,1),.5,300,(.65,.8,1),sy=5); light((-4,1,0),.5,220,(1,.7,.55),sy=4); light((0,3,4),3,200); light((0,-6,-3),2,45,(.6,.7,1))
b,c,l=eyes('teschio',[((s*.42,-.50,0),.245) for s in(-1,1)],[up,jaw],m)
shot('teschio-corpo',[up],hold=b,off=c+l); shot('teschio-mandibola',[jaw],off=c+l+b)
w=headphones(1.27,1.66,-.10,.10,cup=.44,cz=-.14); shot('teschio-cuffie',w,hold=[up],off=c+l); save()
