"""Search, share, and llms.txt checks for /book, read from the running site.

Run `npm run build`, then from the repo root:

    python -m pytest checks/test_book_seo_llms.py

The approved words come from test_book_page.py, which holds them apart from
content/book.yaml, so an edit there cannot approve itself. The data shape is
checked first. The overflow checks drive the browser used by viewport_collision.py.
"""
import contextlib
import json
import os
import re
import subprocess
from hashlib import sha256
from urllib.parse import urlsplit

import pytest

import book_overflow
from test_book_page import (
    ABSTRACT, AUTHOR, CONTENTS, COVER_SHA256, FORTHCOMING, ROOT, SIGNATURE, TITLE, Page, Tree, base_url, get,
)

SITE = "https://thecircuitmethod.com"
URL = f"{SITE}/book"
COVER = f"{SITE}/book/circuit-method-cover-1200x1800.webp"
COVER_ALT = f"Front cover of {TITLE}, by {AUTHOR}. {FORTHCOMING}."
DESCRIPTION = f"{AUTHOR}. {FORTHCOMING}. {SIGNATURE}"
SUMMARY = ABSTRACT[: ABSTRACT.index(" Through Prediction Before Reaction")]

CONTENT_KEYS = [
    "title", "author", "forthcoming", "signature", "introduction", "about", "parts", "backMatter",
    "aboutAuthor", "closing", "cover",
]
BOOK_SHAPE = {
    "@context": str, "@type": str, "@id": str, "name": str, "author": dict, "description": str,
    "creativeWorkStatus": str, "inLanguage": str, "image": str, "url": str, "mainEntityOfPage": str,
}

# Renders the real app/book/page.tsx and lib/seo.ts with the given book content.
# Only the page frame, the image, and the content reader are stand-ins.
RENDER_BOOK_PAGE = r"""
const fs = require('fs'), path = require('path'), Module = require('module');
const load = Module.createRequire(process.cwd() + '/package.json');
const ts = load('typescript'), React = load('react');
const book = JSON.parse(process.env.BOOK_JSON);
const frame = ({ children }) => React.createElement('main', null, children);
const standIns = {
  '@/components/PageShell': { __esModule: true, default: frame },
  '@/components/ui/Callout': { __esModule: true, default: frame },
  '@/lib/content': { getBook: async () => book },
  'next/image': { __esModule: true, default: () => null },
};
const original = Module._load;
Module._load = (name, ...rest) =>
  standIns[name] || original(name.startsWith('@/') ? path.resolve(name.slice(2)) : name, ...rest);
for (const kind of ['.ts', '.tsx']) {
  Module._extensions[kind] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, file);
}
load('./app/book/page.tsx').default().then((page) => {
  process.stdout.write(load('react-dom/server').renderToStaticMarkup(page));
}).catch((error) => { console.error(error); process.exit(1); });
"""


@pytest.fixture(scope="module")
def page(base_url):
    return Page(base_url + "/book")


@pytest.fixture(scope="module")
def book_ld(page):
    blocks = [
        json.loads("".join(node.children))
        for node in page.root.find("script")
        if node.attrs.get("type") == "application/ld+json"
    ]
    books = [block for block in blocks if block.get("@type") == "Book"]
    assert len(books) == 1, f"expected one Book block, found {len(books)}"
    return books[0]


@pytest.fixture(scope="module")
def llms(base_url):
    status, _, body = get(base_url + "/llms.txt")
    assert status == 200
    return body.decode("utf-8")


@pytest.fixture(scope="module")
def llms_book(llms):
    found = re.findall(r"^## Book\n(.*?)(?=^## |\Z)", llms, re.M | re.S)
    assert len(found) == 1, f"expected one Book section, found {len(found)}"
    return found[0].strip()


@pytest.fixture(scope="module")
def measured(base_url):
    return {f"{row['width']}x{row['height']}": row for row in book_overflow.measure(base_url)}


# Data shape first.

def test_shape_of_the_approved_content_file():
    """A new field, such as an ISBN or a price, needs approval and a change here."""
    source = (ROOT / "content" / "book.yaml").read_text(encoding="utf-8")
    assert re.findall(r"^(\w+):", source, re.M) == CONTENT_KEYS


