# Compare fist deformation without CorrectiveSmooth: before/after weight smoothing of hands.
import bpy, math, os, sys
from mathutils import Vector
OUT = sys.argv[sys.argv.index("--")+1]
bpy.ops.wm.open_mainfile(filepath="/Users/mymac/Work/videos/boy-character/boy_master.blend")
sc = bpy.context.scene; sc.render.resolution_x = 600; sc.render.resolution_y = 600
ch = bpy.data.objects["Boy_Character"]; arm = bpy.data.objects["BoyRig"]
ch.modifiers["CorrectiveSmooth"].show_render = False
def pose_fist():
    for b in arm.pose.bones: b.rotation_mode = "XYZ"
    for fn in ("Index","Middle","Ring","Pinky"):
        for i,a in ((1,-70),(2,-85),(3,-50)):
            arm.pose.bones[f"{fn}.0{i}.R"].rotation_euler = (math.radians(a),0,0)
    arm.pose.bones["Thumb.01.R"].rotation_euler = (math.radians(-30),0,math.radians(-45))
    arm.pose.bones["Thumb.02.R"].rotation_euler = (math.radians(-40),0,0)
    arm.pose.bones["Thumb.03.R"].rotation_euler = (math.radians(-25),0,0)
    bpy.context.view_layer.update()
def shot(name):
    hp = arm.matrix_world @ arm.pose.bones["Hand.R"].head
    cam = sc.camera; cam.data.lens = 85
    cam.location = hp + Vector((-0.12, -0.45, 0.25))
    cam.rotation_euler = (hp + Vector((-0.06,0,0)) - cam.location).to_track_quat('-Z','Y').to_euler()
    sc.render.filepath = os.path.join(OUT, name); bpy.ops.render.render(write_still=True)
pose_fist(); shot("fist_before.png")
# smooth hand weights
bpy.context.view_layer.objects.active = ch
for o in bpy.context.selected_objects: o.select_set(False)
ch.select_set(True)
bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="DESELECT"); bpy.ops.object.mode_set(mode="OBJECT")
n=0
for v in ch.data.vertices:
    if abs(v.co.x) > 0.60 and 1.0 < v.co.z < 1.25:
        v.select = True; n+=1
print("HANDVERTS", n)
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.object.vertex_group_smooth(group_select_mode="BONE_DEFORM", factor=0.5, repeat=4, expand=0.0)
bpy.ops.object.mode_set(mode="OBJECT")
shot("fist_after.png")
