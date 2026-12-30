# Modellazione e luci delle mascotte. Serve Blender come modulo Python (pip install bpy scikit-image scipy pillow).
import bpy, os, math, sys, numpy as np, random
from mathutils import Vector, Matrix
from skimage.measure import marching_cubes
random.seed(4)
OUT=os.environ.get('USCITA','/tmp/mascotte'); SAMPLES=int(os.environ.get('CAMPIONI','72'))
os.makedirs(OUT,exist_ok=True)
def reset(res=560, samples=SAMPLES, cam=(0,-9,0.2), at=(0,0,0), lens=70):
    _eyes.clear(); bpy.ops.wm.read_factory_settings(use_empty=True)
    s=bpy.context.scene; s.render.engine='CYCLES'; s.cycles.samples=samples; s.cycles.use_denoising=True
    s.render.resolution_x=s.render.resolution_y=res; s.render.film_transparent=True; s.view_settings.view_transform='AgX'
    try: s.view_settings.look='AgX - Medium High Contrast'
    except Exception: pass
    c=bpy.data.cameras.new('c'); c.lens=lens; o=bpy.data.objects.new('c',c); s.collection.objects.link(o); o.location=cam
    o.rotation_euler=(Vector(at)-Vector(cam)).to_track_quat('-Z','Y').to_euler(); s.camera=o
    w=bpy.data.worlds.new('w'); s.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(.02,.024,.035,1); w.node_tree.nodes['Background'].inputs[1].default_value=1
    return s
def light(loc,size,power,col=(1,1,1),at=(0,0,0),sy=None):
    l=bpy.data.lights.new('l','AREA'); l.energy=power; l.color=col; l.size=size
    if sy: l.shape='RECTANGLE'; l.size_y=sy
    o=bpy.data.objects.new('l',l); bpy.context.scene.collection.objects.link(o); o.location=loc; o.rotation_euler=(Vector(at)-Vector(loc)).to_track_quat('-Z','Y').to_euler(); return o
