"""Viewport sized proof and a collision check for /book.

Usage, from the repo root after npm run build:
  python3 checks/viewport_collision.py [--out DIR] [--plant]

For 390x844 and 360x740 it captures viewport sized screenshots at several scroll
positions and checks the bounding boxes of the text blocks and the cover in
document coordinates. Two blocks collide when their boxes overlap by more than
1 px in both directions and neither contains the other. Fixed and sticky
elements (the site header) are left out, because content scrolls under them.
--plant moves one closing paragraph over the title, in the browser only, to
prove the check catches a real overlap. Standard library only. The browser is
Playwright, found through PLAYWRIGHT_CORE or the default path below.
"""
import argparse
import contextlib
import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
PLAYWRIGHT = os.environ.get("PLAYWRIGHT_CORE", "/home/agent/cm-site-2026-11-17/tools/node_modules/playwright-core")
CHROME = os.environ.get(
    "CHROME_HEADLESS",
    "/home/agent/.cache/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-linux64/chrome-headless-shell",
)

STEPS = r"""
  const out = [];
  for (const { width, height } of args.sizes) {
    const context = await browser.newContext({
      viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const reply = await page.goto(args.base + '/book', { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (let top = 0; top < document.body.scrollHeight; top += innerHeight / 2) {
        scrollTo({ top, behavior: 'instant' });
        await new Promise((done) => setTimeout(done, 60));
      }
      scrollTo({ top: 0, behavior: 'instant' });
    });
    await page.waitForFunction(() => [...document.querySelectorAll('.reveal')].every((n) => getComputedStyle(n).opacity === '1'));
    if (args.plant) {
      await page.evaluate(() => {
        const h1 = document.querySelector('h1');
        const p = document.querySelector('#closing-title').closest('section').querySelector('p');
        p.style.position = 'absolute';
        const r = h1.getBoundingClientRect();
        p.style.top = (r.top + scrollY) + 'px';
        p.style.left = r.left + 'px';
      });
    }
    const check = await page.evaluate(() => {
      const fixed = (el) => {
        for (let n = el; n && n !== document.body; n = n.parentElement) {
          const pos = getComputedStyle(n).position;
          if (pos === 'fixed' || pos === 'sticky') return true;
        }
        return false;
      };
      const all = [...document.querySelectorAll('h1, h2, h3, p, li, img, a, button, dt, dd, blockquote')]
        .filter((el) => !fixed(el))
        .filter((el) => {
          const s = getComputedStyle(el);
          if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
          const r = el.getBoundingClientRect();
          return r.width > 1 && r.height > 1;
        })
        .filter((el) => el.tagName === 'IMG' || (el.textContent || '').trim().length > 0);
      const nodes = all.filter((el) => !all.some((other) => other !== el && other.contains(el) && other.tagName !== 'IMG'));
      const label = (el) => el.tagName.toLowerCase() + ': ' + ((el.tagName === 'IMG' ? el.getAttribute('alt') : el.textContent) || '').replace(/\s+/g, ' ').trim().slice(0, 50);
      const boxes = nodes.map((el) => {
        const r = el.getBoundingClientRect();
        return { el, top: r.top + scrollY, left: r.left + scrollX, right: r.right + scrollX, bottom: r.bottom + scrollY };
      });
      const collisions = [];
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (w > 1 && h > 1) collisions.push({ a: label(a.el), b: label(b.el), overlapPx: Math.round(w) + 'x' + Math.round(h) });
        }
      }
      return { blocks: boxes.length, collisions, pageHeight: document.documentElement.scrollHeight };
    });
    const shots = [];
    const step = Math.round(height * 0.8);
    const last = Math.max(0, check.pageHeight - height);
    const tops = [];
    for (let top = 0; top < last; top += step) tops.push(top);
    tops.push(last);
    for (let i = 0; i < tops.length; i++) {
      await page.evaluate((top) => scrollTo({ top, behavior: 'instant' }), tops[i]);
      await page.waitForTimeout(150);
      const actual = await page.evaluate(() => Math.round(scrollY));
      const file = args.out + '/book-' + width + 'x' + height + '-scroll' + String(i + 1).padStart(2, '0') + '.png';
      await page.screenshot({ path: file, fullPage: false });
      shots.push({ file: file.split('/').pop(), scrollY: actual });
    }
    out.push({ width, height, status: reply.status(), ...check, shots });
    await context.close();
  }
  return out;
"""


def browser(steps, args):
    program = (
        f"const {{ chromium }} = require({json.dumps(PLAYWRIGHT)});\n"
        "(async () => {\n"
        f"  const browser = await chromium.launch({{ executablePath: {json.dumps(CHROME)} }});\n"
        "  try {\n"
        f"    const result = await (async (browser, args) => {{ {steps} }})(browser, {json.dumps(args)});\n"
        "    process.stdout.write(JSON.stringify(result));\n"
        "  } finally { await browser.close(); }\n"
        "})().catch((error) => { console.error(error); process.exit(1); });\n"
    )
    done = subprocess.run(["node", "-"], input=program, capture_output=True, text=True, timeout=240)
    if done.returncode:
        raise RuntimeError(done.stderr)
    return json.loads(done.stdout)


@contextlib.contextmanager
def production_server():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    server = subprocess.Popen(
        ["node", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", str(port)],
        cwd=REPO, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True,
    )
    base = f"http://127.0.0.1:{port}"
    try:
        deadline = time.monotonic() + 30
        while True:
            if server.poll() is not None:
                raise RuntimeError(f"next start stopped with exit code {server.returncode}")
            try:
                with urllib.request.urlopen(base + "/book", timeout=5):
                    break
            except (urllib.error.URLError, ConnectionError, TimeoutError):
                if time.monotonic() > deadline:
                    raise RuntimeError("next start did not answer within 30 seconds")
                time.sleep(0.2)
        yield base
    finally:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(server.pid, signal.SIGTERM)
        server.wait(timeout=15)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=REPO / "docs/visual-proof/book/viewport")
    parser.add_argument("--plant", action="store_true")
    options = parser.parse_args()
    options.out.mkdir(parents=True, exist_ok=True)
    with production_server() as base:
        rows = browser(STEPS, {"base": base, "out": str(options.out.resolve()), "plant": options.plant,
                               "sizes": [{"width": 390, "height": 844}, {"width": 360, "height": 740}]})
    lines = ["Viewport proof and collision check for /book, local production build" + (" (PLANTED overlap)" if options.plant else "")]
    ok = True
    for row in rows:
        bad = row["collisions"]
        good = row["status"] == 200 and not bad
        ok = ok and good
        lines += ["", f"{row['width']}x{row['height']}: {'PASS' if good else 'FAIL'}",
                  f"  HTTP status: {row['status']}",
                  f"  text blocks and images checked: {row['blocks']}",
                  f"  colliding pairs: {len(bad)}"]
        lines += [f"    {c['a']}  <->  {c['b']}  overlap {c['overlapPx']}" for c in bad]
        lines.append(f"  page height: {row['pageHeight']} px")
        lines += [f"  {s['file']} at scrollY {s['scrollY']}" for s in row["shots"]]
    text = "\n".join(lines) + "\n"
    (options.out / ("collision-planted.txt" if options.plant else "collision-checks.txt")).write_text(text)
    print(text, end="")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
