# dmgbuild settings for the Toolery disk image: the app on the left, a link
# to Applications on the right and dmgbuild's built-in arrow between them,
# so installing is one drag. dmgbuild writes the Finder layout itself
# (no AppleScript, no Finder window), so this also works on CI runners.
# Used by scripts/make-dmg.sh, which passes -D app=<path to Toolery.app>.
import os.path

application = defines.get("app", "build/Toolery.app")  # noqa: F821 (dmgbuild provides `defines`)
appname = os.path.basename(application)

format = "UDZO"
filesystem = "HFS+"
files = [application]
symlinks = {"Applications": "/Applications"}
# The volume shows the app's own icon.
icon = os.path.join(application, "Contents", "Resources", "AppIcon.icns")
if not os.path.exists(icon):
    icon = None

background = "builtin-arrow"
window_rect = ((200, 140), (560, 340))
default_view = "icon-view"
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
icon_size = 112
text_size = 13
icon_locations = {
    appname: (140, 160),
    "Applications": (420, 160),
}
