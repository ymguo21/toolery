"""The console in Blender: its shape, materials, light and camera. Text and icons are a texture on it."""
import math

import bpy
from mathutils import Vector

from design import BODY, BODY_TOP, H, KEY_RISE, KEYS, SCREEN, SCREENS, THEMES, W, WELL

U = 100.0  # pixels per Blender unit


def world(x, y):
    return (x - W / 2) / U, (H / 2 - y) / U


def grown(box, by, r):
    return dict(x=box["x"] - by, y=box["y"] - by, w=box["w"] + 2 * by, h=box["h"] + 2 * by, r=r)


# ---- shapes --------------------------------------------------------------------
def outline(w, h, r, n=14, power=2.35):
    """A rounded rectangle whose corners ease in, as on Apple's hardware. Counter-clockwise, centred, in pixels."""
    r = min(r * 1.18, w / 2, h / 2)
    points = []
    for cx, cy, start in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for i in range(n + 1):
            a = math.radians(start + 90 * i / n)
            c, s = math.cos(a), math.sin(a)
            points.append((cx + r * math.copysign(abs(c) ** (2 / power), c), cy + r * math.copysign(abs(s) ** (2 / power), s)))
    return points


def add(name, data, material):
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    data.materials.append(material)
    return obj


def plate(name, box, holes, z0, z1, fillet, material):
    """A flat part from height z0 to z1 with rounded edges, and holes with rounded edges."""
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "2D"
    curve.fill_mode = "BOTH"
    curve.extrude = ((z1 - z0) / 2 - fillet) / U
    curve.bevel_depth = fillet / U
    curve.bevel_resolution = 8
    curve.offset = -fillet / U
    for b in [box] + holes:
        cx, cy = world(b["x"] + b["w"] / 2, b["y"] + b["h"] / 2)
        points = outline(b["w"], b["h"], b["r"])
        spline = curve.splines.new("POLY")
        spline.points.add(len(points) - 1)
        for p, (x, y) in zip(spline.points, points):
            p.co = (cx + x / U, cy + y / U, 0, 1)
        spline.use_cyclic_u = True
    obj = add(name, curve, material)
    obj.location.z = (z0 + z1) / 2 / U
    return obj


def keycap(name, box, z0, top, material, taper=3.2, fillet=5.5, dish=2.2):
    """A low key from height z0 to `top`: slightly leaning sides, a soft edge and a shallow dished top."""
    cx, cy = world(box["x"] + box["w"] / 2, box["y"] + box["h"] / 2)
    # Rings of points from the bottom to the edge of the top: how far in, how high.
    rings = [(0, z0), (0.2, BODY_TOP - 1.0), (taper * 0.45, BODY_TOP + (top - fillet - BODY_TOP) * 0.5), (taper, top - fillet)]
    for i in range(1, 9):
        a = math.pi / 2 * i / 8
        rings.append((taper + fillet * (1 - math.cos(a)), top - fillet + fillet * math.sin(a)))

    def ring(inset):
        return outline(box["w"] - 2 * inset, box["h"] - 2 * inset, max(box["r"] - inset * 0.55, 3))

    verts = [(cx + x / U, cy + y / U, z / U) for inset, z in rings for x, y in ring(inset)]
    # Then smaller and smaller rings towards the middle of the top, which sinks by `dish`.
    edge = rings[-1][0]
    half_w, half_h = box["w"] / 2 - edge, box["h"] / 2 - edge
    steps = 12
    for i in range(1, steps + 1):
        f = 1 - i / steps * 0.985
        for x, y in ring(edge):
            u, v = min(abs(x * f / half_w), 1), min(abs(y * f / half_h), 1)
            verts.append((cx + x * f / U, cy + y * f / U, (top - dish * ((1 - u ** 2) * (1 - v ** 2)) ** 1.8) / U))
    n, count = len(ring(0)), len(rings) + steps
    faces = [(r * n + i, r * n + (i + 1) % n, (r + 1) * n + (i + 1) % n, (r + 1) * n + i) for r in range(count - 1) for i in range(n)]
    faces.append(tuple((count - 1) * n + i for i in range(n)))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.shade_smooth()
    return add(name, mesh, material)


