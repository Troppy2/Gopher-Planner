"""Source-integrity checks for shipped program files. These do not validate academic truth by self-comparison:
each file is traced back to the official snapshot it was mapped from."""
import csv
import json
import re
from pathlib import Path

import pytest

DATA = Path(__file__).resolve().parents[1] / "data"
PROGRAMS = DATA / "programs"
SNAPSHOT = DATA / "catalog-exports" / "programs.2026-11-22.csv"


@pytest.fixture(scope="module")
def snapshot():
    csv.field_size_limit(100_000_000)
    with SNAPSHOT.open(encoding="utf-8-sig", newline="") as source:
        return {row["program_id"]: row for row in csv.DictReader(source)}


@pytest.fixture(scope="module")
def shipped():
    from app.services.programs import _index, clear_program_cache

    clear_program_cache()
    return list(_index(PROGRAMS).values())


def test_every_undergraduate_major_in_the_snapshot_has_one_valid_versioned_file(shipped, snapshot):
    majors = {pid for pid, row in snapshot.items() if row["career"] == "Undergraduate" and row["program_type"] == "Major"}
    assert {program["officialProgramId"] for program in shipped} == majors
    assert len(shipped) == len(majors)
    graduate = {pid for pid, row in snapshot.items() if row["career"] != "Undergraduate"}
    assert not graduate & {program["officialProgramId"] for program in shipped}


def test_shipped_versions_and_totals_match_their_official_revision(shipped, snapshot):
    for program in shipped:
        row = snapshot[program["officialProgramId"]]
        assert program["totalCredits"] == float(row["degree_credits_min"])
        assert program["sources"]["program"]["url"] == row["source_url"]
        assert row["revision_id"] in program["sources"]["program"]["section"]
        year, month = int(row["effective_start_date"][:4]), int(row["effective_start_date"][5:7])
        assert program["catalogTerm"] == f"{'Spring' if month <= 5 else 'Fall'} {year}"


def test_every_referenced_course_has_sourced_title_and_credits(shipped):
    from app.services.metadata import coverage_gaps

    for program in shipped:
        assert coverage_gaps(program, catalog_codes=set()) == [], program["name"]
        for record in program["courseMetadata"].values():
            assert program["sources"][record["sourceRef"]]["url"].startswith("https://umtc.catalog.prod.coursedog.com/courses/")


def native_rule_ids(row):
    found = set()

    def walk(value):
        if isinstance(value, dict):
            if "id" in value:
                found.add(value["id"])
            for child in value.values():
                walk(child)
        elif isinstance(value, list):
            for child in value:
                walk(child)

    walk(json.loads(row["requirements_json"]))
    return found


def test_computer_science_fall_2026_traces_every_rule_to_the_official_revision_or_reviewed_overlay(shipped, snapshot):
    program = next(item for item in shipped if item["name"] == "Computer Science B.S.")
    row = snapshot["019627107"]
    assert (program["catalogTerm"], program["totalCredits"], row["revision_id"]) == ("Fall 2026", 120, "019627107-2026-09-08")
    assert program["officialName"] == "Computer Science B.S. Comp.Sc."
    native = native_rule_ids(row)
    overlay = json.loads((Path(__file__).resolve().parents[1] / "scripts" / "program_overlays" / "019627107.json").read_text(encoding="utf-8"))
    overlay_ids = set()

    def collect(node):
        overlay_ids.add(node["id"])
        for child in node.get("children", []):
            collect(child)

    for rule in overlay["replaceRules"].values():
        collect(rule)

    def check(node):
        identity = node["id"]
        base = identity.split("-", 1)[1].split("-")[0] if identity.startswith(("r-", "g-")) else None
        assert identity in overlay_ids or base in native or identity.startswith(("g-notes-", "r-notes-")), identity
        for child in node.get("children", []):
            check(child)

    for group in program["groups"]:
        check(group)
        check(group["rule"])
        assert group.get("gradePolicy", {}).get("sourceRef") in {None, "cs-guide"}
    labels = {group["label"] for group in program["groups"]}
    assert {"Mathematics Core", "Computer Science Introductory Core", "Science Requirements", "Computer Science Core",
            "Technical Electives & Upper Division Math-Oriented Requirement",
            "Upper Division Writing Intensive within the major"} <= labels
    assert [adjustment["whenAnySatisfied"] for adjustment in program["adjustments"]] == [["r-8gCeXIfT", "r-ED4mbHRX"]]


