"""Horizontal overflow, links to /book, and screenshots, in a real browser.

Usage, from the repo root after npm run build:
  python3 checks/book_overflow.py [--out DIR]

The site sets overflow-x: clip on html and body, so scrollWidth alone can read as
clean while content is cut off at the edge. This also measures every element box
and every line of text against the viewport. Content inside its own clipping or
scrolling container is left out. Requests that leave this machine are blocked and
listed. Standard library only. The browser is the one viewport_collision.py uses.
Exits 1 on any overflow, or if the menu button is missing at a mobile width.
"""
import argparse
import json
import sys
from pathlib import Path

from viewport_collision import REPO, browser, production_server

SIZES = [{"width": 1440, "height": 900}, {"width": 390, "height": 844}, {"width": 360, "height": 740}]
MOBILE_BELOW = 768

STEPS = r"""
  const measure = (page, width) => page.evaluate((width) => {
    const clipped = (from) => {
      for (let n = from; n && n !== document.body; n = n.parentElement) {
        if (getComputedStyle(n).overflowX !== 'visible') return true;
      }
      return false;
    };
    let overflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - width;
    let widest = overflow > 0 ? 'document' : null;
    const look = (rect, el, from) => {
      if (rect.width <= 1 || rect.height <= 1) return;
      const past = Math.max(rect.right - width, -rect.left);
      if (past > overflow && past > 0.5 && !clipped(from)) {
        overflow = past;
        widest = el.tagName.toLowerCase() + ': ' + el.textContent.replace(/\s+/g, ' ').trim().slice(0, 60);
      }
    };
    let boxes = 0;
    for (const el of document.body.querySelectorAll('*')) { look(el.getBoundingClientRect(), el, el.parentElement); boxes++; }
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(texts.currentNode);
      const el = texts.currentNode.parentElement;
      for (const rect of range.getClientRects()) look(rect, el, el);
    }
    return { overflowPx: Math.ceil(Math.max(0, overflow)), widest, elementsMeasured: boxes };
  }, width);

  const out = [];
  for (const { width, height } of args.sizes) {
    const mobile = width < args.mobileBelow;
    const context = await browser.newContext({
      viewport: { width, height }, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce',
    });
    const blocked = [];
    await context.route((url) => url.origin !== args.base, (route) => {
      blocked.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    const row = { width, height };

    const reply = await page.goto(args.base + '/book', { waitUntil: 'networkidle' });
    row.status = reply.status();
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (let top = 0; top < document.body.scrollHeight; top += innerHeight / 2) {
        scrollTo({ top, behavior: 'instant' });
        await new Promise((done) => setTimeout(done, 60));
      }
      scrollTo({ top: 0, behavior: 'instant' });
    });
    row.page = await measure(page, width);
    if (args.out) {
      const name = 'book-' + width + 'x' + height;
      await page.screenshot({ path: args.out + '/' + name + '.png' });
      await page.screenshot({ path: args.out + '/' + name + '-full.png', fullPage: true });
      row.screenshots = [name + '.png', name + '-full.png'];
    }
    const menu = page.locator('button[aria-controls="mobile-menu"]');
    row.menu = null;
    if (await menu.isVisible()) {
      await menu.click();
      await page.locator('#mobile-menu').waitFor();
      row.menu = await measure(page, width);
    }

    row.links = {};
    for (const place of ['main', 'footer']) {
      await page.goto(args.base + '/', { waitUntil: 'networkidle' });
      const link = page.locator(place + ' a[href="/book"]');
      const count = await link.count();
      if (count !== 1) { row.links[place] = { count }; continue; }
      await link.click();
      await page.waitForURL(args.base + '/book');
      await page.locator('#book-title').waitFor();
      row.links[place] = { count, heading: (await page.locator('h1').innerText()).replace(/\s+/g, ' '), ...(await measure(page, width)) };
    }
    row.externalRequestsBlocked = blocked;
    out.push(row);
    await context.close();
  }
  return out;
"""


def measure(base, out=None):
    return browser(STEPS, {"base": base, "out": out and str(out.resolve()), "sizes": SIZES, "mobileBelow": MOBILE_BELOW})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=REPO / "docs/visual-proof/book-seo")
    options = parser.parse_args()
    options.out.mkdir(parents=True, exist_ok=True)
    with production_server() as base:
        rows = measure(base, options.out)
    report = json.dumps({"page": "/book", "source": "local production build", "sizes": rows}, indent=2) + "\n"
    (options.out / "overflow.json").write_text(report, encoding="utf-8")
    print(report, end="")
    measured = [m for row in rows for m in (row["page"], row["menu"], *row["links"].values()) if m]
    no_menu = [f"{row['width']}x{row['height']}" for row in rows if row["width"] < MOBILE_BELOW and row["menu"] is None]
    if no_menu:
        print(f"FAIL: the mobile menu button is missing at {', '.join(no_menu)}", file=sys.stderr)
    sys.exit(0 if not no_menu and all(m.get("overflowPx") == 0 for m in measured) else 1)


if __name__ == "__main__":
    main()