def studio(k=1.0):
    '''Ambiente da riflettere: fasce morbide chiare e scure, come in uno studio fotografico.'''
    w=bpy.context.scene.world.node_tree; N=w.nodes.new; L=w.links.new; co=N('ShaderNodeTexCoord'); nz=N('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=1.5; nz.inputs['Detail'].default_value=2.5; nz.inputs['Distortion'].default_value=1.4
    mp=N('ShaderNodeMapping'); mp.inputs['Scale'].default_value=(1,1,2.6); L(co.outputs['Generated'],mp.inputs[0]); L(mp.outputs[0],nz.inputs['Vector'])
    r=N('ShaderNodeValToRGB'); e=r.color_ramp.elements; e[0].position=.40; e[0].color=(.006,.008,.014,1); e[1].position=.70; e[1].color=(.95,.98,1.0,1); q=e.new(.50); q.color=(.05,.065,.10,1); q=e.new(.58); q.color=(.38,.44,.55,1)
    L(nz.outputs[0],r.inputs[0]); b=w.nodes['Background']; L(r.outputs[0],b.inputs[0]); b.inputs[1].default_value=k
def mat(name,**k):
    m=bpy.data.materials.new(name); m.use_nodes=True; b=next(n for n in m.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
    for a,v in k.items(): b.inputs[a.replace('_',' ')].default_value=v
    m['b']=b.name; return m
def bump(m,scale,strength,detail=6,dist=.05,voro=False):
    t=m.node_tree; n=t.nodes.new('ShaderNodeTexVoronoi' if voro else 'ShaderNodeTexNoise'); n.inputs['Scale'].default_value=scale
    if not voro: n.inputs['Detail'].default_value=detail
    co=t.nodes.new('ShaderNodeTexCoord'); t.links.new(co.outputs['Object'],n.inputs['Vector'])
    b=t.nodes.new('ShaderNodeBump'); b.inputs['Strength'].default_value=strength; b.inputs['Distance'].default_value=dist
    t.links.new(n.outputs[0],b.inputs['Height']); t.links.new(b.outputs[0],t.nodes[m['b']].inputs['Normal']); return n
def smooth(o):
    for p in o.data.polygons: p.use_smooth=True
    return o
def mesh(name,v,f,m):
    me=bpy.data.meshes.new(name); me.from_pydata([tuple(map(float,x)) for x in v],[],[tuple(map(int,x)) for x in f]); me.update(); o=bpy.data.objects.new(name,me); bpy.context.scene.collection.objects.link(o)
    if m: me.materials.append(m)
    return smooth(o)
def sdf(name,fn,lo,hi,n,m):
    ax=[np.linspace(lo[i],hi[i],int(n*(hi[i]-lo[i])/max(hi[j]-lo[j] for j in range(3)))) for i in range(3)]
    X,Y,Z=np.meshgrid(*ax,indexing='ij'); d=fn(X,Y,Z); v,f,_,_=marching_cubes(d,0,spacing=[a[1]-a[0] for a in ax]); return mesh(name,v+np.array(lo),f[:,::-1],m)
def ell(X,Y,Z,c,r):
    k=np.sqrt(((X-c[0])/r[0])**2+((Y-c[1])/r[1])**2+((Z-c[2])/r[2])**2); return (k-1)*min(r)
def su(a,b,k): h=np.clip(.5+.5*(b-a)/k,0,1); return b*(1-h)+a*h-k*h*(1-h)
def sub(a,b,k): return -su(-a,b,k)
def cap(X,Y,Z,a,b,r0,r1=None):
    a=np.array(a,float); b=np.array(b,float); r1=r0 if r1 is None else r1; ab=b-a; t=np.clip(((X-a[0])*ab[0]+(Y-a[1])*ab[1]+(Z-a[2])*ab[2])/ab.dot(ab),0,1)
    return np.sqrt((X-a[0]-t*ab[0])**2+(Y-a[1]-t*ab[1])**2+(Z-a[2]-t*ab[2])**2)-(r0+(r1-r0)*t)
_eyes={}
def eye(loc,r,look=(0,-1,0),iris=((.02,.09,.16),(.16,.45,.62)),slit=False,size=.50,white=(.80,.76,.72),glow=0,blank=False,bake=False):
    """Occhio vero: sclera con venature, iride a fibre, cornea lucida."""
    key=(iris,slit,size,white,glow,blank,bake)
    if key not in _eyes:
        m=mat('occhio',Roughness=.35,Subsurface_Weight=.12); t=m.node_tree; N=t.nodes.new; L=t.links.new; b=t.nodes[m['b']]
        co=N('ShaderNodeTexCoord'); sp=N('ShaderNodeSeparateXYZ'); L(co.outputs['Object'],sp.inputs[0])
        def math_(op,a,c=None,cl=False):
            n=N('ShaderNodeMath'); n.operation=op; n.use_clamp=cl
            for i,x in enumerate((a,c)):
                if x is None: continue
                if isinstance(x,(int,float)): n.inputs[i].default_value=x
                else: L(x,n.inputs[i])
            return n.outputs[0]
        x,z,y=sp.outputs[0],sp.outputs[2],sp.outputs[1]
        rad=math_('SQRT',math_('ADD',math_('MULTIPLY',x,x),math_('MULTIPLY',z,z))); ang=math_('ARCTAN2',z,x)
        cb=N('ShaderNodeCombineXYZ'); L(math_('MULTIPLY',math_('COSINE',ang),9),cb.inputs[0]); L(math_('MULTIPLY',math_('SINE',ang),9),cb.inputs[1]); L(math_('MULTIPLY',rad,1.6),cb.inputs[2])
        nz=N('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=1.7; nz.inputs['Detail'].default_value=9; nz.inputs['Roughness'].default_value=.7; L(cb.outputs[0],nz.inputs['Vector'])
        rp=N('ShaderNodeValToRGB'); e=rp.color_ramp.elements; e[0].position=.36; e[0].color=(*iris[0],1); e[1].position=.66; e[1].color=(*iris[1],1); L(nz.outputs[0],rp.inputs[0])
        # anello chiaro attorno alla pupilla, scuro al bordo
        ring=N('ShaderNodeValToRGB'); q=ring.color_ramp.elements; q[0].position=0; q[0].color=(1.5,1.3,1.0,1); q[1].position=1; q[1].color=(.06,.06,.08,1); k=ring.color_ramp.elements.new(.45); k.color=(1.15,1.1,1.05,1); k=ring.color_ramp.elements.new(.80); k.color=(.8,.8,.85,1); L(math_('DIVIDE',rad,size),ring.inputs[0])
        def mix(f,a,c,bl='MIX'):
            n=N('ShaderNodeMix'); n.data_type='RGBA'; n.blend_type=bl; 
            if isinstance(f,(int,float)): n.inputs[0].default_value=f
            else: L(f,n.inputs[0])
            for i,v in ((6,a),(7,c)):
                if isinstance(v,tuple): n.inputs[i].default_value=v
                else: L(v,n.inputs[i])
            return n.outputs[2]
        ir=mix(1.0,rp.outputs[0],ring.outputs[0],'MULTIPLY')
        ve=N('ShaderNodeTexNoise'); ve.inputs['Scale'].default_value=3.2; ve.inputs['Detail'].default_value=8; ve.inputs['Distortion'].default_value=1.6; L(co.outputs['Object'],ve.inputs['Vector'])
        vein=math_('MULTIPLY',math_('POWER',math_('SUBTRACT',1,math_('MULTIPLY',math_('ABSOLUTE',math_('SUBTRACT',ve.outputs[0],.5)),26),True),2),math_('MULTIPLY',math_('SUBTRACT',rad,.42,True),1.1))
        sc=mix(vein,(*white,1),(.42,.05,.04,1))
        def step(v,a,w): return math_('DIVIDE',math_('SUBTRACT',v,a),w,True)
        col=sc if blank else mix(step(rad,size-.02,.05),ir,sc)
        pr=math_('SQRT',math_('ADD',math_('MULTIPLY',math_('MULTIPLY',x,x),16 if slit else 1),math_('MULTIPLY',math_('MULTIPLY',z,z),1.3 if slit else 1)))
        if not (blank or bake): col=mix(step(pr,(.36 if slit else .19),.025),(.001,.001,.002,1),col)
        if bake: em=N('ShaderNodeEmission'); L(ir,em.inputs[0]); L(em.outputs[0],next(n for n in t.nodes if n.type=='OUTPUT_MATERIAL').inputs[0])
        L(col,b.inputs['Base Color'])
        if glow and not blank: L(ir,b.inputs['Emission Color']); L(math_('MULTIPLY',math_('MULTIPLY',math_('SUBTRACT',1,step(rad,size-.02,.05)),step(pr,(.36 if slit else .19),.025)),glow),b.inputs['Emission Strength'])
        g=mat('cornea',Roughness=.0,Transmission_Weight=1.0,IOR=1.08,Coat_Weight=1.0,Coat_Roughness=.0,Specular_IOR_Level=.5)
        _eyes[key]=(m,g)
    m,g=_eyes[key]; rot=Vector(look).to_track_quat('-Y','Z').to_matrix().to_4x4()
    out=[]
    for mm,rr,b in ((m,1,0),(g,1.02,1)):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=64 if r>.2 else 32,ring_count=40 if r>.2 else 20); o=bpy.context.object
        if b: 
            for v in o.data.vertices:
                h=math.hypot(v.co.x,v.co.z)
                if v.co.y<0 and h<.62: v.co.y-=.16*(1-(h/.62)**2)
        o.data.materials.append(mm); smooth(o); o.matrix_world=Matrix.Translation(loc)@rot@Matrix.Scale(r*rr,4); o.visible_shadow=not b; out.append(o)
    return out
def go(name):
    bpy.context.scene.render.filepath=f'{OUT}/{name}.png'; bpy.ops.render.render(write_still=True); print('fatto',name,flush=True)
def things(): return [o for o in bpy.context.scene.objects if o.type in('MESH','CURVES')]
def shot(name,show,hold=(),off=()):
    """Uno strato: si vede solo `show`; `hold` buca l'immagine; `off` non esiste; il resto fa ancora ombra e riflesso."""
    for o in things(): o.visible_camera=o in show or o in hold; o.is_holdout=o in hold; o.hide_render=o in off
    go(name)
from bpy_extras.object_utils import world_to_camera_view as _w
import json
INFO={}
def spot(p,r):
    """Centro e raggio di una sfera sullo schermo, in frazioni del quadro."""
    s=bpy.context.scene; bpy.context.view_layer.update(); c=_w(s,s.camera,Vector(p)); d=s.camera.matrix_world.to_quaternion()@Vector((1,0,0)); e=_w(s,s.camera,Vector(p)+d*r); return [c.x,1-c.y,e.x-c.x]
def eyes(name,spec,body,lidmat,lid=1.07,grow=None,**k):
    """Gli strati di un occhio: globo senza iride, riflessi, ombra e palpebra. L'iride si muove nell'app."""
    balls=[];cor=[];lids=[]; INFO[name]={'eyes':[spot(p,r*lid) for p,r in spec],'lid':lid,'iris':k.get('size',.5)/lid}
    for p,r in spec: a,b=eye(p,r,(0,-1,0),blank=True,**k); balls.append(a); cor.append(b)
    for p,r in spec:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=96,ring_count=64,radius=r*lid,location=p); o=bpy.context.object; o.data.materials.append(lidmat); smooth(o); lids.append(o)
        if grow: lids.append(grow(p,r*lid))
    shot(name+'-globo',balls,off=cor+lids)
    dark=mat('nero',Base_Color=(0,0,0,1),Roughness=1,Specular_IOR_Level=0); white=mat('bianco',Base_Color=(.8,.8,.8,1),Roughness=1,Specular_IOR_Level=0)
    was=[b.data.materials[0] for b in balls]
    for b in balls: b.data.materials[0]=dark
    shot(name+'-luce',balls+cor,off=lids)
    for b in balls: b.data.materials[0]=white
    shot(name+'-ombra',balls,off=cor+lids)
    for b,m in zip(balls,was): b.data.materials[0]=m
    shot(name+'-palpebra',lids,off=cor)
    return balls,cor,lids
def headphones(rx,rz,y,z0,cup=.30,cz=-.05,tilt=0,sq=1.0):
    """Cuffie vere: archetto nero opaco, padiglioni con anello lucido."""
    PH=math.radians(34); k=mat('plastica',Base_Color=(.012,.012,.015,1),Roughness=.55,Specular_IOR_Level=.3); c=mat('anello',Metallic=1.0,Roughness=.18,Base_Color=(.75,.76,.80,1)); l=mat('pelle',Base_Color=(.02,.02,.022,1),Roughness=.6); bump(l,30,.3); out=[]
    V=[];F=[];n,q=80,20
    for i in range(n+1):
        a=math.pi*i/n; ca,sa=math.cos(a),math.sin(a); u=Vector((ca*rz,0,sa*rx)).normalized()
        for j in range(q):
            t=2*math.pi*j/q; w=.17*(.55+.45*sa); e=.055; ct,st=math.cos(t),math.sin(t); s1=math.copysign(abs(ct)**.5,ct)*w; s2=math.copysign(abs(st)**.5,st)*e
            V.append((ca*rx+u.x*s2,y+s1+tilt*sa,z0+sa*rz+u.z*s2))
    for i in range(n):
        for j in range(q): F.append((i*q+j,i*q+(j+1)%q,(i+1)*q+(j+1)%q,(i+1)*q+j))
    out.append(mesh('arco',V,F,k))
    for s in(-1,1):
        for dx,w,r,m in((.0,.17,1.0,k),(-.13,.13,.95,l),(.095,.03,.72,c),(.115,.03,.60,k)):
            bpy.ops.mesh.primitive_cylinder_add(vertices=96,radius=cup*r,depth=w*2*.8,location=(s*(rx+.02+dx*math.cos(PH)),y-dx*math.sin(PH),z0+cz),rotation=(0,math.pi/2,-s*PH)); o=bpy.context.object; o.scale=(1.18,sq,1); o.data.materials.append(m)
            b=o.modifiers.new('b','BEVEL'); b.width=.045 if w>.05 else .012; b.segments=5; b.limit_method='ANGLE'; smooth(o); out.append(o)
    return out
def iris(name,cols):
    """L'iride da sola, senza pupilla, vista di fronte."""
    reset(res=220,samples=24,cam=(0,-6,0)); bpy.context.scene.view_settings.view_transform='Standard'; bpy.context.scene.view_settings.look='None'
    c=bpy.context.scene.camera.data; c.type='ORTHO'; c.ortho_scale=1.0; a,b=eye((0,0,0),1.0,(0,-1,0),iris=cols,size=.5,bake=True); b.hide_render=True; go(name)
def save():
    p=OUT+'/info.json'; d=json.load(open(p)) if os.path.exists(p) else {}; d.update(INFO); json.dump(d,open(p,'w'),indent=1)