def test_shape_of_the_book_json_ld(book_ld):
    """Exact keys, so no date, ISBN, publisher, offer, or rating can slip in."""
    assert {key: type(value) for key, value in book_ld.items()} == BOOK_SHAPE
    assert set(book_ld["author"]) == {"@type", "name"}


# Book JSON-LD and page metadata.

def test_book_json_ld_states_only_approved_facts(book_ld):
    assert book_ld == {
        "@context": "https://schema.org",
        "@type": "Book",
        "@id": f"{URL}#book",
        "name": TITLE,
        "author": {"@type": "Person", "name": AUTHOR},
        "description": ABSTRACT,
        "creativeWorkStatus": FORTHCOMING,
        "inLanguage": "en",
        "image": COVER,
        "url": URL,
        "mainEntityOfPage": URL,
    }


def test_book_json_ld_matches_what_a_reader_sees(page, book_ld):
    seen = page.one("main").text()
    for claim in (book_ld["name"], book_ld["author"]["name"], book_ld["description"], book_ld["creativeWorkStatus"]):
        assert claim in seen
    assert page.one("html").attrs["lang"] == book_ld["inLanguage"]


def test_book_json_ld_cannot_close_its_own_script_element():
    """The real page, given content that tries to break out of the script."""
    hostile = "Before </script><script>alert(1)</script> <!-- & after"
    book = {
        "title": f"{TITLE} {hostile}", "author": AUTHOR, "forthcoming": FORTHCOMING, "signature": SIGNATURE,
        "introduction": "", "about": [hostile], "parts": [], "backMatter": [], "aboutAuthor": "",
        "closing": {"heading": "", "paragraphs": []},
        "cover": {"src": urlsplit(COVER).path, "width": 1200, "height": 1800, "alt": COVER_ALT},
    }
    done = subprocess.run(
        ["node", "-"], input=RENDER_BOOK_PAGE, cwd=ROOT, env={**os.environ, "BOOK_JSON": json.dumps(book)},
        capture_output=True, text=True, timeout=60,
    )
    assert done.returncode == 0, done.stderr
    scripts = Tree(done.stdout).root.find("script")
    assert [node.attrs for node in scripts] == [{"type": "application/ld+json"}]
    raw = "".join(scripts[0].children)
    assert "<" not in raw
    assert r"\u003c/script>" in raw
    block = json.loads(raw)
    assert block["@type"] == "Book"
    assert block["name"] == book["title"]
    assert block["description"] == hostile


def test_canonical_is_the_book_page(page):
    assert [n.attrs["href"] for n in page.root.find("link") if n.attrs.get("rel") == "canonical"] == [URL]


def test_share_metadata_is_complete_and_exact(page):
    tags = [(n.attrs.get("property") or n.attrs.get("name"), n.attrs.get("content")) for n in page.root.find("meta")]
    share = [(name, value) for name, value in tags if name and name.startswith(("og:", "book:", "twitter:"))]
    assert sorted(share) == sorted({
        "og:type": "book",
        "og:title": TITLE,
        "og:description": DESCRIPTION,
        "og:url": URL,
        "og:site_name": "The Circuit Method™",
        "og:locale": "en_US",
        "og:image": COVER,
        "og:image:type": "image/webp",
        "og:image:width": "1200",
        "og:image:height": "1800",
        "og:image:alt": COVER_ALT,
        "twitter:card": "summary",
        "twitter:title": TITLE,
        "twitter:description": DESCRIPTION,
        "twitter:image": COVER,
        "twitter:image:alt": COVER_ALT,
    }.items())
    assert [value for name, value in tags if name == "description"] == [DESCRIPTION]
    assert [value for name, value in tags if name == "author"] == [AUTHOR]


def test_share_image_is_served_and_is_the_approved_cover(base_url, book_ld):
    status, headers, body = get(base_url + urlsplit(book_ld["image"]).path)
    assert status == 200
    assert headers["Content-Type"] == "image/webp"
    assert sha256(body).hexdigest() == COVER_SHA256


# llms.txt and the sitemap.