def test_computer_science_requires_the_sourced_elective_total_and_csci_subminimum(shipped):
    from app.services.requirements import evaluate_program

    program = next(item for item in shipped if item["name"] == "Computer Science B.S.")
    electives = [{"code": code, "grade": "A", "status": "done", "credits": 4, "term": "Fall 2025"}
                 for code in ("CSCI 5521", "CSCI 5523", "MATH 4242")]
    result = {item["id"]: item for item in evaluate_program(program, electives)["requirementProgress"]}
    total = result["cs-technical-total"]["completedEvidence"]
    assert (total["requiredCredits"], total["matchedCredits"]) == (23, 12)
    assert result["cs-technical-total"]["completedStatus"] == "unsatisfied"
    assert result["cs-math-oriented"]["completedStatus"] == "satisfied"


def test_every_shipped_program_flattens_into_requirements_with_options(shipped):
    from app.services.program_graph import requirement_slots

    for program in shipped:
        # Some programs (individualized studies) have only advisor notes and no fixed courses.
        assert all(slot["options"] for slot in requirement_slots(program)), program["id"]
    cs = next(program for program in shipped
              if program["id"] == "computer-science-bs" and program["catalogTerm"] == "Fall 2026")
    labels = {slot["label"]: slot for slot in requirement_slots(cs)}
    assert labels["Calculus I"]["kind"] == "choice"
    assert labels["Introduction to Operating Systems"]["options"] == ["CSCI 4061"]
    assert labels["Upper Division Writing Intensive within the major"]["constraints"][0]["minCourses"] == 1
    technical = next(slot for label, slot in labels.items() if label and label.startswith("Technical Electives"))
    assert [(c["summary"], c["cap"]) for c in technical["constraints"][1:]] == [
        ("11 credits must be CSCI", False),
        ("1 course from Upper Division Math-Oriented", False),
        ("At most 2 GDES and PDES courses", True),
    ]


def test_overlay_flags_match_the_official_writing_intensive_text(shipped, snapshot):
    """Every upper division writing intensive section whose official text lets its courses count toward other
    requirements is an overlay group, and no other group is (guards against data rebuilt without the flag)."""
    from scripts.build_programs import overlays_other_requirements, plain

    for program in shipped:
        sections = json.loads(snapshot[program["officialProgramId"]]["requirements_json"]) or {}
        expected = sorted(plain(item.get("name") or "") for item in sections.get("requisitesSimple") or []
                          if overlays_other_requirements(plain(item.get("name") or ""), item))
        assert sorted(group["label"] for group in program["groups"] if group.get("overlay")) == expected, program["id"]
    assert sum(1 for program in shipped for group in program["groups"] if group.get("overlay")) == 144


def everything_done(program):
    from app.services.metadata import referenced_codes

    return [{"code": code, "credits": float(program["courseMetadata"][code]["minimumCredits"]), "status": "done",
             "grade": "A", "term": "Fall 2025"} for code in sorted(referenced_codes(program))]


def test_overlay_groups_neither_depend_on_nor_take_from_the_other_groups(shipped):
    """Real-data invariants: an overlay group's result is the same with or without the rest of the program,
    and removing it changes no other group's result."""
    import copy
    from app.services.requirements import evaluate_program

    for program in (item for item in shipped if any(group.get("overlay") for group in item["groups"])):
        courses = everything_done(program)
        status = {row["id"]: row for row in evaluate_program(program, courses)["requirementProgress"]}
        overlay_ids = {group["id"] for group in program["groups"] if group.get("overlay")}
        alone = copy.deepcopy(program)
        alone["groups"] = [group for group in alone["groups"] if group["id"] in overlay_ids]
        alone["adjustments"] = []
        if not program["adjustments"]:  # adjustments can be triggered by groups removed here
            for row in evaluate_program(alone, courses)["requirementProgress"]:
                assert row == status[row["id"]], (program["id"], row["label"])
        without = copy.deepcopy(program)
        without["groups"] = [group for group in without["groups"] if group["id"] not in overlay_ids]
        for row in evaluate_program(without, courses)["requirementProgress"]:
            assert row == status[row["id"]], (program["id"], row["label"])
        for identity in overlay_ids:
            assert status[identity]["completedStatus"] != "unsatisfied", (program["id"], status[identity]["label"])


