"""python3 unisci.py CARTELLA DESTINAZIONE: rimpicciolisce e salva in webp."""
import sys, glob, os
from PIL import Image
src, dst = sys.argv[1:3]; os.makedirs(dst, exist_ok=True)
for f in glob.glob(src + "/*.png"):
    n = os.path.basename(f)[:-4]
    if n not in ("olo", "angelo", "ali", "sagoma", "cromo", "eclissi", "farfalla", "tribale", "rosa", "onde", "classico", "vinile", "custodia"): continue
    im = Image.open(f).convert("RGBA").resize((512, 512), Image.LANCZOS)
    im.save(f"{dst}/{n}.webp", quality=86 if n != "custodia" else 90, alpha_quality=92, method=6)
