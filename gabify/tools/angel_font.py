# Tinos (Apache 2.0 / OFL) stretto fino a sembrare tirato in altezza: "Bibus Angel"
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.transformPen import TransformPen
def go(src, out, k, name):
    f=TTFont(src); gs=f.getGlyphSet(); g=f['glyf']; new={}
    from fontTools.pens.recordingPen import DecomposingRecordingPen
    for n in f.getGlyphOrder():
        r=DecomposingRecordingPen(gs); gs[n].draw(r); p=TTGlyphPen(None); r.replay(TransformPen(p,(k,0,0,1,0,0))); new[n]=p.glyph()
    for n,x in new.items(): g[n]=x
    for n,(w,l) in f['hmtx'].metrics.items(): f['hmtx'].metrics[n]=(round(w*k),round(l*k))
    for t in ('GPOS','GSUB','GDEF','kern','fpgm','prep','cvt ','gasp','hdmx','VDMX','LTSH'):
        if t in f: del f[t]
    for r in f['name'].names:
        if r.nameID in (1,3,4,6,16): r.string=name if r.nameID!=6 else name.replace(' ','')
    f.flavor='woff2'; f.save(out)
# python3 angel_font.py ORIGINE.woff2 USCITA.woff2 0.4   (Tinos Bold di @fontsource/tinos: latin, latin-ext, cyrillic, greek)
go(sys.argv[1],sys.argv[2],float(sys.argv[3]),'Bibus Angel')
