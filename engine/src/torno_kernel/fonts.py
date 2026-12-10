"""The person's own font folders, where the engine runs in a container (``main/fonts.ts``).

Natively fontconfig finds them under the person's home. In a container MOLDA mounts them at their own paths, but the
container's HOME is MOLDA's, so fontconfig would look elsewhere: the toolkit names them in ``TORNO_FONT_FOLDERS`` and
each font in them is registered here, before the first model is built, so that a model that names one of them by its
family builds with the same file as natively. With the variable unset, as natively, nothing is done.
"""

import os

ENV = "TORNO_FONT_FOLDERS"


def register_given() -> list[str]:
    """Registers the fonts of each folder named in ``TORNO_FONT_FOLDERS`` and below it; the families of the faces registered."""
    folders = [folder for folder in os.environ.get(ENV, "").split(os.pathsep) if folder]
    if not folders:
        return []
    from build123d import FontManager

    manager = FontManager()
    families: set[str] = set()
    for folder in folders:
        for root, _, _ in os.walk(folder):
            families.update(manager.register_folder(root))
    return sorted(families)