# ---- materials -----------------------------------------------------------------
def linear(color):
    c = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


def surface_of(material):
    return next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")


def material(name, color, rough, metallic=0.0, coat=0.0, coat_rough=0.1, grain=0.0, grain_scale=130, specular=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    b = surface_of(m)
    b.inputs["Base Color"].default_value = linear(color) + (1,)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = rough
    b.inputs["Specular IOR Level"].default_value = specular
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = coat_rough
    if grain:
        coord = nodes.new("ShaderNodeTexCoord")
        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = grain_scale
        noise.inputs["Detail"].default_value = 2
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = grain
        bump.inputs["Distance"].default_value = 0.01
        links.new(coord.outputs["Object"], noise.inputs["Vector"])
        links.new(noise.outputs["Fac"], bump.inputs["Height"])
        links.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def lay_print(m, image, turn, weight, glows):
    """Puts the print on a material, straight from above.

    Cycles blends in linear light, where dark letters lose weight and light ones
    gain it. `weight`, a power of the print's opacity, gives their edges the look
    they have in a design program. On a dark screen the print glows.
    """
    t = m.node_tree
    new, link = t.nodes.new, t.links.new
    b = surface_of(m)
    place = new("ShaderNodeNewGeometry")
    back = new("ShaderNodeVectorRotate")
    back.rotation_type = "Z_AXIS"
    back.inputs["Angle"].default_value = -turn
    size = new("ShaderNodeVectorMath")
    size.operation = "MULTIPLY"
    size.inputs[1].default_value = (U / W, U / H, 0)
    move = new("ShaderNodeVectorMath")
    move.operation = "ADD"
    move.inputs[1].default_value = (0.5, 0.5, 0)
    tex = new("ShaderNodeTexImage")
    tex.image, tex.extension, tex.interpolation = image, "CLIP", "Cubic"
    edge = new("ShaderNodeMath")
    edge.operation = "POWER"
    edge.inputs[1].default_value = weight
    link(place.outputs["Position"], back.inputs["Vector"])
    link(back.outputs[0], size.inputs[0])
    link(size.outputs[0], move.inputs[0])
    link(move.outputs[0], tex.inputs["Vector"])
    link(tex.outputs["Alpha"], edge.inputs[0])
    if glows:
        link(tex.outputs["Color"], b.inputs["Emission Color"])
        link(edge.outputs[0], b.inputs["Emission Strength"])
        return
    mix = new("ShaderNodeMix")
    mix.data_type = "RGBA"
    # The node has sockets of the same name for every data type.
    a_in, b_in = [i for i in mix.inputs if i.type == "RGBA"]
    factor = next(i for i in mix.inputs if i.name == "Factor" and i.type == "VALUE")
    a_in.default_value = tuple(b.inputs["Base Color"].default_value)
    link(tex.outputs["Color"], b_in)
    link(edge.outputs[0], factor)
    link(next(o for o in mix.outputs if o.type == "RGBA"), b.inputs["Base Color"])
    if b.inputs["Metallic"].default_value > 0:
        # Ink is not metal.
        rest = new("ShaderNodeMath")
        rest.operation = "SUBTRACT"
        rest.inputs[0].default_value = 1.0
        link(edge.outputs[0], rest.inputs[1])
        link(rest.outputs[0], b.inputs["Metallic"])


# ---- light ---------------------------------------------------------------------
def lamp(name, place, target, size, power, color="#ffffff"):
    data = bpy.data.lights.new(name, "AREA")
    data.shape = "RECTANGLE"
    data.size, data.size_y = size
    data.energy = power
    data.color = linear(color)
    obj = bpy.data.objects.new(name, data)
    obj.location = place
    obj.rotation_euler = (Vector(target) - Vector(place)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(obj)


def window(strength):
    """A bright card that only reflections see: a slanted soft window over the left part of a dark screen."""
    z = 9.0
    start, end = Vector((-4.2, 5.6, z)), Vector((0.6, 1.4, z))  # its light falls off from here to there
    axis = end - start
    m = bpy.data.materials.new("window")
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    new, link = t.nodes.new, t.links.new
    place = new("ShaderNodeNewGeometry")
    sub = new("ShaderNodeVectorMath")
    sub.operation = "SUBTRACT"
    sub.inputs[1].default_value = start
    dot = new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    dot.inputs[1].default_value = axis / axis.length_squared
    ramp = new("ShaderNodeMapRange")
    ramp.interpolation_type = "SMOOTHERSTEP"
    ramp.inputs["To Min"].default_value, ramp.inputs["To Max"].default_value = strength, 0.0
    light = new("ShaderNodeEmission")
    clear = new("ShaderNodeBsdfTransparent")
    both = new("ShaderNodeAddShader")
    out = new("ShaderNodeOutputMaterial")
    link(place.outputs["Position"], sub.inputs[0])
    link(sub.outputs[0], dot.inputs[0])
    link(dot.outputs["Value"], ramp.inputs["Value"])
    link(ramp.outputs[0], light.inputs["Strength"])
    link(light.outputs[0], both.inputs[0])
    link(clear.outputs[0], both.inputs[1])
    link(both.outputs[0], out.inputs[0])
    mesh = bpy.data.meshes.new("window")
    mesh.from_pydata([(-7, -1, z), (7, -1, z), (7, 7, z), (-7, 7, z)], [], [(0, 1, 2, 3)])
    obj = add("window", mesh, m)
    obj.visible_camera = obj.visible_diffuse = obj.visible_shadow = False
    return obj


def add_light(t):
    power = t["power"]
    lamp("softbox", (-2.6, 5.4, 7.8), (0, 0, 0), (9.0, 5.0), power["softbox"], "#fffdfa")
    lamp("fill", (6.8, -2.0, 6.5), (0, 0, 0), (6.0, 7.0), power["fill"], t["fill"])
    lamp("rim", (0.5, 7.5, 1.6), (0, 1.2, 0.3), (10.0, 1.0), power["rim"])
    lamp("front", (0.0, -7.0, 2.2), (0, -1.5, 0.3), (10.0, 1.2), power["front"], t["fill"])
    sky = bpy.data.worlds.new("sky")
    bpy.context.scene.world = sky
    sky.use_nodes = True
    background = next(n for n in sky.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs["Color"].default_value = linear(t["sky"]) + (1,)
    background.inputs["Strength"].default_value = t["sky_strength"]


def light_only_the_screen(card, screen, others):
    """The window shines on the screen alone, and the lamps on everything but the screen."""
    rest, only = bpy.data.collections.new("rest"), bpy.data.collections.new("only the screen")
    for obj in others:
        rest.objects.link(obj)
    only.objects.link(screen)
    for obj in bpy.context.scene.objects:
        if obj.type == "LIGHT":
            obj.light_linking.receiver_collection = rest
    card.light_linking.receiver_collection = only


# ---- the scene -----------------------------------------------------------------
def build(theme, screen, print_file, turn):
    """Builds the console. Returns its parts and the ground, which only catches the shadow."""
    t, dark, paper = THEMES[theme], theme == "dark", screen == "light"
    body = material("body", t["body"], 0.38, metallic=1.0, grain=0.09, grain_scale=110)
    key = material("key", t["key"], t["key_rough"], grain=t["key_grain"])
    seat = material("seat", t["seat"], 0.8)
    blue = material("blue", t["blue"], 0.38, coat=0.25, coat_rough=0.2, grain=0.04)
    surface = SCREENS[screen]["surface"]
    # A light screen is a matt sheet that lies deeper than the body, a dark one is glass, level with it.
    display = material("screen", surface, 0.55, specular=0.3) if paper else material("screen", surface, 0.5, coat=0.42, coat_rough=0.05, specular=0.0)

    slot = -1.0 if paper else 1.3
    openings = [grown(SCREEN, slot, SCREEN["r"] + slot)] + [grown(k, 1.0, k["r"] + 0.8) for k in KEYS]
    floor = BODY_TOP - WELL
    parts = [
        plate("body", BODY, openings, 4, BODY_TOP, 3.0, body),
        plate("floor", grown(BODY, -10, 24), [], floor, floor + 1.2, 0.3, seat),
        plate("foot", grown(BODY, -22, 20), [], 0, 5, 1, seat),
    ]
    sheet = plate("screen", SCREEN, [], BODY_TOP - 10, BODY_TOP - (4.5 if paper else 0.4), 0.4 if paper else 1.8, display)
    parts.append(sheet)
    for i, k in enumerate(KEYS):
        parts.append(keycap(f"key {i}", k, floor + 1, BODY_TOP + KEY_RISE, blue if k is KEYS[-1] else key))
    parts[-1].visible_diffuse = False  # no blue light on the parts around the blue key

    bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, 0))
    ground = bpy.context.object
    ground.is_shadow_catcher = True

    add_light(t)
    if not paper:
        light_only_the_screen(window(t["window"]), sheet, [p for p in parts if p is not sheet] + [ground])

    table = bpy.data.objects.new("table", None)
    bpy.context.collection.objects.link(table)
    for part in parts:
        part.parent = table
    table.rotation_euler = (0, 0, turn)

    image = bpy.data.images.load(str(print_file))
    image.colorspace_settings.name = "sRGB"
    ink = 1.35 if dark else 0.55
    lay_print(body, image, turn, ink, False)
    lay_print(key, image, turn, ink, False)
    lay_print(blue, image, turn, 1.6, False)
    lay_print(display, image, turn, 0.55 if paper else 1.25, not paper)
    return parts, ground


def add_camera(view, turn):
    data = bpy.data.cameras.new("camera")
    camera = bpy.data.objects.new("camera", data)
    bpy.context.collection.objects.link(camera)
    bpy.context.scene.camera = camera
    data.lens = view["lens"]
    data.clip_end = 100
    data.shift_x, data.shift_y = view["shift"]
    look, elevation = Vector(view["look"]), math.radians(view["elevation"])
    camera.location = look + Vector((0, -math.cos(elevation), math.sin(elevation))) * view["away"]
    camera.rotation_euler = (look - camera.location).to_track_quat("-Z", "Y").to_euler()
    if view["fstop"]:
        k = KEYS[-1]
        x, y = world(k["x"] + k["w"] / 2, k["y"] + k["h"] / 2)
        focus = Vector((x * math.cos(turn) - y * math.sin(turn), x * math.sin(turn) + y * math.cos(turn), 0.6))
        data.dof.use_dof = True
        data.dof.aperture_fstop = view["fstop"]
        data.dof.focus_distance = (focus - camera.location).length


def render(theme, screen, view, print_file, console_file, shadow_file, threads):
    """Renders the console and, at half the size, its shadow on the ground, both on a transparent background."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    turn = math.radians(view["turn"])
    parts, ground = build(theme, screen, print_file, turn)
    add_camera(view, turn)

    scene = bpy.context.scene
    scene.view_settings.view_transform = "Khronos PBR Neutral"
    r = scene.render
    r.engine = "CYCLES"
    r.film_transparent = True
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGBA"
    r.image_settings.color_depth = "16"
    r.threads_mode, r.threads = "FIXED", threads
    c = scene.cycles
    c.device = "CPU"
    c.use_adaptive_sampling, c.adaptive_threshold = True, 0.01
    c.use_denoising = True
    c.denoiser = "OPENIMAGEDENOISE"
    c.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    c.max_bounces = 8

    width, height = (round(v * view["scale"]) for v in view["frame"])
    ground.hide_render = True
    r.resolution_x, r.resolution_y = width, height
    c.samples = view["samples"]
    r.filepath = str(console_file)
    bpy.ops.render.render(write_still=True)

    ground.hide_render = False
    for part in parts:
        part.visible_camera = False
    r.resolution_x, r.resolution_y = round(width / 2), round(height / 2)
    c.samples = 48
    r.filepath = str(shadow_file)
    bpy.ops.render.render(write_still=True)
