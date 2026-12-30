"""What the pictures say and how they look: words, sizes, colours, light and camera.

Sizes are in CSS pixels of the README, where the picture is 838 wide. x and y
start at the top left of the console's sheet, W x H, seen straight from above.
Heights (z) start at the ground.
"""

# ---- words ---------------------------------------------------------------------
# The names of the icons are those of ICONS in labels.py.
BRAND = ("Toolery", "core")
STAGES = [
    ("input", "Input", "Text or screenshot"),
    ("ai", "AI", "Your own provider"),
    ("result", "Result", "Rendered in a panel"),
    ("follow-up", "Follow-up", "Ask, revise, undo"),
]
# One key each; the last one is the blue key. No icon: f(x), set as text.
TOOLS = [
    ("translate", ["Translate"]),
    ("grammar", ["English", "grammar"]),
    (None, ["Formula →", "LaTeX"]),
    ("explain", ["Explain"]),
    ("table", ["Extract", "table"]),
    ("add", ["Your tool"]),
]
# The lines above the keys: the word, its width, the first and the last key.
GROUPS = [("Built in", 50, 0, 4), ("Yours", 41, 5, 5)]
CARD_TITLE = "Toolery"
CARD_LINES = ["Build your own AI tools for the Mac.", "Share them with everyone."]

# ---- sizes ---------------------------------------------------------------------
W, H = 838, 474
BODY = dict(x=30, y=14, w=778, h=410, r=34)
SCREEN = dict(x=52, y=60, w=734, h=176, r=16)
GAP = 14        # between two keys
KEY_W = (SCREEN["w"] - GAP * (len(TOOLS) - 1)) / len(TOOLS)
KEYS = [dict(x=SCREEN["x"] + i * (KEY_W + GAP), y=282, w=KEY_W, h=118, r=19) for i in range(len(TOOLS))]
BODY_TOP = 46   # height of the console's surface
KEY_RISE = 15   # from there to the top of a key
WELL = 13       # depth of the wells the keys sit in

# ---- colours and light ---------------------------------------------------------
# `print` is the text on the body and on the keys. `power` is the strength of each
# lamp, `sky` the light from all around, `window` the reflection in a dark screen.
THEMES = {
    "light": dict(
        body="#b6b7ba", key="#f6f6f7", key_rough=0.45, key_grain=0.04, blue="#1448dc", seat="#4c4e53",
        body_print="#1b1c20", key_print="#1b1c20",
        power=dict(softbox=447.2, fill=361.2, rim=146.2, front=129), fill="#ffffff",
        sky="#f3f3f3", sky_strength=0.85, window=2.4,
        shadow="#0a0e18", shadow_strength=0.72,
    ),
    "dark": dict(
        body="#5c5e64", key="#34353a", key_rough=0.5, key_grain=0.05, blue="#2360f2", seat="#050506",
        body_print="#f2f3f5", key_print="#f1f2f4",
        power=dict(softbox=330, fill=363, rim=330, front=187), fill="#fafbff",
        sky="#cacdd4", sky_strength=0.5, window=1.7,
        shadow="#000000", shadow_strength=0.9,
    ),
}
SCREENS = {
    "light": dict(surface="#e9e9e4", title="#101114", caption="#3f4147", icon="#1b1c20", arrow="#6d6f75", loop="#1148e0"),
    "dark": dict(surface="#07080a", title="#f7f8fa", caption="#a9adb6", icon="#eceef1", arrow="#747881", loop="#5b95ff"),
}
CARD = dict(near="#f7f7f8", far="#e0e1e4", title="#121317", lines="#4a4d55", shadow="#14161c", shadow_strength=0.78)

# ---- camera --------------------------------------------------------------------
# `turn`: the console on the table, in degrees. The camera looks at `look` (in
# units of 100 px from the middle of the sheet) from `away` units, `elevation`
# degrees above the table. `shift` moves the picture in its frame. With an
# `fstop` the blue key is in focus and the rest gets softer.
FIGURE_VIEW = dict(frame=(838, 450), scale=2, samples=160, turn=0, elevation=66, away=35.4, look=(0, -0.06, 0.2), lens=150, shift=(0, 0), fstop=None)
CARD_VIEW = dict(frame=(1280, 640), scale=1.5, samples=128, turn=-28, elevation=42, away=15, look=(2.3, -1.7, 0.4), lens=80, shift=(-0.26, -0.03), fstop=2.0)

# ---- the pictures --------------------------------------------------------------
PICTURES = {
    "light": dict(file="how-it-works-light.webp", theme="light", screen="light", view=FIGURE_VIEW),
    "dark": dict(file="how-it-works-dark.webp", theme="dark", screen="dark", view=FIGURE_VIEW),
    "social": dict(file="social-preview.png", theme="light", screen="light", view=CARD_VIEW),
}