@pytest.mark.parametrize("name", ["statistical-science-bs", "mechanical-engineering-bme", "computer-science-bs"])
def test_generated_plans_no_longer_report_the_writing_intensive_requirement_short(shipped, name):
    """Regression: these majors' writing intensive course is also a core course, and the group came out
    unsatisfied ("Short") even when the generated plan contained it."""
    from app.services.metadata import resolve_course
    from app.services.planning.generate import generate_plan
    from app.services.requirements import evaluate_program

    program = next(item for item in shipped if item["id"] == name)
    metadata = {code: resolve_course(code, program, None) for code in program["courseMetadata"]}
    terms = [f"{season} {year}" for year in range(2027, 2031) for season in ("Spring", "Fall")]
    result = generate_plan(program, coursework=[], metadata=metadata, terms=terms, credit_load=16, base_credits=0, status="ok")
    attempts = [{"code": item["code"], "credits": float(metadata[item["code"]]["minimumCredits"]), "status": "plan",
                 "grade": None, "term": item["term"]} for item in result["placements"]]
    progress = {row["id"]: row for row in evaluate_program(program, attempts)["requirementProgress"]}
    for group in program["groups"]:
        if group.get("overlay"):
            assert progress[group["id"]]["projectedStatus"] in {"satisfied", "needs_review"}, group["label"]


def writing_group(program):
    return next(group for group in program["groups"] if re.search(r"writing[\s-]+intensive", group["label"], re.I))


def writing_status(program, *codes, status="done"):
    from app.services.requirements import evaluate_program

    courses = [{"code": code, "credits": 4.0, "status": status, "grade": "A" if status == "done" else None,
                "term": "Fall 2025"} for code in codes]
    row = next(row for row in evaluate_program(program, courses)["requirementProgress"] if row["id"] == writing_group(program)["id"])
    return row["completedStatus"] if status == "done" else row["projectedStatus"]


def test_every_writing_requirement_the_official_text_requires_has_a_lower_bound(shipped):
    """Regression: 116 majors stored the list as "at most 1 course", so the requirement read as met with no
    writing course at all. Only Art B.F.A. (no such text) and the individually designed major (free text) remain."""
    from scripts.build_programs import flatten

    unbounded = []
    for program in shipped:
        for group in program["groups"]:
            if not re.search(r"writing[\s-]+intensive", group["label"], re.I):
                continue
            nodes = flatten(group["rule"], [])
            if not any(node.get("minCourses") or node["type"] in {"course", "credits"} for node in nodes):
                unbounded.append(program["id"])
    assert sorted(unbounded) == ["art-bfa", "individually-designed-interdepartmental-ba"]


@pytest.mark.parametrize("name", ["computer-science-ba", "computer-science-bs", "statistical-science-bs"])
def test_a_student_with_no_writing_intensive_course_is_short(shipped, name):
    """Issue reproduction: only CSCI 1133 and MATH 1271. CS B.A. used to report the requirement satisfied."""
    program = next(item for item in shipped if item["id"] == name)
    assert writing_status(program, "CSCI 1133", "MATH 1271") == "unsatisfied"
    assert writing_status(program) == "unsatisfied"


@pytest.mark.parametrize("name,code", [("computer-science-ba", "CSCI 3081W"),    # also the Capstone
                                       ("computer-science-ba", "CSCI 4511W"),    # also a major elective
                                       ("computer-science-bs", "CSCI 3081W"),
                                       ("statistical-science-bs", "STAT 4893W")])  # also the Capstone
def test_a_listed_writing_course_counts_even_when_another_requirement_uses_it(shipped, name, code):
    program = next(item for item in shipped if item["id"] == name)
    for status in ("done", "plan"):
        assert writing_status(program, code, status=status) in {"satisfied", "needs_review"}, (name, code, status)


def test_a_writing_course_from_elsewhere_in_the_major_is_review_not_short(shipped):
    """CS B.A. lists MATH 3283W in another requirement but not in its writing list: whether it counts is for APAS."""
    program = next(item for item in shipped if item["id"] == "computer-science-ba")
    assert writing_status(program, "MATH 3283W") == "needs_review"
    assert "MATH 3283W" in json.dumps(writing_group(program)["rule"])


def test_only_machine_mapped_majors_get_review_branches_for_writing_courses_elsewhere(shipped):
    with_branch = sorted(program["id"] for program in shipped
                         if writing_group_or_none(program) and "-elsewhere" in json.dumps(writing_group_or_none(program)["rule"]))
    assert with_branch == ["african-american-and-african-studies-ba", "anthropology-bs", "computer-science-ba", "english-ba",
                           "environmental-geosciences-ba", "geoengineering-bgeoe", "geography-bs"]


def writing_group_or_none(program):
    return next((group for group in program["groups"] if re.search(r"writing[\s-]+intensive", group["label"], re.I)), None)
