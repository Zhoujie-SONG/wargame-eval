"""Build a self-contained static site for GitHub Pages / COS / Cloudflare Pages.

Works at BOTH domain root (https://<user>.github.io/) and any project subpath
(https://<user>.github.io/<repo>/) via relative asset paths + data-site-root.

Usage:
    python scripts/build_static_site.py
    python scripts/build_static_site.py --out D:\\Antigravity\\wargame-eval-pages --email submit@example.edu
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
from pathlib import Path

REPO_DIR = Path(__file__).resolve().parents[1]
if str(REPO_DIR) not in sys.path:
    sys.path.insert(0, str(REPO_DIR))

from app import main as app_main
from app.services import agent_packages
from app.services.public_results import read_website_results


PUBLIC_WEB = REPO_DIR / "app" / "public_web"
WEB_DIR = REPO_DIR / "app" / "web"

# Strictly mirror public_app's 5 whitelisted files in /static
PUBLIC_STATIC_FILES = (
    "theme.js",
    "nav-glass.js",
    "style.css",
    "favicon-transparent.png",
    "situation-hero.jpg",
)

# Active public assets to copy into dist/assets/ (skip obsolete videos/posters and top-level HTMLs)
ACTIVE_ASSET_FILES = (
    "home.css",
    "home.js",
    "portal-bg.js",
    "portal-plate.webp",
    "portal-blur.webp",
    "portal-dock-blur.webp",
    "portal-drone.png",
    "portal-4k.webp",
    "brand-logo.png",
    "portal-transition.css",
    "portal-transition.js",
    "tour.css",
    "tour.js",
    "tour-board.js",
    "situation-track.css",
    "situation-track.js",
    "results.js",
    "agent-track.css",
    "agent-track.js",
    "hero-background.css",
)
ACTIVE_ASSET_DIRS = ("agent", "hero", "vendor")
SHARED_FAVICONS = ("favicon.png", "favicon-transparent.png")


def _validate_email(address: str) -> str:
    address = (address or "").strip()
    if not re.fullmatch(r"[a-zA-Z0-9_+-]+(?:\.[a-zA-Z0-9_+-]+)*@(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}", address):
        return ""
    domain = address.split("@")[1].lower()
    if any(
        domain == d or domain.endswith("." + d)
        for d in ("example.com", "example.org", "example.net", "invalid", "test", "example", "localhost")
    ):
        return ""
    return address


def _clean_output(out_dir: Path) -> None:
    """Clear output directory while preserving .git metadata if it's already a Pages git repo."""
    if not out_dir.exists():
        out_dir.mkdir(parents=True, exist_ok=True)
        return
    for entry in out_dir.iterdir():
        if entry.name == ".git":
            continue
        if entry.is_dir():
            shutil.rmtree(entry)
        else:
            entry.unlink()


def _inject_html_attrs(html: str, site_root: str) -> str:
    return re.sub(
        r"<html\b([^>]*)>",
        rf'<html\1 data-site-root="{site_root}" data-static-site="1">',
        html,
        count=1,
    )


def _rewrite_html_paths(html: str, prefix: str) -> str:
    """Rewrite root-absolute HTML URLs to relative paths based on page depth prefix."""
    html = _inject_html_attrs(html, prefix)
    # Mark explicit home links so portal-transition.js keeps smooth top-glow transitions
    html = html.replace('href="/"', f'href="{prefix}" data-home-link')
    # Track links -> trailing-slash directories so GitHub Pages serves index.html cleanly
    html = html.replace('href="/tracks/situation"', f'href="{prefix}tracks/situation/"')
    html = html.replace('href="/tracks/situation/results"', f'href="{prefix}tracks/situation/results/"')
    html = html.replace('href="/tracks/strategy/"', f'href="{prefix}tracks/strategy/"')
    html = html.replace('href="/tracks/strategy"', f'href="{prefix}tracks/strategy/"')
    html = html.replace('href="/tracks/opponent"', f'href="{prefix}tracks/opponent/"')
    # Static / assets / api prefixes inside href= and src=
    for attr in ("href", "src"):
        html = html.replace(f'{attr}="/assets/', f'{attr}="{prefix}assets/')
        html = html.replace(f'{attr}="/static/', f'{attr}="{prefix}static/')
        html = html.replace(f'{attr}="/api/', f'{attr}="{prefix}api/')
    return html


