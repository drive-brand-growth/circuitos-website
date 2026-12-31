"""Copy guard for /book, read from the rendered page.

Run `npm run build`, then from the repo root:

    python -m pytest checks/test_book_page.py

The checks start `next start` on a free local port. Set BOOK_BASE_URL to read a
server that is already running instead.

The approved words are written out here on purpose. They are not read from
content/book.yaml, so an edit there cannot approve itself.
"""
import contextlib
import hashlib
import os
import re
import signal
import socket
import subprocess
import time
import urllib.error
import urllib.request
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin

import pytest

ROOT = Path(__file__).resolve().parents[1]

TITLE = (
    "The Circuit Method: Making Revenue More Predictable with Bayesian Forecasts, "
    "Causal Tests, and Decision Rules"
)
AUTHOR = "Noel Pena"
FORTHCOMING = "Forthcoming 2027"
SIGNATURE = (
    "Where data science and revenue leadership meet. "
    "AI earns its place only by measured value."
)
INTRODUCTION = (
    "AI has been through seven decades of booms, busts and bold promises. "
    "The tools keep changing. "
    "The test doesn't: did it serve its purpose, and can you prove it?"
)
# The abstract, word for word. Its opening sentence is left out whole, because
# it uses a word that scripts/content-guard.mjs bans.
ABSTRACT = (
    "The Circuit Method presents a framework for making revenue more predictable by "
    "making revenue decisions inspectable, repeatable, and testable. "
    "It unites decision tables written in Decision Model and Notation (DMN), Bayesian "
    "inference, and causal modeling in five stages: Signal, Switch, Current, Breaker, and "
    "Ground. "
    "Through Prediction Before Reaction, leaders write the rules and record forecasts "
    "before acting, then score forecast accuracy and test outcomes with holdouts and "
    "controlled experiments. "
    "AI models draft the work, while rules and accountable people decide, within a modular "
    "architecture of defined deterministic code, flows, and triggers that is independent of "
    "any single model. "
    "People use emotional intelligence to decide what matters and measured knowledge to "
    "establish what happened, recording their judgments and reviewing their errors so that "
    "they advance alongside AI. "
    "The book states its assumptions and the limits of its evidence, and gives executives "
    "and boards a basis for reviewing where AI has demonstrated value."
)
CONTENTS = [
    "Part I. The Problem and the Instrument",
    "1 The Attribution Trap: Credit, Cause, and the Case for a Circuit",
    "2 EQ IQ AI: The Order of Intelligence",
    "3 Pipeline Autopsy and Signal Tracing: Reading Structure Before Intervening",
    "Part II. The Five Stages",
    "4 Signal: Naming What Arrived",
    "5 Switch: Written Rules and Honest Odds",
    "6 Current: The Agent Drafts",
    "7 Breaker: Gates, Approvals, and Receipt Governed Autonomy",
    "8 Ground: Receipts, Calibration, and Published Misses",
    "Part III. Taste, Cause, and Trajectory",
    "9 Taste as Data: The GOOD and BAD Golden Set",
    "10 Proving Cause: Holdouts, Controlled Before and After, and Experiments",
    "11 The Deal Trajectory Map: Momentum, Resistance, and the Signal Index",
    "Part IV. Autonomy at Scale",
    "12 Receipt Governed Autonomy: Transfer, Owner Load, and the Operator's Discipline",
    "12b Deterministic Agent Skill Certification: Capability, Authority, and the "
    "Credential That Can Be Revoked",
    "Back matter",
    "Mathematical and Experimental Appendix",
    "Operator Implementation Playbook",
    "Receipts Index (planned)",
    "Glossary of Circuit Vocabulary (planned)",
]
EDUCATION = (
    "MS, Digital Transformation (Data Analytics), University of Michigan Flint, expected 2027"
)
CLOSING_HEADING = "A campaign runs, and pipeline rises. Did that campaign cause the result?"
CLOSING = (
    "The Circuit Method helps leaders make revenue more predictable and check their results "
    "with evidence. "
    "Before acting, write the decision rules and record Bayesian forecasts. Afterward, score "
    "the forecasts and use causal tests to check what happened. "
    "Across five stages, from Signal to Ground, AI drafts the work. People write the rules "
    "using Decision Model and Notation (DMN), and they remain accountable for every decision."
)
LABELS = ["About the book", "Introduction", "Contents", "About the author"]

# The approved cover, as served. A new cover needs a new value here on purpose.
COVER_SHA256 = "f5076d4732a1d831895a8c4680ce6954495434a74e1d12dfd0b75ade24af251a"

