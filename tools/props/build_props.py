"""Model and render the props (keyboard, mouse, dog bed) in Blender.

    flatpak run org.blender.Blender -b --factory-startup -P tools/props/build_props.py -- public/props
    (or: blender -b --factory-startup -P tools/props/build_props.py -- public/props)

Everything is modelled here (no downloads): a 60% mechanical keyboard with
sculpted cream PBT caps, legends and an aluminium case; a mouse; a plush
round dog bed. The keyboard faces *her* (she sits behind it), so
we see them from the far side, legends upside down, like real life.

Writes PNGs with transparency plus props.json: image sizes and, for the
keyboard, every key's projected outline (normal and pressed) so the overlay
can light and sink exactly the key that was pressed.
"""

import json
import math
import sys
from pathlib import Path

import bpy
import bmesh
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

OUT = Path(sys.argv[sys.argv.index("--") + 1]).resolve() if "--" in sys.argv else Path("public/props").resolve()
OUT.mkdir(parents=True, exist_ok=True)
U = 0.01905                      # one key unit, metres
ELEV = math.radians(34)          # camera elevation, same for every prop
SAMPLES = 96
ONLY = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None
if "--draft" in sys.argv:
    SAMPLES = 16

ROWS = [
    [("GRAVE", "`", 1), *[(c, c, 1) for c in "1234567890"], ("MINUS", "-", 1), ("EQUAL", "=", 1), ("BACKSPACE", "⌫", 2)],
    [("TAB", "Tab", 1.5), *[(c, c, 1) for c in "QWERTYUIOP"], ("LBRACKET", "[", 1), ("RBRACKET", "]", 1), ("BACKSLASH", "\\\\", 1.5)],
    [("CAPSLOCK", "Caps", 1.75), *[(c, c, 1) for c in "ASDFGHJKL"], ("SEMICOLON", ";", 1), ("QUOTE", "'", 1), ("ENTER", "Enter", 2.25)],
    [("LSHIFT", "Shift", 2.25), *[(c, c, 1) for c in "ZXCVBNM"], ("COMMA", ",", 1), ("DOT", ".", 1), ("SLASH", "/", 1), ("RSHIFT", "Shift", 2.75)],
    [("LCTRL", "Ctrl", 1.25), ("LMETA", "", 1.25), ("LALT", "Alt", 1.25), ("SPACE", "", 6.25),
     ("RALT", "Alt", 1.25), ("RMETA", "", 1.25), ("MENU", "", 1.25), ("RCTRL", "Ctrl", 1.25)],
]
MODS = {"BACKSPACE", "TAB", "BACKSLASH", "CAPSLOCK", "ENTER", "LSHIFT", "RSHIFT", "LCTRL", "LMETA", "LALT",
        "RALT", "RMETA", "MENU", "RCTRL", "GRAVE"}
ROW_TILT = [-8, -3, 0, 4, 6]     # sculpted profile, degrees (row 0 = number row)
ROW_H = [0.0105, 0.0095, 0.009, 0.0092, 0.0092]


# --- helpers -----------------------------------------------------------------
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    try:
        sc.render.engine = "CYCLES"
    except TypeError:
        pass
    sc.cycles.samples = SAMPLES
    sc.cycles.use_denoising = True
    sc.render.film_transparent = True
    sc.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in sc.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
    world = bpy.data.worlds.new("w")
    sc.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.62, 0.64, 0.7, 1)
    bg.inputs[1].default_value = 0.35


