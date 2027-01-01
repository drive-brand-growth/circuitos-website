"""The two Scholar migrations and the one statement that files an inbound reply, on a real Postgres.

    python3 -m pytest checks/test_scholar_sql.py

It makes a throwaway database server in a temporary folder, with no network address, runs the files in db/migrations in
order, and removes all of it afterwards. Without a local Postgres 16 the whole file is skipped. Nothing here touches a
real database, and none is set up today. The same file is in both site repos.
"""

import csv
import io
import json
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
BIN = Path("/usr/lib/postgresql/16/bin")

pytestmark = pytest.mark.skipif(not (BIN / "initdb").exists() or not shutil.which("psql"), reason="no local Postgres 16")

THREAD = "0b0e7f7e-3c1a-4d55-9f43-2d1c6a1e9b10"
HASH = "a" * 64


class Refused(Exception):
    """The database said no."""


class Database:
    def __init__(self, folder):
        self.folder = folder

    def command(self, login, *more):
        return ["psql", "-X", "-h", str(self.folder), "-U", login, "-d", "postgres", "-v", "ON_ERROR_STOP=1", *more]

    def run(self, sql, login="postgres"):
        """Runs plain SQL as this login and gives back the rows, each one a dict."""
        done = subprocess.run(self.command(login, "--csv", "-q"), input=sql, capture_output=True, text=True)
        if done.returncode:
            raise Refused(done.stderr.strip())
        return list(csv.DictReader(io.StringIO(done.stdout)))

    def one(self, sql, login="postgres"):
        return next(iter(self.run(sql, login)[0].values()))

    def start(self, sql, login="postgres"):
        """The same without waiting for it, for two people at once."""
        process = subprocess.Popen(self.command(login, "--csv", "-q"), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        process.stdin.write(sql)
        process.stdin.flush()
        return process


@pytest.fixture(scope="module")
def server():
    with tempfile.TemporaryDirectory(prefix="pg-") as folder:
        data = Path(folder, "data")
        subprocess.run([BIN / "initdb", "-D", data, "-U", "postgres", "--auth=trust", "-N"], check=True, capture_output=True)
        # -h '' means no network address at all: it is only reachable through a file in the folder
        options = f"-h '' -k {folder} -c fsync=off"
        subprocess.run([BIN / "pg_ctl", "-D", data, "-o", options, "-l", Path(folder, "log"), "-w", "start"], check=True, capture_output=True)
        try:
            yield Database(folder)
        finally:
            subprocess.run([BIN / "pg_ctl", "-D", data, "-m", "immediate", "stop"], capture_output=True)


@pytest.fixture
def db(server):
    """An empty database with both migrations, and one login for each role."""
    server.run("drop schema public cascade; create schema public; grant usage on schema public to public;")
    for name in ("001_scholar_telemetry.sql", "002_scholar_threads.sql"):
        server.run((ROOT / "db" / "migrations" / name).read_text())
    for login in ("site", "grader", "approver"):
        role = {"site": "scholar_runtime", "grader": "scholar_grader", "approver": "scholar_approver"}[login]
        server.run(
            f"do $$ begin if not exists (select 1 from pg_roles where rolname = '{login}') then create role {login} login; end if; "
            f"if exists (select 1 from pg_roles where rolname = '{role}') then grant {role} to {login}; end if; end $$;"
        )
    return server


def test_both_files_can_be_run_twice(db):
    for name in ("001_scholar_telemetry.sql", "002_scholar_threads.sql"):
        db.run((ROOT / "db" / "migrations" / name).read_text())


# ---------- M3: a proposal passes one gate at a time, and each step leaves a record ----------


@pytest.fixture
def proposal(db):
    db.run("insert into promotion_proposals (site, kind, target_key, proposal_text) values ('dbg', 'flow', 'method:chat', 'Review this flow.')", "site")
    return db


STEPS = [
    ("grader", "update promotion_proposals set dmn_grade = 'GOOD', status = 'gated'"),
    ("grader", "update promotion_proposals set adversary_grade = 'PASS', status = 'awaiting_human'"),
    ("approver", "update promotion_proposals set human_approved_by = 'Noel', status = 'approved'"),
    ("approver", "update promotion_proposals set status = 'promoted'"),
]
ALL_AT_ONCE = (
    "update promotion_proposals set dmn_grade = 'GOOD', adversary_grade = 'PASS', status = 'promoted', "
    "human_approved_by = 'Noel', human_approved_at = now()"
)


@pytest.mark.parametrize("login", ["postgres", "approver"])
def test_no_single_write_reaches_promoted(login, proposal):
    with pytest.raises(Refused):
        proposal.run(ALL_AT_ONCE, login)
    assert proposal.one("select status from promotion_proposals") == "draft"


def test_passes_the_gates_in_order_and_records_who_and_when(proposal):
    for login, step in STEPS:
        proposal.run(step, login)
    rows = proposal.run("select gate, from_status, to_status, result, login, at is not null as dated from promotion_steps order by id")
    assert [tuple(row.values()) for row in rows] == [
        ("dmn", "draft", "gated", "GOOD", "grader", "t"),
        ("adversary", "gated", "awaiting_human", "PASS", "grader", "t"),
        ("human", "awaiting_human", "approved", "approved", "approver", "t"),
        ("promote", "approved", "promoted", "promoted", "approver", "t"),
    ]
    assert proposal.one("select human_approved_at is not null from promotion_proposals") == "t"


@pytest.mark.parametrize("skipped", range(3))
def test_a_gate_cannot_be_skipped_by_anyone(skipped, proposal):
    for _, step in STEPS[:skipped]:
        proposal.run(step)
    for _, step in STEPS[skipped + 1 :]:
        with pytest.raises(Refused):
            proposal.run(step)
    assert proposal.one("select count(*) from promotion_steps") == str(skipped)


# What the checks on the table alone would let through: two gates in one write, or a step taken back.
SECOND_STEPS = [
    (0, "dmn_grade = 'GOOD', adversary_grade = 'PASS', status = 'awaiting_human'"),
    (0, "dmn_grade = 'GOOD'"),
    (0, "status = 'gated'"),
    (1, "dmn_grade = 'WATCH'"),
    (1, "adversary_grade = 'PASS', human_approved_by = 'Noel', status = 'approved'"),
    (1, "dmn_grade = null, status = 'draft'"),
    (2, "dmn_grade = 'WATCH', human_approved_by = 'Noel', status = 'approved'"),
    (2, "human_approved_by = 'Noel', status = 'promoted'"),
    (2, "human_approved_by = 'Noel'"),
    (2, "status = 'gated', adversary_grade = 'PENDING'"),
    (3, "human_approved_by = 'Someone else'"),
    (3, "human_approved_by = 'Someone else', status = 'promoted'"),
    (3, "status = 'awaiting_human', human_approved_by = null"),
    (4, "status = 'approved'"),
    (4, "status = 'rejected'"),
]


@pytest.mark.parametrize(("passed", "change"), SECOND_STEPS)
def test_one_write_is_one_step_and_no_step_is_taken_back(passed, change, proposal):
    for _, step in STEPS[:passed]:
        proposal.run(step)
    row = "select row(p.*)::text from promotion_proposals p"
    before = proposal.one(row)
    with pytest.raises(Refused):
        proposal.run(f"update promotion_proposals set {change}")
    assert proposal.one(row) == before
    assert proposal.one("select count(*) from promotion_steps") == str(passed)


def test_a_bad_grade_or_a_failed_gate_is_the_end(proposal):
    proposal.run("update promotion_proposals set dmn_grade = 'BAD', status = 'rejected'", "grader")
    for _, step in STEPS:
        with pytest.raises(Refused):
            proposal.run(step)
    proposal.run("insert into promotion_proposals (site, kind, target_key, proposal_text) values ('dbg', 'flow', 'b', 'Second.')", "site")
    proposal.run(STEPS[0][1] + " where target_key = 'b'", "grader")
    with pytest.raises(Refused):
        proposal.run("update promotion_proposals set adversary_grade = 'FAIL', status = 'awaiting_human' where target_key = 'b'", "grader")
    proposal.run("update promotion_proposals set adversary_grade = 'FAIL', status = 'rejected' where target_key = 'b'", "grader")
    assert proposal.one("select string_agg(result, ' ' order by id) from promotion_steps") == "BAD GOOD FAIL"


def test_each_role_can_do_its_own_step_and_no_other(proposal):
    for login in ("site", "approver"):
        with pytest.raises(Refused):
            proposal.run(STEPS[0][1], login)
    proposal.run(STEPS[0][1], "grader")
    proposal.run(STEPS[1][1], "grader")
    for login in ("site", "grader"):
        with pytest.raises(Refused):
            proposal.run(STEPS[2][1], login)
    with pytest.raises(Refused):
        proposal.run("update promotion_proposals set human_approved_by = 'telemetry', status = 'approved'", "approver")
    # the time is the clock of the database, never a date someone types in
    with pytest.raises(Refused):
        proposal.run("update promotion_proposals set human_approved_by = 'Noel', human_approved_at = '2020-01-01', status = 'approved'", "approver")
    proposal.run("update promotion_proposals set human_approved_by = 'Noel', human_approved_at = '2020-01-01', status = 'approved'")
    assert proposal.one("select human_approved_at > now() - interval '1 minute' from promotion_proposals") == "t"


def test_the_text_that_was_graded_is_the_text_that_is_promoted(proposal):
    proposal.run(STEPS[0][1], "grader")
    for change in ("proposal_text = 'Something else.'", "target_key = 'other'", "evidence = '{\"trials\": 9}'", "created_by = 'Noel'"):
        with pytest.raises(Refused):
            proposal.run(f"update promotion_proposals set {change}")


def test_nobody_writes_the_record_by_hand_and_a_proposal_starts_as_a_draft(proposal):
    for login in ("site", "grader", "approver"):
        for sql in ("insert into promotion_steps (proposal_id, from_status, to_status, gate, result, login) values (1, 'draft', 'gated', 'dmn', 'GOOD', 'x')", "delete from promotion_steps", "update promotion_steps set login = 'x'"):
            with pytest.raises(Refused):
                proposal.run(sql, login)
    with pytest.raises(Refused):
        proposal.run("insert into promotion_proposals (site, kind, target_key, proposal_text, dmn_grade, status) values ('dbg', 'flow', 'x', 'x', 'GOOD', 'gated')")


# ---------- M1: an inbound reply is filed as a whole, once ----------


@pytest.fixture(scope="module")
def statement():
    """The SQL text the site itself sends, read from the code."""
    script = "import('./lib/scholar/threads.ts').then((m) => console.log(JSON.stringify(m.COMMIT_INBOUND_SQL ?? null)))"
    done = subprocess.run(["node", "--import", "./tests/scholar/register.mjs", "-e", script], cwd=ROOT, capture_output=True, text=True, check=True)
    sql = json.loads(done.stdout)
    assert sql, "the store has no single statement that files an inbound reply"
    return sql


@pytest.fixture
def thread(db):
    db.run(f"insert into conversation_threads (thread_id, site, contact_email_hash, ghl_contact_id, topic) values ('{THREAD}', 'dbg', '{HASH}', 'contact-1', 'breaker')")
    return db


def filing(statement, event="b", read="open", status="open", topic="ground", summary="Visitor asked about Ground.", recipient="contact-1"):
    """One call as the site makes it: the statement and its values, sent apart from each other."""
    values = [event * 64, THREAD, read, status, topic, "method", summary, recipient, "Your question about Ground", "Body.", "{}", "", "standard"]
    quoted = " ".join("'" + value.replace("'", "''") + "'" for value in values)
    # an empty recipient or reply address is a null in the site, and psql can only bind text
    sql = statement.replace("$8", "nullif($8, '')").replace("$12", "nullif($12, '')")
    return f"{sql.rstrip().rstrip(';')} \\bind {quoted} \\g\n"


def rows(db):
    return [int(db.one(f"select count(*) from {table}")) for table in ("inbound_events", "thread_messages", "followup_drafts")]


def test_files_the_event_the_message_the_draft_and_the_thread_in_one_go(thread, statement):
    (answer,) = thread.run(filing(statement), "site")
    assert (answer["matched"], answer["claimed"], answer["status"]) == ("1", "1", "open")
    assert rows(thread) == [1, 1, 1]
    assert thread.one("select topic from conversation_threads") == "ground"
    assert thread.one("select recipient_ref || ' ' || status from followup_drafts") == "contact-1 draft"


def test_the_same_event_again_changes_nothing(thread, statement):
    thread.run(filing(statement), "site")
    (again,) = thread.run(filing(statement, topic="signal"), "site")
    assert (again["matched"], again["claimed"]) == ("1", "0")
    assert rows(thread) == [1, 1, 1]
    assert thread.one("select topic from conversation_threads") == "ground"


@pytest.mark.parametrize("fault", [{"summary": "x" * 501}, {"status": "nonsense"}])
def test_if_one_part_fails_none_of_it_is_stored_and_the_event_can_come_again(fault, thread, statement):
    with pytest.raises(Refused):
        thread.run(filing(statement, **fault), "site")
    assert rows(thread) == [0, 0, 0]
    thread.run(filing(statement), "site")
    assert rows(thread) == [1, 1, 1]


def test_without_a_recipient_there_is_no_draft(thread, statement):
    thread.run(filing(statement, recipient=""), "site")
    assert rows(thread) == [1, 1, 0]
    with pytest.raises(Refused):
        thread.run(f"insert into followup_drafts (thread_id, subject, body, thread_token, route) values ('{THREAD}', 's', 'b', '{THREAD}', 'standard')", "site")


def wait_for_lock(db):
    for _ in range(100):
        if db.one("select count(*) from pg_stat_activity where wait_event_type = 'Lock'") != "0":
            return
        time.sleep(0.05)
    pytest.fail("the second writer never had to wait")


@pytest.mark.parametrize("status", ["closed", "escalated"])
def test_a_person_who_closes_the_thread_at_the_same_moment_wins(status, thread, statement):
    person = thread.start(f"begin; update conversation_threads set status = '{status}';\n", "approver")
    for _ in range(100):
        if thread.one("select count(*) from pg_stat_activity where state = 'idle in transaction'") != "0":
            break
        time.sleep(0.05)
    site = thread.start(filing(statement), "site")
    site.stdin.close()
    wait_for_lock(thread)
    person.stdin.write("commit;\n")
    person.stdin.close()
    person.wait(timeout=10)
    answer = next(csv.DictReader(io.StringIO(site.stdout.read())))
    site.wait(timeout=10)
    # the site read "open", so nothing is filed. It reads the thread again and files the reply on what it finds.
    assert answer["matched"] == "0"
    assert rows(thread) == [0, 0, 0]
    assert thread.one("select status from conversation_threads") == status
    thread.run(filing(statement, read=status, status=status), "site")
    assert rows(thread) == [1, 1, 1]
    assert thread.one("select status from conversation_threads") == status


def test_two_deliveries_of_one_event_at_the_same_moment_are_filed_once(thread, statement):
    both = [thread.start(filing(statement), "site") for _ in range(2)]
    for process in both:
        process.stdin.close()
    claimed = sorted(next(csv.DictReader(io.StringIO(process.stdout.read())))["claimed"] for process in both)
    for process in both:
        process.wait(timeout=10)
    assert claimed == ["0", "1"]
    assert rows(thread) == [1, 1, 1]


def test_the_site_cannot_bind_a_contact_or_open_a_thread(thread):
    for sql in (
        "update conversation_threads set ghl_contact_id = 'contact-2'",
        "update conversation_threads set contact_verified = true",
        f"insert into conversation_threads (thread_id, site, contact_email_hash) values (gen_random_uuid(), 'dbg', '{HASH}')",
        "delete from inbound_events",
    ):
        with pytest.raises(Refused):
            thread.run(sql, "site")
    thread.run("update conversation_threads set ghl_contact_id = 'contact-2', contact_verified = true", "approver")