BANNED = {
    "claim to be first": r"\bthe first\b|\bfirst book\b",
    "old degree wording": r"\bgraduate work in\b",
    "job seeking": r"\bopen to (?:work|roles?|opportunities)\b|\bhire me\b|\bseeking\b"
    r"|\b(?:job|role) search\b|\brecruiters?\b|\br[eé]sum[eé]\b",
    "job title": r"\bVP\b|\bvice president\b|\bsales operations\b",
    "pay": r"[$€£]\s?\d|\b\d+k\b|\bsalar(?:y|ies)\b|\bcompensation\b|\bbase pay\b",
    "reads as published": r"\bauthor, the circuit method\b|\bavailable now\b|\bnow available\b"
    r"|\bout now\b",
    "sales": r"\bbuy\b|\b(?:pre[\s-]?)?order(?:s|ed|ing)?\b|\bpurchase\b|\bcheckout\b",
}
# The one approved use of a banned word: the title of chapter 2.
ALLOWED = "EQ IQ AI: The Order of Intelligence"


class Node:
    INLINE = {"a", "b", "em", "i", "span", "strong"}
    UNSEEN = {"script", "style", "template"}

    def __init__(self, tag, attrs=()):
        self.tag = tag
        self.attrs = {name: value or "" for name, value in attrs}
        self.children = []

    def walk(self):
        for child in self.children:
            if isinstance(child, Node):
                yield child
                yield from child.walk()

    def find(self, *tags):
        return [node for node in self.walk() if node.tag in tags]

    def _read(self):
        for child in self.children:
            if isinstance(child, str):
                yield child
            elif child.tag not in self.UNSEEN:
                edge = "" if child.tag in self.INLINE else " "
                yield edge
                yield from child._read()
                yield edge

    def text(self):
        return " ".join("".join(self._read()).split())


class Tree(HTMLParser):
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "wbr"}

    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.root = Node("root")
        self._open = [self.root]
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs)
        self._open[-1].children.append(node)
        if tag not in self.VOID:
            self._open.append(node)

    def handle_startendtag(self, tag, attrs):
        self._open[-1].children.append(Node(tag, attrs))

    def handle_endtag(self, tag):
        for depth in range(len(self._open) - 1, 0, -1):
            if self._open[depth].tag == tag:
                del self._open[depth:]
                return

    def handle_data(self, data):
        self._open[-1].children.append(data)


def get(url):
    try:
        with urllib.request.urlopen(url, timeout=15) as reply:
            return reply.status, reply.headers, reply.read()
    except urllib.error.HTTPError as reply:
        return reply.code, reply.headers, reply.read()


class Page:
    """A fetched page. Reading its content requires a 200, so a 404 page cannot pass a check."""

    def __init__(self, url):
        self.url = url
        self.status, _, body = get(url)
        self._root = Tree(body.decode("utf-8")).root

    @property
    def root(self):
        assert self.status == 200, f"GET {self.url} returned {self.status}"
        return self._root

    def one(self, tag):
        found = self.root.find(tag)
        assert len(found) == 1, f"expected one <{tag}>, found {len(found)}"
        return found[0]

    def section(self, heading):
        for section in self.one("main").find("section"):
            if [title.text() for title in section.find("h1", "h2")] == [heading]:
                return section
        raise AssertionError(f"no section is headed {heading!r}")

    def everything_said(self):
        """Visible text, plus what only a search engine or a screen reader gets."""
        said = [self.root.text()]
        for node in self.root.walk():
            said += [node.attrs[name] for name in ("alt", "aria-label", "content") if name in node.attrs]
            if node.attrs.get("type") == "application/ld+json":
                said += node.children
        return "\n".join(said)


