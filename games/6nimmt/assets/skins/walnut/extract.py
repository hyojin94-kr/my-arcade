"""Crop the supplied Walnut Woodward sheet into the local game assets.

Run with Pillow and the original image file. Review the alpha edges and card
text at game scale before enabling the generated assets.
"""

from argparse import ArgumentParser
from pathlib import Path

from PIL import Image, ImageDraw

REFERENCE = (1448, 1086)
CROPS = {
    "background": (51, 194, 473, 417),
    "table": (523, 194, 927, 417),
    "table-frame": (977, 191, 1398, 417),
    "nameplate": (328, 489, 693, 574),
    "nameplate-active": (757, 489, 1121, 574),
    "card-tier-1": (80, 685, 255, 935),
    "card-tier-2": (287, 685, 462, 935),
    "card-tier-3": (490, 685, 662, 934),
    "card-tier-4": (690, 686, 863, 934),
    "card-tier-5": (891, 686, 1069, 934),
    "card-back": (1177, 685, 1359, 934),
}
FRAME_OUTER = [(978, 214), (1001, 192), (1373, 192), (1397, 214),
               (1397, 395), (1375, 416), (1001, 416), (978, 395)]
FRAME_INNER = [(991, 225), (1011, 205), (1364, 205), (1384, 224),
               (1384, 383), (1365, 403), (1010, 403), (991, 382)]


def bevel(bounds, corner_x, corner_y):
    left, top, right, bottom = bounds
    return [(left+corner_x, top), (right-corner_x, top),
            (right, top+corner_y), (right, bottom-corner_y),
            (right-corner_x, bottom), (left+corner_x, bottom),
            (left, bottom-corner_y), (left, top+corner_y)]


def cut(sheet, name, reference_box):
    sx, sy = (n / r for n, r in zip(sheet.size, REFERENCE))
    x0, y0, x1, y1 = reference_box
    box = (round(x0*sx), round(y0*sy), round(x1*sx), round(y1*sy))
    piece = sheet.crop(box)
    if name in {"background", "table"}:
        return piece
    if name == "table-frame":
        outline = FRAME_OUTER
    elif name.startswith("nameplate"):
        outline = bevel((x0+.5, y0+.7, x1-1, y1-1), 21, 21)
    else:
        outline = bevel((x0+.7, y0+.7, x1-1, y1-1), 18, 17)

    # Supersample only the mask. The artwork stays at its native resolution.
    mask = Image.new("L", (piece.width*4, piece.height*4))
    draw = ImageDraw.Draw(mask)

    def polygon(points, fill):
        draw.polygon([((x*sx-box[0])*4, (y*sy-box[1])*4) for x, y in points], fill=fill)

    polygon(outline, 255)
    if name == "table-frame":
        polygon(FRAME_INNER, 0)
    piece.putalpha(mask.resize(piece.size, Image.Resampling.LANCZOS))
    return piece


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("sheet", type=Path)
    parser.add_argument("--output", type=Path, default=Path(__file__).parent)
    args = parser.parse_args()
    with Image.open(args.sheet) as source:
        width, height = source.size
        if abs(width / height - REFERENCE[0] / REFERENCE[1]) > .005:
            parser.error("The image must contain the complete 4:3 Walnut Woodward sheet.")
        sheet = source.convert("RGB")

    args.output.mkdir(parents=True, exist_ok=True)
    for name, bounds in CROPS.items():
        asset = cut(sheet, name, bounds)
        path = args.output / f"{name}.webp"
        asset.save(path, "WEBP", quality=87, alpha_quality=100, method=6)
        print(f"{path.name}\t{asset.width}×{asset.height}\t{path.stat().st_size} B")


if __name__ == "__main__":
    main()