def mat(name, color, rough=0.5, metal=0.0, sheen=0.0, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    for key, val in (("Sheen Weight", sheen), ("Coat Weight", coat)):
        if key in b.inputs:
            b.inputs[key].default_value = val
    return m


def noisy_fabric(name, color, color2, scale=180.0):
    """Plush fabric: fine noise between two colours, sheen, high roughness."""
    m = mat(name, color, rough=0.9, sheen=0.12)
    nt = m.node_tree
    b = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex = nt.nodes.new("ShaderNodeTexNoise")
    tex.inputs["Scale"].default_value = scale
    tex.inputs["Detail"].default_value = 8
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (*color2, 1)
    ramp.color_ramp.elements[1].color = (*color, 1)
    nt.links.new(tex.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], b.inputs["Base Color"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.6
    nt.links.new(tex.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def holdout():
    m = bpy.data.materials.new("holdout")
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    h = nt.nodes.new("ShaderNodeHoldout")
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(h.outputs[0], o.inputs["Surface"])
    return m


def box(name, size, loc, material, bevel=0.0, taper=1.0, segments=3):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:                       # size is half-extents; the cube is +-0.5
        v.co.x *= 2 * size[0]
        v.co.y *= 2 * size[1]
        v.co.z *= 2 * size[2]
        if v.co.z > 0:
            v.co.x *= taper
            v.co.y *= taper
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    ob.location = loc
    ob.data.materials.append(material)
    if bevel:
        mod = ob.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = segments
        mod.limit_method = "NONE"
    for p in me.polygons:
        p.use_smooth = True
    return ob


def lights(center, size):
    def area(name, loc, energy, s):
        d = bpy.data.lights.new(name, "AREA")
        d.energy = energy * size * size * 6
        d.size = s * size * 3
        o = bpy.data.objects.new(name, d)
        bpy.context.collection.objects.link(o)
        o.location = Vector(center) + Vector(loc) * size * 3
        o.rotation_euler = (Vector(center) - o.location).to_track_quat("-Z", "Y").to_euler()
    area("key", (-0.8, -1.0, 1.6), 70, 1.2)
    area("fill", (1.2, -0.6, 0.8), 25, 1.5)
    area("rim", (0.2, 1.3, 1.0), 40, 1.0)


def shadow_catcher(center, size):
    bpy.ops.mesh.primitive_plane_add(size=size * 6, location=(center[0], center[1], 0))
    p = bpy.context.active_object
    p.is_shadow_catcher = True
    return p


def camera(center, width, res):
    """Same angle for every prop: from the viewer's side, ELEV above the desk."""
    sc = bpy.context.scene
    sc.render.resolution_x, sc.render.resolution_y = res
    d = 1.6
    cd = bpy.data.cameras.new("cam")
    cd.sensor_fit = "HORIZONTAL"
    cd.lens = d * 36 / (width * 1.12) * 1000 / 1000
    cam = bpy.data.objects.new("cam", cd)
    bpy.context.collection.objects.link(cam)
    target = Vector(center)
    cam.location = target + Vector((0, -math.cos(ELEV), math.sin(ELEV))) * d
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.camera = cam
    return cam


def render(path):
    bpy.context.scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    print("rendered", path)


def project(cam, co):
    sc = bpy.context.scene
    v = world_to_camera_view(sc, cam, co)
    return [round(v.x * sc.render.resolution_x, 1), round((1 - v.y) * sc.render.resolution_y, 1)]


# --- keyboard --------------------------------------------------------------------
def keyboard(pressed_all=False):
    reset()
    cream = mat("pbt_cream", (0.83, 0.78, 0.66), rough=0.62)
    navy = mat("pbt_navy", (0.06, 0.09, 0.2), rough=0.6)
    accent = mat("pbt_accent", (0.85, 0.32, 0.12), rough=0.55)
    legend_dark = mat("legend_dark", (0.05, 0.06, 0.12), rough=0.5)
    legend_light = mat("legend_light", (0.88, 0.84, 0.74), rough=0.5)
    alu = mat("alu", (0.72, 0.7, 0.66), rough=0.32, metal=1.0)
    plate = mat("plate", (0.03, 0.03, 0.035), rough=0.4, metal=0.6)
    feet = mat("rubber", (0.02, 0.02, 0.02), rough=0.9)

    W, D = 15 * U, 5 * U
    case_w, case_d = W + 0.022, D + 0.022
    # Typing angle: the number-row side is higher. In the keyboard's own frame
    # the typist is at -Y; we build it that way and spin it to face her.
    root = bpy.data.objects.new("keyboard", None)
    bpy.context.collection.objects.link(root)
    case = box("case", (case_w / 2, case_d / 2, 0.012), (0, 0, 0.012), alu, bevel=0.004, taper=1.0)
    case.parent = root
    well = box("plate", (W / 2 + 0.002, D / 2 + 0.002, 0.003), (0, 0, 0.0225), plate, bevel=0.001)
    well.parent = root
    for fx in (-1, 1):
        f = box("foot", (0.012, 0.006, 0.003), (fx * (W / 2 - 0.02), D / 2 - 0.004, 0.0), feet, bevel=0.002)
        f.parent = root

    keys_meta = []
    for r, row in enumerate(ROWS):
        x = 0.0
        y = D / 2 - (r + 0.5) * U
        for name, label, w in row:
            cx = -W / 2 + (x + w / 2) * U
            kmat = accent if name == "GRAVE" else navy if name in MODS else cream
            h = ROW_H[r]
            sink = 0.0028 if pressed_all else 0.0
            cap = box(f"cap_{name}", ((w * U - 0.0012) / 2, (U - 0.0012) / 2, h / 2),
                      (cx, y, 0.0245 + h / 2 - sink), kmat, bevel=0.0016, taper=0.82, segments=4)
            cap.rotation_euler = (math.radians(ROW_TILT[r]), 0, 0)
            cap.parent = root
            if label:
                bpy.ops.object.text_add(location=(cx, y, 0.0245 + h - sink + 0.0002))
                t = bpy.context.active_object
                t.data.body = label
                t.data.align_x = "CENTER"
                t.data.align_y = "CENTER"
                t.data.size = 0.0072 if len(label) == 1 else 0.0042
                t.data.extrude = 0.00005
                t.rotation_euler = (math.radians(ROW_TILT[r]), 0, 0)
                t.data.materials.append(legend_light if kmat is navy else legend_dark)
                t.parent = root
            keys_meta.append({"name": name, "row": r, "x0": x, "w": w, "cx": cx, "cy": y, "h": h, "sink": sink})
            x += w

    root.rotation_euler = (math.radians(4), 0, math.pi)   # typing tilt; facing her (+Y)
    bpy.context.view_layer.update()
    shadow_catcher((0, 0, 0), case_w)
    lights((0, 0, 0.02), case_w)
    res = (1100, 470)
    cam = camera((0, 0, 0.02), case_w, res)
    bpy.context.view_layer.update()

    # Each key's top outline (4 corners) and its full silhouette (8 corners), on screen.
    out_keys = []
    for k in keys_meta:
        cap = bpy.data.objects[f"cap_{k['name']}"]
        mw = cap.matrix_world
        hw, hd, hh = (k["w"] * U - 0.0012) / 2, (U - 0.0012) / 2, k["h"] / 2
        top = [mw @ Vector((sx * hw * 0.82, sy * hd * 0.82, hh)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        bot = [mw @ Vector((sx * hw, sy * hd, -hh)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        centre = mw @ Vector((0, 0, hh))
        out_keys.append({
            "name": k["name"],
            # same convention as key_position() in src-tauri/src/input/mod.rs
            "kx": round((k["x0"] + k["w"] / 2) / 15, 4), "ky": k["row"] / 4,
            "center": project(cam, centre),
            "top": [project(cam, p) for p in top],
            "hull": [project(cam, p) for p in top + bot],
        })
    return res, out_keys


def mouse():
    reset()
    shell = mat("mouse_shell", (0.035, 0.05, 0.12), rough=0.55)
    dark = mat("mouse_dark", (0.83, 0.78, 0.66), rough=0.5)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=1, location=(0, 0, 0))
    body = bpy.context.active_object
    body.scale = (0.031, 0.058, 0.021)
    bpy.ops.object.transform_apply(scale=True)
    me = body.data
    for v in me.vertices:                  # flat base, fuller at the palm end (-Y)
        if v.co.z < -0.004:
            v.co.z = -0.004
        v.co.z += 0.004
        v.co.x *= 1.0 + 0.12 * (-v.co.y / 0.058)
    body.data.materials.append(shell)
    bpy.ops.object.shade_smooth()
    seam = mat("mouse_seam", (0.008, 0.012, 0.03), rough=0.8)
    parts = [body]

    def on_shell(x, y):
        k = 1.0 + 0.12 * (-y / 0.058)
        return Vector((x, y, 0.021 * math.sqrt(max(0.0, 1 - (x / (0.031 * k)) ** 2 - (y / 0.058) ** 2)) + 0.004))

    def line(points, radius, material):
        cu = bpy.data.curves.new("line", "CURVE")
        cu.dimensions = "3D"
        cu.bevel_depth = radius
        sp = cu.splines.new("POLY")
        sp.points.add(len(points) - 1)
        for pt, co in zip(sp.points, points):
            pt.co = (*co, 1)
        cu.materials.append(material)
        ob = bpy.data.objects.new("line", cu)
        bpy.context.collection.objects.link(ob)
        parts.append(ob)

    # Two buttons: a seam between them and a curved one behind them.
    line([on_shell(0, 0.006 + 0.051 * i / 40) for i in range(41)], 0.0007, seam)
    line([on_shell(x, 0.006 - 9 * x * x) for x in (-0.0302 + 0.0604 * i / 60 for i in range(61))], 0.0007, seam)
    bpy.ops.mesh.primitive_cylinder_add(radius=0.0075, depth=0.0055, location=on_shell(0, 0.034) - Vector((0, 0, 0.003)),
                                        rotation=(0, math.pi / 2, 0))
    wheel = bpy.context.active_object
    wheel.data.materials.append(dark)
    parts.append(wheel)
    # She sits behind it and looks at us, so its buttons point at us too, turned
    # a little outward the way a hand would hold it.
    from mathutils import Matrix
    bpy.context.view_layer.update()
    turn = Matrix.Rotation(math.pi - 0.16, 4, "Z")
    for o in parts:
        o.matrix_world = turn @ o.matrix_world
    shadow_catcher((0, 0, 0), 0.12)
    lights((0, 0, 0.01), 0.12)
    res = (260, 240)
    camera((0, 0, 0.012), 0.085, res)
    return res


def mesh_grid(name, fn, nu, nv, material, wrap_u=True, wrap_v=True):
    """Surface from fn(u, v) -> Vector, u and v in 0..1."""
    verts = [fn(i / (nu if wrap_u else nu - 1), j / (nv if wrap_v else nv - 1)) for i in range(nu) for j in range(nv)]
    faces = []
    for i in range(nu if wrap_u else nu - 1):
        for j in range(nv if wrap_v else nv - 1):
            i2, j2 = (i + 1) % nu, (j + 1) % nv
            faces.append((i * nv + j, i2 * nv + j, i2 * nv + j2, i * nv + j2))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    me.materials.append(material)
    for p in me.polygons:
        p.use_smooth = True
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    return ob


def striped(name, a, b, c, axis="X", freq=9.0):
    """Knitted-looking fabric with stripes of three colours."""
    m = noisy_fabric(name, a, a, scale=300)
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    uv = nt.nodes.new("ShaderNodeAttribute")
    uv.attribute_name = "stripe"
    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    mul.inputs[1].default_value = freq
    fr = nt.nodes.new("ShaderNodeMath")
    fr.operation = "FRACT"
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "CONSTANT"
    el = ramp.color_ramp.elements
    el[0].position, el[0].color = 0.0, (*a, 1)
    el[1].position, el[1].color = 0.55, (*b, 1)
    e = el.new(0.7)
    e.color = (*a, 1)
    e = el.new(0.8)
    e.color = (*c, 1)
    e = el.new(0.9)
    e.color = (*a, 1)
    nt.links.new(uv.outputs["Fac"], mul.inputs[0])
    nt.links.new(mul.outputs[0], fr.inputs[0])
    nt.links.new(fr.outputs[0], ramp.inputs["Fac"])
    for l in list(bsdf.inputs["Base Color"].links):
        nt.links.remove(l)
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    return m


def bed(layer="all"):
    """A classic bolster bed: puffy stitched rim, low in front, with paw-print
    patches, a fleece cushion and a striped blanket. layer: "all" (no blanket),
    "blanket", or "front" (the near part of the rim, drawn over her)."""
    reset()
    bpy.context.scene.view_settings.view_transform = "Standard"      # keep the colours lively
    coral = noisy_fabric("coral", (0.62, 0.10, 0.075), (0.48, 0.065, 0.05), scale=260)
    piping = noisy_fabric("piping", (0.86, 0.66, 0.38), (0.76, 0.55, 0.3), scale=300)
    fleece = noisy_fabric("fleece", (0.80, 0.66, 0.46), (0.62, 0.48, 0.31), scale=70)
    patch = noisy_fabric("patch", (0.90, 0.77, 0.57), (0.80, 0.66, 0.46), scale=300)
    teal = striped("blanket", (0.02, 0.23, 0.25), (0.86, 0.72, 0.5), (0.72, 0.26, 0.05), freq=5.0)
    hold = holdout()

    A, B, SEG = 0.40, 0.27, 14
    tau = 2 * math.pi

    def path(t):                                        # rounded rectangle
        c, s_ = math.cos(t), math.sin(t)
        e = 2 / 2.7
        return Vector((A * math.copysign(abs(c) ** e, c), B * math.copysign(abs(s_) ** e, s_), 0))

    def rim_r(t):
        front = max(0.0, -math.sin(t)) ** 1.5
        base = 0.112 - 0.034 * front                    # low entrance in front
        seam = abs(math.sin(t * SEG / 2 + math.pi / 2))
        return base * (0.86 + 0.14 * seam ** 0.45)      # puffy between stitches

    def rim(u, v, grow=0.0):
        t = u * tau
        p = path(t)
        d = (path(t + 0.01) - path(t - 0.01)).normalized()
        out = Vector((d.y, -d.x, 0))
        r = rim_r(t) + grow
        phi = v * tau
        return p + out * (r * 0.95 * math.cos(phi)) + Vector((0, 0, rim_r(t) * 0.98 + r * math.sin(phi)))

    ring = mesh_grid("rim", rim, 336, 40, coral)
    others = []

    # Piping along the top of the rim.
    def pipe(u, v):
        t = u * tau
        top = rim(u, 0.25)
        d = (path(t + 0.01) - path(t - 0.01)).normalized()
        out = Vector((d.y, -d.x, 0))
        return top + out * (0.006 * math.cos(v * tau)) + Vector((0, 0, 0.006 * math.sin(v * tau) + 0.002))
    cord = mesh_grid("piping", pipe, 336, 10, piping)

    # Cushion: a soft domed pad.
    def pad(u, v):
        p = path(u * tau) * (v * 0.93)
        return Vector((p.x, p.y, 0.055 + 0.03 * (1 - v ** 3) + 0.006 * math.sin(p.x * 22) * math.sin(p.y * 25)))
    others.append(mesh_grid("cushion", pad, 120, 40, fleece, wrap_v=False))

    # Paw prints stitched on the front: one big pad and four toes each.
    def stick(u, v, su, sv, rot=0.0):
        c = rim(u, v)
        du = (rim(u + 0.002, v) - rim(u - 0.002, v)).normalized()
        dv = (rim(u, v + 0.01) - rim(u, v - 0.01)).normalized()
        n = du.cross(dv).normalized()
        if n.y > 0:
            n = -n
        bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=1)
        o = bpy.context.active_object
        from mathutils import Matrix
        m = Matrix((du, dv, n)).transposed().to_4x4()
        m.translation = c
        o.matrix_world = m @ Matrix.Rotation(rot, 4, "Z") @ Matrix.Diagonal((su, sv, 0.0055, 1))
        o.data.materials.append(patch)
        bpy.ops.object.shade_smooth()
        return o
    prints = []
    for k in (-3, -1, 1, 3):
        u = 0.75 + k / (2 * SEG) * 1.0
        v = 0.055                                       # on the near face, toward us
        per = 0.0245 / (tau * 0.36)                     # about one toe's width along u
        sgn = 1 if rim(u, v + 0.01).z > rim(u, v).z else -1
        prints.append(stick(u, v - 0.02 * sgn, 0.0185, 0.0145))
        for i, (a, h) in enumerate(((-1.25, 0.045), (-0.45, 0.078), (0.45, 0.078), (1.25, 0.045))):
            prints.append(stick(u + a * per * 0.72, v + h * 0.75 * sgn, 0.0072, 0.0092))

    if layer != "all":
        # Only one layer is wanted: everything else becomes a holdout.
        for o in others:
            o.data.materials[0] = hold
        if layer == "blanket":
            for o in (ring, cord):
                o.data.materials[0] = hold
            for o in prints:
                o.hide_render = True
        else:
            for o in (ring, cord):
                o.data.materials.append(hold)
                for p in o.data.polygons:
                    if p.center.y > -0.10:
                        p.material_index = 1
    if layer == "blanket":
        # Draped over her back half: a soft mound that sags to a wavy hem.
        def drape(u, v):
            x = -0.02 + 0.37 * u
            y = -0.28 + 0.47 * v
            lump = math.sin(math.pi * min(1, 0.10 + 0.9 * u) ** 0.8) ** 0.55 * math.sin(math.pi * (0.06 + 0.88 * v)) ** 0.6
            fold = 0.007 * math.sin(v * 17 + u * 6) + 0.005 * math.sin(u * 23 - v * 5)
            hem = 0.018 * math.sin(v * 13 + 0.6) * (1 - u)
            return Vector((x + hem, y, 0.085 + 0.175 * lump + fold))
        cloth = mesh_grid("blanket", drape, 120, 120, teal, wrap_u=False, wrap_v=False)
        at = cloth.data.attributes.new("stripe", "FLOAT", "POINT")
        for i in range(120):
            for j in range(120):
                at.data[i * 120 + j].value = i / 119
        sol = cloth.modifiers.new("thick", "SOLIDIFY")
        sol.thickness = 0.012
        for o in (ring, cord):                          # the rim may hide it only in front
            o.hide_render = True
    if layer == "all":
        shadow_catcher((0, 0, 0), 0.9)
    lights((0, 0, 0.05), 0.9)
    for o in bpy.data.objects:
        if o.type == "LIGHT":
            o.data.energy *= 0.62
    res = (1000, 620)
    camera((0, 0, 0.09), 1.0, res)
    return res


def main():
    meta_path = OUT / "props.json"
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    meta["elevationDeg"] = math.degrees(ELEV)
    if ONLY in (None, "keyboard"):
        res, keys = keyboard(False)
        render(OUT / "keyboard.png")
        _, keys_p = keyboard(True)
        render(OUT / "keyboard_pressed.png")
        for k, kp in zip(keys, keys_p):
            k["hull"] = k["hull"] + kp["hull"]
        meta["keyboard"] = {"file": "keyboard.png", "pressed": "keyboard_pressed.png", "size": list(res), "keys": keys}
    if ONLY in (None, "mouse"):
        res = mouse()
        render(OUT / "mouse.png")
        meta["mouse"] = {"file": "mouse.png", "size": list(res)}
    if ONLY in (None, "bed"):
        res = bed("all")
        render(OUT / "bed.png")
        bed("blanket")
        render(OUT / "bed_blanket.png")
        bed("front")
        render(OUT / "bed_front.png")
        meta["bed"] = {"file": "bed.png", "blanket": "bed_blanket.png", "front": "bed_front.png", "size": list(res)}
    meta_path.write_text(json.dumps(meta, indent=1) + "\n")
    print("props.json written")


main()
