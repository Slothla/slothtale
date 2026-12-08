import io

from PIL import Image

def image_bytes(kind):
    out = io.BytesIO()
    Image.new('RGB', (32, 24), '#507d96').save(out, format=kind)
    return out.getvalue()
