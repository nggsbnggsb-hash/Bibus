from lib3 import *
reset(samples=72,cam=(0,-9,.4),at=(0,0,-.05)); studio(1.1); bpy.context.scene.world.node_tree.nodes["Noise Texture"].inputs["Scale"].default_value=.8; bpy.context.scene.world.node_tree.nodes["Noise Texture"].inputs["Distortion"].default_value=.5
m=mat('cromo',Metallic=1.0,Roughness=.035,Base_Color=(.86,.88,.92,1))
def f(X,Y,Z):
    d=ell(X,Y,Z,(0,0,-.35),(1.28,1.1,1.22)); d=su(d,cap(X,Y,Z,(0,0,.5),(.10,0,1.72),.62,.03),.55)
    d=su(d,ell(X,Y,Z,(-1.25,-.3,-1.52),(.42,.40,.17)),.32); d=su(d,ell(X,Y,Z,(1.15,-.5,-1.55),(.60,.45,.15)),.34); d=su(d,ell(X,Y,Z,(0,-.2,-1.5),(1.2,1.0,.22)),.35)
    for s in(-1,1):
        d=su(d,ell(X,Y,Z,(s*.47,-.72,.02),(.44,.40,.40)),.14); d=su(d,cap(X,Y,Z,(s*.16,-1.06,.27),(s*.84,-.80,.42),.10,.06),.16)
        d=sub(d,ell(X,Y,Z,(s*.47,-1.06,-.0),(.30,.36,.185)),.05)
    d=sub(d,cap(X,Y,Z,(-.26,-1.12,-.62),(.26,-1.12,-.62),.03),.07)
    return d+.018*np.sin(3*X+2*Z)*np.sin(3*Y+1.5*Z)
g=sdf('g',f,(-2,-1.7,-2.1),(2,1.5,2),230,m)
light((-3.5,-3,4),2.2,420); light((4,-2,1.5),.5,260,(.75,.85,1),sy=5); light((-4.5,-1,-1),.4,150,(1,.8,.7),sy=4); light((0,3,4),3,260,(.8,.9,1)); light((0,-7,3.6),1.2,90,sy=.5).visible_glossy=False
light((2.5,-6,-3),2,50,(.5,.6,1)).visible_glossy=False
bpy.ops.mesh.primitive_uv_sphere_add(segments=64,ring_count=40,location=(0,-1,0)); d=bpy.context.object; d.scale=(.9,.9,.98); d.data.materials.append(m); smooth(d)
cam=bpy.context.scene.camera; was=cam.data.lens; cam.data.lens=150; shot('mercurio-goccia',[d],off=[g]); cam.data.lens=was; bpy.data.objects.remove(d)
b,c,l=eyes('mercurio',[((s*.47,-.76,0),.335) for s in(-1,1)],[g],m)
shot('mercurio-corpo',[g],hold=b,off=c+l)
w=headphones(1.34,1.36,-.45,-.22,cup=.42,cz=-.02,tilt=0); shot('mercurio-cuffie',w,hold=[g],off=c+l); save()