def test_llms_txt_book_section_is_only_approved_facts(llms_book):
    assert llms_book.splitlines() == [
        f"Title: {TITLE}",
        f"Author: {AUTHOR}",
        f"Status: {FORTHCOMING}",
        f"Page: {URL}",
        "",
        SIGNATURE,
        "",
        SUMMARY,
    ]


def test_llms_txt_page_list_links_to_the_book_once(llms):
    assert llms.splitlines().count(f"- Book: {URL}") == 1


def test_llms_txt_uses_no_dash_as_punctuation(llms):
    """A hyphen inside a word is fine. So is the list marker that starts a line."""
    prose = re.sub(r"^- ", "", llms, flags=re.M)
    assert not re.findall(r".*(?:[‒-―]|(?<!\w)-|-(?!\w)).*", prose)


def test_sitemap_lists_the_book_once(base_url):
    status, _, body = get(base_url + "/sitemap.xml")
    assert status == 200
    assert body.decode("utf-8").count(f"<loc>{URL}</loc>") == 1


# Words that must never appear.

@pytest.mark.parametrize("path", ["/book", "/llms.txt", "/sitemap.xml"])
def test_no_employer_name_or_other_guarded_word_in_the_raw_response(base_url, path):
    """Employer names stay out of this file. The content guard already lists them."""
    guard = (ROOT / "scripts" / "content-guard.mjs").read_text(encoding="utf-8")
    rules = re.findall(r'name: "([^"]+)",\s+test: \(line\) => /(.+?)/(i?)\.test\(line\)', guard)
    assert len(rules) == guard.count("test: (line) =>") > 0, "the content guard changed shape"
    status, _, body = get(base_url + path)
    assert status == 200
    raw = body.decode("utf-8")
    assert not [name for name, rule, flag in rules if re.search(rule, raw, re.I if flag else 0)]


# Layout and links, in a browser.

@pytest.mark.parametrize("size", ["1440x900", "390x844", "360x740"])
def test_book_page_has_no_horizontal_overflow(measured, size):
    row = measured[size]
    assert row["status"] == 200
    assert row["page"]["elementsMeasured"] > len(CONTENTS)
    assert (row["page"]["overflowPx"], row["page"]["widest"]) == (0, None)
    if size != "1440x900":
        assert row["menu"], "the menu button is missing"
        assert (row["menu"]["overflowPx"], row["menu"]["widest"]) == (0, None)


@pytest.mark.parametrize("place", ["main", "footer"])
@pytest.mark.parametrize("size", ["1440x900", "390x844", "360x740"])
def test_home_page_links_open_the_book(measured, size, place):
    link = measured[size]["links"][place]
    assert link["count"] == 1
    assert link["heading"] == TITLE
    assert link["overflowPx"] == 0


@pytest.mark.parametrize("size", ["1440x900", "390x844", "360x740"])
def test_pages_call_no_outside_host(measured, size):
    assert measured[size]["externalRequestsBlocked"] == []


@pytest.mark.parametrize("without_menu, code", [
    ([], 0),
    (["390x844"], 1),
    (["360x740"], 1),
    (["390x844", "360x740"], 1),
])
def test_standalone_overflow_check_fails_without_the_mobile_menu(monkeypatch, tmp_path, without_menu, code):
    """Runs main() on made up measurements. 1440x900 never has a menu button, and that is fine."""
    clean = {"overflowPx": 0, "widest": None, "elementsMeasured": 1}
    rows = [
        {**size, "status": 200, "page": clean, "links": {"main": clean, "footer": clean},
         "menu": None if name == "1440x900" or name in without_menu else clean}
        for size in book_overflow.SIZES
        for name in [f"{size['width']}x{size['height']}"]
    ]
    monkeypatch.setattr(book_overflow, "production_server", lambda: contextlib.nullcontext("http://unused"))
    monkeypatch.setattr(book_overflow, "measure", lambda base, out=None: rows)
    monkeypatch.setattr("sys.argv", ["book_overflow.py", "--out", str(tmp_path)])
    with pytest.raises(SystemExit) as stop:
        book_overflow.main()
    assert stop.value.code == code
