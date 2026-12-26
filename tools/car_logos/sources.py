# /// script
# dependencies = ["pymupdf>=1.26,<2"]
# ///
"""Stage additional manufacturer logos. Run after preview.mjs with Python and PyMuPDF."""

import re
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

import pymupdf

OUT = Path(__file__).parent / "preview" / "sourced"
OUT.mkdir(parents=True, exist_ok=True)
NS = "http://www.w3.org/2000/svg"
ET.register_namespace("", NS)
S = "{" + NS + "}"


def source(url):
    # Use the same fetch implementation as preview.mjs for the source sites.
    return subprocess.check_output(
        [
            "node",
            "--input-type=module",
            "-e",
            (
                "const response = await fetch(process.argv[1], {signal:AbortSignal.timeout(30000)});"
                "if(!response.ok) throw Error(response.status + ' ' + response.url);"
                "process.stdout.write(Buffer.from(await response.arrayBuffer()));"
            ),
            url,
        ]
    )


def artwork(url, view=None, inline=None):
    raw = source(url).decode("utf-8-sig")
    if inline:
        raw = next(
            svg
            for svg in re.findall(r"<svg\b.*?</svg>", raw, re.DOTALL)
            if inline in svg
        )
    root = ET.fromstring(raw[raw.index("<svg") :])
    for attr in ("width", "height"):
        root.attrib.pop(attr, None)
    if view:
        root.set("viewBox", view)
    return root


def encode(root):
    return ET.tostring(root, encoding="unicode")


def save(name, color, mono=None):
    for suffix, data in [("", color), ("-mono", mono or color)]:
        root = ET.fromstring(data)
        if not root.get("viewBox") or re.search(
            r"<(?:\w+:)?(?:image|script|foreignObject)\b|\bhref=|\bon\w+=|url\((?!#)",
            data,
            re.IGNORECASE,
        ):
            raise ValueError("Unexpected content in " + name)
        (OUT / (name + suffix + ".svg")).write_text(data, encoding="utf-8")


def knockout(data):
    # Preserve negative space in solid crests when used as CSS alpha masks.
    inner = data.replace("<svg ", '<svg width="100" height="100" ', 1)
    return (
        f'<svg xmlns="{NS}" viewBox="0 0 100 100"><mask id="badge">{inner}</mask>'
        '<rect width="100" height="100" fill="white" mask="url(#badge)"/></svg>'
    )


def wec():
    sheet = artwork(
        "https://www.fiawec.com/umbrella_media/manufacturers-logos-couleur-rvb-27-6b1a75359e86d828946267.svg"
    )
    for key, group, bounds in [
        ("lmu-ferrari", "FERRARI", "1143 33 68 91"),
        ("corvette", "CORVETTE_RACING", "917 37 79 70"),
    ]:
        root = ET.Element(S + "svg", viewBox=bounds)
        root.append(sheet.find(".//" + S + "style"))
        root.append(sheet.find(f".//*[@id='{group}']"))
        color = encode(root)
        if key == "lmu-ferrari":
            mono = (OUT / "ferrari-mono.svg").read_text(encoding="utf-8")
        else:
            color = color.replace("#2c2523", "#e0e5ea")
            mono = knockout(color.replace("#e1251b", "#eee").replace("#6f7271", "#111"))
        save(key, color, mono)


def pdf_svg(url, page, view=None):
    with pymupdf.open(stream=source(url), filetype="pdf") as doc:
        root = ET.fromstring(doc[page].get_svg_image(text_as_path=False))
    for attr in ("width", "height"):
        root.attrib.pop(attr, None)
    if view:
        root.set("viewBox", view)
    return root


def brochures():
    fia = pdf_svg(
        "https://www.fia.com/system/files/documents/fia_logo.pdf", 3, "99 98 291 201"
    )
    save("fia", encode(fia))
    studio = pdf_svg(
        "https://www.studio-397.com/wp-content/uploads/2020/11/logo-studio397-collection-1.pdf",
        1,
    )
    save("studio397", encode(studio), knockout(encode(studio)))
    # Only the seven white paths of the emblem on the back cover.
    page = pdf_svg(
        "https://ligierautomotive.com/wp-content/uploads/2019/02/2019.02.08-brochure-ligier-js-p4.pdf",
        -1,
    )
    ligier = ET.Element(S + "svg", viewBox="403 420 36 34")
    for path in page.iter(S + "path"):
        if path.get("fill") == "#ffffff":
            ligier.append(path)
            if len(ligier) == 7:
                break
    if len(ligier) != 7:
        raise ValueError("Ligier source changed")
    save("ligier", encode(ligier))