def _copy_and_rewrite_css(src: Path, dst: Path, old_prefix: str, new_prefix: str) -> None:
    text = src.read_text(encoding="utf-8")
    text = text.replace(f'url("{old_prefix}', f'url("{new_prefix}')
    text = text.replace(f"url('{old_prefix}", f"url('{new_prefix}")
    text = text.replace(f"url({old_prefix}", f"url({new_prefix}")
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(text, encoding="utf-8")


def build_static_site(
    out_dir: Path,
    email: str = "",
    include_downloads: bool = True,
    cname: str = "",
    preserve_results: bool = False,
) -> dict:
    out_dir = out_dir.resolve()
    preserved_results_text: str | None = None
    existing_results = out_dir / "api" / "public" / "results.json"
    if preserve_results and existing_results.is_file():
        try:
            existing_data = json.loads(existing_results.read_text(encoding="utf-8"))
            rows = existing_data.get("results") if isinstance(existing_data, dict) else None
            if isinstance(rows, list) and rows and not all(str(r.get("id", "")).startswith("demo-") for r in rows):
                preserved_results_text = existing_results.read_text(encoding="utf-8")
        except Exception:
            preserved_results_text = None
    _clean_output(out_dir)

    # 0. Disable GitHub Pages Jekyll processing
    (out_dir / ".nojekyll").write_text("", encoding="utf-8")
    if cname.strip():
        (out_dir / "CNAME").write_text(cname.strip() + "\n", encoding="utf-8")

    # 1. Portal Home (depth 0 -> "./")
    index_html = (PUBLIC_WEB / "index.html").read_text(encoding="utf-8")
    (out_dir / "index.html").write_text(_rewrite_html_paths(index_html, "./"), encoding="utf-8")

    # 2. Situation Track (depth 2 -> "../../", plus /results alias at depth 3 -> "../../../")
    verified_email = _validate_email(email or os.getenv("WARGAME_SUBMISSION_EMAIL", ""))
    sit_raw = (PUBLIC_WEB / "situation.html").read_text(encoding="utf-8")
    sit_raw = sit_raw.replace('data-recipient=""', f'data-recipient="{verified_email}"')
    sit_dir = out_dir / "tracks" / "situation"
    sit_dir.mkdir(parents=True, exist_ok=True)
    (sit_dir / "index.html").write_text(_rewrite_html_paths(sit_raw, "../../"), encoding="utf-8")
    sit_res_dir = sit_dir / "results"
    sit_res_dir.mkdir(parents=True, exist_ok=True)
    (sit_res_dir / "index.html").write_text(_rewrite_html_paths(sit_raw, "../../../"), encoding="utf-8")

    # 3. Opponent Track (depth 2 -> "../../")
    opp_raw = (PUBLIC_WEB / "opponent.html").read_text(encoding="utf-8")
    opp_dir = out_dir / "tracks" / "opponent"
    opp_dir.mkdir(parents=True, exist_ok=True)
    (opp_dir / "index.html").write_text(_rewrite_html_paths(opp_raw, "../../"), encoding="utf-8")

    # 4. Strategy Track (depth 2 -> "../../"; preserves relative assets/ & downloads/)
    strat_src = PUBLIC_WEB / "strategy"
    strat_dst = out_dir / "tracks" / "strategy"
    shutil.copytree(strat_src, strat_dst, dirs_exist_ok=True)
    strat_html = (strat_src / "index.html").read_text(encoding="utf-8")
    if 'rel="icon"' not in strat_html:
        strat_html = strat_html.replace("</head>", '  <link rel="icon" href="/assets/favicon-transparent.png">\n</head>', 1)
    (strat_dst / "index.html").write_text(_rewrite_html_paths(strat_html, "../../"), encoding="utf-8")

    # 5. Whitelisted /static files (5 shared public files only — no admin files)
    static_dst = out_dir / "static"
    static_dst.mkdir(parents=True, exist_ok=True)
    for name in PUBLIC_STATIC_FILES:
        src = WEB_DIR / name
        dst = static_dst / name
        if name == "style.css":
            _copy_and_rewrite_css(src, dst, "/static/", "./")
        else:
            shutil.copy2(src, dst)

    # 6. Active /assets files & subdirectories (skips obsolete 45 MB MP4 & unused posters)
    assets_dst = out_dir / "assets"
    assets_dst.mkdir(parents=True, exist_ok=True)
    for name in ACTIVE_ASSET_FILES:
        src = PUBLIC_WEB / name
        if not src.exists():
            continue
        dst = assets_dst / name
        if src.suffix == ".css":
            _copy_and_rewrite_css(src, dst, "/assets/", "./")
        else:
            shutil.copy2(src, dst)
    for dirname in ACTIVE_ASSET_DIRS:
        src_dir = PUBLIC_WEB / dirname
        if src_dir.is_dir():
            shutil.copytree(src_dir, assets_dst / dirname, dirs_exist_ok=True)
    for fav in SHARED_FAVICONS:
        src_fav = WEB_DIR / fav
        if src_fav.exists():
            shutil.copy2(src_fav, assets_dst / fav)
    # Provide a crisp root favicon.ico so browsers never log a 404 on pages without an explicit icon link
    fav_src = WEB_DIR / "favicon-transparent.png"
    if fav_src.exists():
        try:
            from PIL import Image
            Image.open(fav_src).resize((64, 64), Image.Resampling.LANCZOS).save(out_dir / "favicon.ico", format="ICO")
        except Exception:
            shutil.copy2(fav_src, out_dir / "favicon.ico")

    # 7. Export published leaderboard results JSON
    pub_api_dir = out_dir / "api" / "public"
    pub_api_dir.mkdir(parents=True, exist_ok=True)
    if preserved_results_text is not None:
        (pub_api_dir / "results.json").write_text(preserved_results_text, encoding="utf-8")
        results_payload = json.loads(preserved_results_text)
    else:
        results_payload = {"results": read_website_results()}
        (pub_api_dir / "results.json").write_text(
            json.dumps(results_payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    # 8. Pre-generate downloadable bundles & participant guide
    if include_downloads:
        (pub_api_dir / "sample-questions.zip").write_bytes(app_main._public_sample_zip())
        guide_src = REPO_DIR / "submission" / "docs" / "participant_guide_zh.md"
        if guide_src.exists():
            shutil.copy2(guide_src, pub_api_dir / "participant-guide.md")

        pkg_api_dir = out_dir / "api" / "agent-packages"
        pkg_api_dir.mkdir(parents=True, exist_ok=True)
        (pkg_api_dir / "developer-kit.zip").write_bytes(agent_packages.developer_kit())
        (pkg_api_dir / "template.zip").write_bytes(agent_packages.download_bundle("template"))
        (pkg_api_dir / "rules.zip").write_bytes(agent_packages.download_bundle("rules"))

    # Compute summary stats
    files = [p for p in out_dir.rglob("*") if p.is_file() and ".git" not in p.parts]
    total_bytes = sum(p.stat().st_size for p in files)
    largest = sorted(files, key=lambda p: p.stat().st_size, reverse=True)[:8]
    return {
        "out_dir": str(out_dir),
        "file_count": len(files),
        "total_mb": round(total_bytes / (1024 * 1024), 2),
        "results_count": len(results_payload["results"]),
        "email_configured": bool(verified_email),
        "largest": [(str(p.relative_to(out_dir)).replace("\\", "/"), round(p.stat().st_size / (1024 * 1024), 2)) for p in largest],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Export static site for GitHub Pages / static hosting.")
    parser.add_argument(
        "--out",
        default=r"D:\Antigravity\wargame-eval-pages",
        help="Output directory (preserves existing .git directory).",
    )
    parser.add_argument("--email", default="", help="Verified submission email to embed into situation track.")
    parser.add_argument("--cname", default="", help="Optional custom domain for GitHub Pages CNAME file.")
    parser.add_argument("--skip-downloads", action="store_true", help="Skip generating ZIP download bundles.")
    parser.add_argument(
        "--preserve-results",
        action="store_true",
        help="Keep existing non-demo api/public/results.json in --out (used by CI when data/published/ is absent).",
    )
    args = parser.parse_args()

    summary = build_static_site(
        Path(args.out),
        email=args.email,
        include_downloads=not args.skip_downloads,
        cname=args.cname,
        preserve_results=args.preserve_results,
    )
    print(f"Static site built -> {summary['out_dir']}")
    print(f"Files: {summary['file_count']} | Total: {summary['total_mb']} MB | Results: {summary['results_count']} | Email: {summary['email_configured']}")
    print("Largest files:")
    for rel, mb in summary["largest"]:
        print(f"  {mb:6.2f} MB  {rel}")


if __name__ == "__main__":
    main()