@pytest.fixture(scope="session")
def base_url():
    given = os.environ.get("BOOK_BASE_URL")
    if given:
        yield given.rstrip("/")
        return
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    server = subprocess.Popen(
        ["node", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", str(port)],
        cwd=ROOT,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    base = f"http://127.0.0.1:{port}"
    try:
        deadline = time.monotonic() + 30
        while True:
            if server.poll() is not None:
                pytest.fail("next start stopped early. Run `npm run build` first.")
            try:
                get(base + "/")
                break
            except (urllib.error.URLError, OSError):
                if time.monotonic() > deadline:
                    pytest.fail("next start did not answer within 30 seconds.")
                time.sleep(0.2)
        yield base
    finally:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(server.pid, signal.SIGTERM)
        server.wait(timeout=15)


@pytest.fixture(scope="session")
def book(base_url):
    return Page(base_url + "/book")


def test_page_answers_200(book):
    assert book.status == 200


def test_heading_and_page_title_are_the_full_title(book):
    assert book.one("h1").text() == TITLE
    assert [title.text() for title in book.one("head").find("title")] == [TITLE]


def test_main_heading_has_no_dmn_acronym(book):
    assert not re.search(r"\bDMN\b", book.one("h1").text(), re.I)


def test_hero_names_the_author_and_says_forthcoming(book):
    hero = book.section(TITLE).text()
    assert AUTHOR in hero
    assert FORTHCOMING in hero


def test_signature_line_word_for_word(book):
    assert SIGNATURE in book.one("main").text()


def test_introduction_framing_word_for_word(book):
    assert INTRODUCTION in book.one("main").text()


def test_about_the_book_is_the_abstract_word_for_word(book):
    assert ABSTRACT in book.section("About the book").text()


def test_contents_list_every_part_and_chapter_in_order(book):
    assert book.section("Contents").text() == " ".join(["Contents", *CONTENTS])


def test_about_the_author_is_only_the_education_line(book):
    assert book.section("About the author").text() == f"About the author {AUTHOR} {EDUCATION}"


def test_closing_block_is_the_back_cover_text(book):
    assert book.section(CLOSING_HEADING).text() == f"{CLOSING_HEADING} {CLOSING}"


def test_main_holds_only_approved_copy(book):
    left = book.one("main").text()
    approved = [
        TITLE, AUTHOR, FORTHCOMING, SIGNATURE, INTRODUCTION, ABSTRACT, *CONTENTS, EDUCATION,
        CLOSING_HEADING, CLOSING, *LABELS,
    ]
    for piece in sorted(approved, key=len, reverse=True):
        left = left.replace(piece, " ")
    assert not left.split(), f"copy that is not on the approved list: {' '.join(left.split())!r}"


@pytest.mark.parametrize("pattern", BANNED.values(), ids=BANNED.keys())
def test_banned_language_is_absent(book, pattern):
    hits = re.findall(pattern, book.everything_said().replace(ALLOWED, ""), re.I)
    assert not hits


def test_no_employer_name_or_other_guarded_word(book):
    """Employer names stay out of this file. The content guard already lists them."""
    guard = (ROOT / "scripts" / "content-guard.mjs").read_text(encoding="utf-8")
    rules = re.findall(r'name: "([^"]+)",\s+test: \(line\) => /(.+?)/(i?)\.test\(line\)', guard)
    assert len(rules) == guard.count("test: (line) =>") > 0, "the content guard changed shape"
    said = book.everything_said()
    broken = [name for name, rule, flag in rules if re.search(rule, said, re.I if flag else 0)]
    assert not broken


def test_cover_image_loads_and_is_the_approved_cover(book, base_url):
    covers = book.one("main").find("img")
    assert len(covers) == 1
    cover = covers[0].attrs
    status, headers, body = get(urljoin(base_url, cover["src"]))
    assert status == 200
    assert headers["Content-Type"].startswith("image/")
    assert hashlib.sha256(body).hexdigest() == COVER_SHA256
    assert (cover["width"], cover["height"]) == ("1200", "1800")
    assert TITLE in cover["alt"] and AUTHOR in cover["alt"]


def test_nothing_to_buy_and_nothing_to_fill_in(book):
    assert not book.root.find("form", "input", "textarea", "select")
    outside = [
        link.attrs.get("href", "")
        for link in book.one("main").find("a")
        if not link.attrs.get("href", "").startswith(("/", "#", "mailto:"))
    ]
    assert not outside


def test_contact_is_the_existing_site_address(book):
    site = (ROOT / "content" / "site.yaml").read_text(encoding="utf-8")
    address = re.search(r"^contactEmail: (\S+)$", site, re.M).group(1)
    written_to = {
        link.attrs["href"] for link in book.root.find("a") if link.attrs.get("href", "").startswith("mailto:")
    }
    assert written_to == {f"mailto:{address}"}


def test_home_page_card_links_here_with_approved_copy(book, base_url):
    assert book.status == 200
    links = Page(base_url + "/").one("main").find("a")
    cards = [link.text() for link in links if link.attrs.get("href") == "/book"]
    assert cards == [f"{FORTHCOMING} The book {TITLE}, by {AUTHOR}."]


def test_footer_links_here(book):
    assert "/book" in [link.attrs.get("href") for link in book.one("footer").find("a")]


def test_sitemap_lists_the_page(base_url):
    status, _, body = get(base_url + "/sitemap.xml")
    assert status == 200
    assert b"<loc>https://thecircuitmethod.com/book</loc>" in body