def official():
    # Crop marks away from wordmarks and partner logos without redrawing them.
    for key, url, view in [
        (
            "bmwm",
            "https://www.bmw-m.com/etc.clientlibs/settings/wcm/designs/bmwcom/base/resources/ci2020/img/logo-bmw-m.svg",
            "65 12 75 28",
        ),
        (
            "scca",
            "https://www.scca.com/wp-content/uploads/2026/05/SCCA_Logotype.svg",
            "0 -1 750 136",
        ),
        (
            "dallara",
            "https://www.dallara.it/wp-content/uploads/2024/08/dallara-logo-yellow.svg",
            "0 0 39 36.4",
        ),
    ]:
        color = encode(artwork(url, view))
        mono = color
        if key == "bmwm":
            mono = (
                color.replace('#0066B1"', '#0066B1" opacity=".35"')
                .replace('#003D78"', '#003D78" opacity=".55"')
                .replace('#E22718"', '#E22718" opacity=".75"')
            )
        save(key, color, mono)
    williams = artwork(
        "https://media.formula1.com/image/upload/v1740000001/common/f1/2025/williams/2025williamslogowhite.svg",
        "10 20 76 56",
    )
    save("williams", encode(williams))
    hrc = artwork("https://honda.racing/", "0 0 109.2 31.8", "0 0 109.13 38.91")
    save(
        "hpd", encode(hrc), encode(hrc).replace('style="fill:#FFFFFF;"', 'fill="none"')
    )
    lexus = artwork(
        "https://www.lexus.com/content/dam/lexus/meta/safari-pinned-tab.svg",
        "68 289 1664 1222",
    )
    save("lexus", encode(lexus).replace("#000000", "#fff"))
    radical = encode(
        artwork(
            "https://radicalmotorsport.com/images/radical_motorsport.svg", "0 0 200 256"
        )
    )
    save("radical", radical, knockout(radical.replace("#FBC028", "#fff")))
    duqueine = encode(
        artwork(
            "https://www.duqueine.com/wp-content/uploads/2025/03/duqueine-logo-28.svg"
        )
    )
    save(
        "duqueine",
        duqueine,
        knockout(duqueine.replace("#212121", "#000").replace("#32cd32", "#fff")),
    )


def historical():
    commons = "https://upload.wikimedia.org/wikipedia/commons/"
    world = "https://cdn.worldvectorlogo.com/logos/"
    # The Holden lion supplied for review matches Iconify's cbi:holden.
    lion = encode(artwork("https://api.iconify.design/cbi/holden.svg", "2 2 20 20"))
    license_text = source(
        "https://raw.githubusercontent.com/elax46/custom-brand-icons/main/LICENSE"
    ).decode().strip()
    if not license_text.startswith("MIT License") or "--" in license_text:
        raise ValueError("Check the Custom Brand Icons license")
    lion = lion.replace(
        "</svg>", f"<!-- Custom Brand Icons by Emanuele (elax46)\n{license_text}\n--></svg>"
    )
    save("holden", lion.replace("currentColor", "#dce2ea"), lion)
    buick = artwork("https://www.svgrepo.com/show/446944/buick.svg")
    save("buick", encode(buick).replace("#000000", "#ddd"))
    skip = artwork(world + "skip-barber.svg", "2 40 189 113")
    skip.remove(skip[0])  # white page behind the badge
    save("skipbarber", encode(skip), knockout(encode(skip)))
    save("ruf", encode(artwork(commons + "9/91/Ruf_Automobile_logo.svg")))
    save("kia", encode(artwork(commons + "c/cc/Kia_Motors_2002-2012_Logo.svg")))
    arrow = encode(
        artwork(commons + "8/8f/Pontiac_logo_and_wordmark_1981.svg", "310 -1 428 800")
    )
    save("pontiac", arrow, knockout(arrow.replace("#c72830", "#666666")))


if __name__ == "__main__":
    for load in (wec, brochures, official, historical):
        load()
