"""Public portrait charts, shared by inline display and SVG/PNG downloads."""
from app.services.competition_report import esc
from app.services.run_comparison import COLORS

AXES = (("L2_main", "态势研判", 0, -1), ("L3_main", "意图推断", 1, 0),
        ("L1_sub", "要素识别", 0, 1), ("L2_sub", "关系推理", -1, 0))
TINTS = ("#13c9cb", "#ffb84b", "#48cf9c", "#bb91fa",
         "#ff8ba5", "#9aadc5", "#e5bf72", "#64d4eb")


def comparison_svg(rows, chart, dark=False):
    radar = chart == "radar"
    title = "四维能力对比" if radar else "综合分对比"
    bg, ink, muted = ("#182232", "#f1f5f9", "#b8c9dd") if dark else ("#ffffff", "#132238", "#52677e")
    height = max(392 + 28 * ((len(rows) - 1) // 2), 66 * len(rows) + 48)
    colors = dict(zip(sorted(r["id"] for r in rows), zip(TINTS, COLORS)))
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="1040" height="{height*2}" '
             f'viewBox="0 0 520 {height}" font-family="Inter, Segoe UI, Microsoft YaHei, sans-serif">'
             f'<title>{title}</title><rect width="520" height="{height}" fill="{bg}"/>']
    add = parts.append

    def text(x, y, value, size=14, anchor="middle", weight=500, fill=ink):
        add(f'<text x="{x}" y="{y}" fill="{fill}" font-size="{size}" text-anchor="{anchor}" '
            f'font-weight="{weight}">{esc(value)}</text>')

    cy = (height - 28 * ((len(rows) + 1) // 2)) / 2
    if radar:
        add(f'<g transform="translate(260 {cy})" fill="none" stroke="{muted}" stroke-opacity=".23">')
        for radius in (32, 64, 96, 128):
            add(f'<circle r="{radius}" fill="#43a4ce" fill-opacity=".032"/>')
        add('<circle r="136" pathLength="120" stroke-dasharray=".2 .8" stroke-width="5"/>'
            '<circle r="136" pathLength="12" stroke-dasharray=".024 .976" stroke-width="9" stroke="#2196ae" stroke-opacity=".85"/>'
            '<path d="M-128 0H128M0 -128V128" stroke-dasharray="3 4"/></g>')
        for _, name, dx, dy in AXES:
            text(260 + dx * 190, cy + dy * 160 + 5, name, 15, weight=600)
    else:
        for tick in range(0, 101, 20):
            x = 20 + tick * 4.8
            text(x, height - 12, tick, 13, fill=muted)
            add(f'<path d="M{x} {height-36}v5" stroke="{muted}" opacity=".5"/>')

    rank = 0
    for i, row in enumerate(rows):
        tint, color = colors[row["id"]]
        name = " · ".join(filter(None, (row["team"], row["version"])))
        label = f'{name} · {row["model"]} · {row["id"]}'
        add(f'<g data-run-id="{esc(row["id"])}"><title>{esc(label)}</title>')
        add(f'<defs><linearGradient id="series{i}" x2="1" y2="{int(radar)}">'
            f'<stop stop-color="{tint}"/><stop offset="1" stop-color="{color}"/></linearGradient></defs>')
        if radar:
            points = []
            for key, _, dx, dy in AXES:
                value = row["dimensions"][key]["accuracy"]
                if value is not None:
                    points.append((260 + 128 * value * dx, cy + 128 * value * dy))
            if len(points) == 4:
                coords = " ".join(f"{x:.3f},{y:.3f}" for x, y in points)
                add(f'<polygon points="{coords}" fill="url(#series{i})" fill-opacity="{.32/len(rows)}" '
                    f'stroke="url(#series{i})" stroke-width="2.6" stroke-linejoin="round"/>')
            for x, y in points:
                add(f'<circle cx="{x}" cy="{y}" r="4.6" fill="{color}" stroke="{bg}" stroke-width="2"/>')
            x = 76 + (i % 2) * 230
            y = 2 * cy + 28 * (i // 2) + 10
            add(f'<circle cx="{x}" cy="{y}" r="5" fill="{color}"/>')
            text(x + 13, y + 5, name if len(name) <= 13 else name[:12] + "…", 14, "start")
        else:
            if not i or row["score"] != rows[i - 1]["score"]:
                rank = i + 1
            step = min(112, (height - 48) / len(rows))
            y = (height - 32 - step * len(rows)) / 2 + step * (i + .5)
            text(20, y - 5, f"{rank:02}", 14, "start", 600, muted)
            text(54, y - 5, name if len(name) <= 20 else name[:19] + "…", 16, "start", 600)
            text(500, y - 5, f'{row["score"]:.2f}', 22, "end", 700)
            add(f'<rect x="20" y="{y+10}" width="480" height="14" rx="7" fill="{muted}" opacity=".12"/>'
                f'<rect x="20" y="{y+10}" width="{4.8*row["score"]:.4f}" height="14" rx="7" fill="url(#series{i})"/>')
        add('</g>')
    return "".join(parts) + "</svg>"
