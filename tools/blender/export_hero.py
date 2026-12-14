"""Build web-ready hero from boy_master.blend.
- smooths hand weights so fists deform cleanly WITHOUT CorrectiveSmooth (not exported to glTF)
- adds Backpack bone (child of Chest) and rebinds the backpack to it for spring motion in JS
- adds a keychain charm on a Charm bone (child of Backpack)
- exports GLB (no animations; animation is procedural in the game)
Usage: Blender -b -P export_hero.py -- <out.glb>
"""
import bpy, bmesh, math, sys
from mathutils import Vector
OUT = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.open_mainfile(filepath="/Users/mymac/Work/videos/boy-character/boy_master.blend")
ch = bpy.data.objects["Boy_Character"]; arm = bpy.data.objects["BoyRig"]; bp = bpy.data.objects["Boy_Backpack"]
for o in list(bpy.data.objects):
    if o.type in ("CAMERA", "LIGHT"): bpy.data.objects.remove(o, do_unlink=True)
ch.modifiers.remove(ch.modifiers["CorrectiveSmooth"])

# eyelids: a Blink shape key built from the eye region (see blink_key.py)
import os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blink_key import add_blink
add_blink(ch)

def activate(o):
    if bpy.context.object and bpy.context.object.mode != "OBJECT": bpy.ops.object.mode_set(mode="OBJECT")
    for s in bpy.context.selected_objects: s.select_set(False)
    o.select_set(True); bpy.context.view_layer.objects.active = o

# 1. hand weights
activate(ch)
for v in ch.data.vertices: v.select = abs(v.co.x) > 0.60 and 1.0 < v.co.z < 1.25
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.object.vertex_group_smooth(group_select_mode="BONE_DEFORM", factor=0.5, repeat=8, expand=0.0)
bpy.ops.object.mode_set(mode="OBJECT")

# 2. backpack bone
mw = bp.matrix_world
pts = [mw @ v.co for v in bp.data.vertices]
mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
print("BACKPACK_BBOX", tuple(round(c,3) for c in mn), tuple(round(c,3) for c in mx))
inv = arm.matrix_world.inverted()
activate(arm); bpy.ops.object.mode_set(mode="EDIT")
eb = arm.data.edit_bones
b = eb.new("Backpack"); b.parent = eb["Chest"]
top = Vector(((mn.x+mx.x)/2, mn.y + 0.03, mx.z - 0.04))
b.head = inv @ top; b.tail = inv @ (top + Vector((0, 0, -0.15)))
# charm hangs from the zipper pull on the back face
cx, cy, cz = (mn.x+mx.x)/2 + 0.07, mx.y - 0.01, mx.z - 0.11
c = eb.new("Charm"); c.parent = b
c.head = inv @ Vector((cx, cy, cz)); c.tail = inv @ Vector((cx, cy, cz - 0.06))
bpy.ops.object.mode_set(mode="OBJECT")

activate(bp)
for g in list(bp.vertex_groups): bp.vertex_groups.remove(g)
g = bp.vertex_groups.new(name="Backpack"); g.add(list(range(len(bp.data.vertices))), 1.0, "REPLACE")

# 3. charm mesh: ring + round orange tag with a star
mat = bpy.data.materials.new("Charm_Orange"); mat.use_nodes = True
bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
bsdf.inputs["Base Color"].default_value = (1.0, 0.42, 0.08, 1); bsdf.inputs["Roughness"].default_value = 0.35
mring = bpy.data.materials.new("Charm_Metal"); mring.use_nodes = True
b2 = next(n for n in mring.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
b2.inputs["Base Color"].default_value = (0.8, 0.8, 0.82, 1); b2.inputs["Metallic"].default_value = 1.0; b2.inputs["Roughness"].default_value = 0.25
bpy.ops.mesh.primitive_torus_add(major_radius=0.011, minor_radius=0.0025, location=(cx, cy + 0.004, cz - 0.012), rotation=(0, math.pi/2, 0))
ring = bpy.context.object; ring.data.materials.append(mring)
bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.026, depth=0.009, location=(cx, cy + 0.006, cz - 0.05), rotation=(math.pi/2, 0, 0))
tag = bpy.context.object; tag.data.materials.append(mat)
bev = tag.modifiers.new("b", "BEVEL"); bev.width = 0.003; bev.segments = 2
activate(tag); bpy.ops.object.modifier_apply(modifier="b")
for o in (ring, tag):
    vg = o.vertex_groups.new(name="Charm"); vg.add(list(range(len(o.data.vertices))), 1.0, "REPLACE")
activate(bp); ring.select_set(True); tag.select_set(True); bpy.ops.object.join()
bp = bpy.context.object; bp.name = "Boy_Backpack"
for m in bp.modifiers:
    if m.type == "ARMATURE": m.object = arm
bp.parent = arm

# 4. export
activate(arm); ch.select_set(True); bp.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True,
    export_animations=False, export_morph=True, export_skins=True, export_yup=True,
    export_apply=False)
print("EXPORTED", OUT)
