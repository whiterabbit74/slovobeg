"""Adds a 'Blink' shape key to the boy: the eye opening collapses onto a line a little
below its centre and the upper-lid skin follows with a soft falloff.
The eye region is found from the existing Eye_Look_L shape key (it moves only the eyes)."""
import bpy
from mathutils import Vector


def add_blink(obj, close=1.0):
    kb = obj.data.shape_keys.key_blocks
    if "Blink" in kb:
        obj.shape_key_remove(kb["Blink"])
    basis, look = kb[0], kb["Eye_Look_L"]
    eye = [i for i, (a, b) in enumerate(zip(basis.data, look.data)) if (a.co - b.co).length > 1e-5]
    key = obj.shape_key_add(name="Blink", from_mix=False)
    for side in (1, -1):
        idx = [i for i in eye if basis.data[i].co.x * side > 0]
        cs = [basis.data[i].co for i in idx]
        # the painted eye (whites and lashes) is wider than the iris vertices that Eye_Look moves
        x0, x1 = min(c.x for c in cs) - 0.012, max(c.x for c in cs) + 0.012
        z0, z1 = min(c.z for c in cs) - 0.008, max(c.z for c in cs) + 0.007
        y_front = min(c.y for c in cs)
        zc = z0 + (z1 - z0) * 0.34  # lids meet in the lower third, like a real blink
        pad_x, lid, below = 0.012, 0.011, 0.007
        for i, v in enumerate(basis.data):
            c = v.co
            if c.x * side <= 0 or c.y > y_front + 0.035:
                continue
            dx = max(x0 - c.x, c.x - x1, 0.0)
            if dx > pad_x or c.z < z0 - below or c.z > z1 + lid:
                continue
            wx = 1.0 - dx / pad_x
            wx = wx * wx * (3 - 2 * wx)
            if z0 <= c.z <= z1:
                # inside the opening: squeeze onto the closing line
                nz = zc + (c.z - zc) * (1 - close * wx)
            elif c.z > z1:
                # upper lid skin slides down, fading out towards the brow
                wz = 1.0 - (c.z - z1) / lid
                nz = c.z - (z1 - zc) * close * wx * wz * wz
            else:
                # lower lid rises a little
                wz = 1.0 - (z0 - c.z) / below
                nz = c.z + (zc - z0) * close * wx * wz * wz
            key.data[i].co = Vector((c.x, c.y, nz))
    return key
