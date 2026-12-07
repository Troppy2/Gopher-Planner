"""Program prerequisite graph for the flow chart: GET /programs/<id>/graph."""
import copy
import json
from pathlib import Path

import pytest

FIXTURES = Path(__file__).parent / "fixtures" / "programs"


def graph(client, program_id="rich-synthetic", **params):
    return client.get(f"/api/v1/programs/{program_id}/graph", query_string=params)


def test_graph_requires_authentication(client, program_files):
    assert graph(client).status_code == 401


def test_graph_lists_every_referenced_course_once(client, make_user, login_as, program_files):
    login_as(make_user())
    response = graph(client)
    assert response.status_code == 200
    codes = [node["code"] for node in response.json["nodes"]]
    assert codes == ["MATH 1001", "MATH 3001", "TEST 1001", "TEST 1002", "TEST 1003",
                     "TEST 3001", "TEST 3002", "TEST 3003", "TEST 3900", "TEST 3901"]
    assert response.json["program"] == {"id": "rich-synthetic", "name": "Rich Synthetic B.S.",
                                        "catalogTerm": "Fall 2026", "reviewed": False}


def test_graph_edges_follow_prerequisites_and_mark_alternatives(client, make_user, login_as, program_files):
    login_as(make_user())
    edges = graph(client).json["edges"]
    assert edges == [
        {"source": "MATH 1001", "target": "MATH 3001", "alternative": False, "concurrent": False},
        {"source": "TEST 1001", "target": "TEST 1002", "alternative": False, "concurrent": False},
        {"source": "TEST 1002", "target": "TEST 3001", "alternative": False, "concurrent": False},
        {"source": "TEST 1002", "target": "TEST 3002", "alternative": True, "concurrent": False},
        {"source": "TEST 1003", "target": "TEST 3002", "alternative": True, "concurrent": False},
    ]


def test_graph_nodes_carry_groups_and_prerequisite_state(client, make_user, login_as, program_files):
    login_as(make_user())
    nodes = {node["code"]: node for node in graph(client).json["nodes"]}
    assert [group["id"] for group in nodes["TEST 1001"]["groups"]] == ["core"]
    assert nodes["TEST 1002"]["prerequisiteState"] == "tree"
    assert nodes["TEST 1001"]["prerequisiteState"] == "verified_none"
    # Missing prerequisite metadata is reported as unknown, never as "no prerequisites".
    assert nodes["TEST 3003"]["prerequisiteState"] == "unknown"
    assert "course_metadata_unavailable" in nodes["TEST 3003"]["metadataWarnings"]
    assert "prerequisites_require_review" in nodes["TEST 3900"]["metadataWarnings"]
    assert nodes["TEST 1002"]["title"]
    assert nodes["TEST 1002"]["metadataSource"] == "program"


def test_unknown_program_is_404(client, make_user, login_as, program_files):
    login_as(make_user())
    response = graph(client, "not-a-program")
    assert response.status_code == 404
    assert response.json["code"] == "unknown_program"


def test_unknown_catalog_term_is_404(client, make_user, login_as, program_files):
    login_as(make_user())
    response = graph(client, catalogTerm="Fall 2030")
    assert response.status_code == 404
    assert response.json["code"] == "catalog_term_unavailable"


@pytest.fixture
def custom_programs(tmp_path, monkeypatch):
    """Copy the rich fixture into a temporary directory so a test can add versions or edges."""
    from app.services import programs

    def write(*variants):
        for variant in variants:
            (tmp_path / f"{variant['id']}--{variant['catalogTerm'].lower().replace(' ', '-')}.json").write_text(
                json.dumps(variant), encoding="utf-8")
        monkeypatch.setenv("PROGRAM_DATA_PATH", str(tmp_path))
        programs.clear_program_cache()

    yield write, json.loads((FIXTURES / "rich-synthetic--fall-2026.json").read_text(encoding="utf-8"))
    programs.clear_program_cache()


def test_two_versions_require_a_catalog_term(client, make_user, login_as, custom_programs):
    write, base = custom_programs
    later = copy.deepcopy(base)
    later["catalogTerm"] = "Fall 2027"
    for record in later["courseMetadata"].values():
        if isinstance(record, dict) and "catalogTerm" in record:
            record["catalogTerm"] = "Fall 2027"
    for mapping in later.get("catalogCompatibility", []):
        mapping["catalogTerm"] = "Fall 2027"
    write(base, later)
    login_as(make_user())
    response = graph(client)
    assert response.status_code == 400
    assert response.json["code"] == "catalog_term_required"
    assert graph(client, catalogTerm="Fall 2027").json["program"]["catalogTerm"] == "Fall 2027"


def test_prerequisites_outside_the_program_are_listed_not_linked(client, make_user, login_as, custom_programs):
    write, base = custom_programs
    base["courseMetadata"]["TEST 1001"]["prerequisites"] = {
        "expression": {"type": "course", "course_code": "PREP 0999"}, "sourceRef": "synthetic"}
    write(base)
    login_as(make_user())
    body = graph(client).json
    node = next(node for node in body["nodes"] if node["code"] == "TEST 1001")
    assert node["outsidePrerequisites"] == ["PREP 0999"]
    assert all("PREP 0999" not in (edge["source"], edge["target"]) for edge in body["edges"])
    assert "PREP 0999" not in [node["code"] for node in body["nodes"]]


def test_program_listing_includes_the_graph_id(client, make_user, login_as, program_files):
    login_as(make_user())
    listed = {item["name"]: item["id"] for item in client.get("/api/v1/programs").json["programs"]}
    assert listed["Rich Synthetic B.S."] == "rich-synthetic"


def test_graph_lists_requirements_as_courses_and_choices(client, make_user, login_as, program_files):
    login_as(make_user())
    slots = graph(client).json["requirements"]
    assert [(slot["groupId"], slot["kind"], slot["options"]) for slot in slots] == [
        ("core", "course", ["TEST 1001"]),
        ("core", "course", ["TEST 1002"]),
        ("core", "course", ["TEST 1003"]),
        ("math", "course", ["MATH 1001"]),
        ("electives", "choice", ["TEST 3001", "TEST 3002", "TEST 3003", "MATH 3001", "TEST 3900", "TEST 3901"]),
    ]
    electives = slots[-1]
    assert electives["label"] == "Synthetic electives"
    assert [{k: v for k, v in c.items() if k not in ("summary", "cap")} for c in electives["constraints"]] == [
        {"type": "credits", "courseSet": "electives", "minCredits": 9},
        {"type": "credits", "courseSet": "test-upper", "minCredits": 6},
        {"type": "count", "courseSet": "math-electives", "minCourses": 1},
        {"type": "count", "courseSet": "capped", "maxCourses": 1},
    ]
    assert [(c["summary"], c["cap"]) for c in electives["constraints"][1:]] == [
        ("6 credits from a list of 5 courses", False),
        ("1 course from MATH 3001", False),
        ("At most 1 course from TEST 3900, TEST 3901", True),
    ]
    # Review notes are not requirements a student schedules.
    assert all(slot["groupId"] != "libed" for slot in slots)


def test_every_alternative_route_is_listed_and_tagged(client, make_user, login_as, program_files):
    """The chart draws the route the student is on, so it needs every route, not only the first."""
    login_as(make_user())
    slots = {slot["options"][0]: slot for slot in graph(client).json["requirements"] if slot["groupId"] == "core"}
    assert slots["TEST 1001"]["alternatives"] == {"requirement": "Synthetic core", "shown": "Sequence A",
                                                  "others": ["Substitution route"]}
    assert slots["TEST 1001"]["routes"] == [{"group": "intro-options", "route": 0, "preferred": True}]
    assert slots["TEST 1002"]["routes"] == slots["TEST 1001"]["routes"]
    assert slots["TEST 1003"]["alternatives"] == {"requirement": "Synthetic core", "shown": "Substitution route",
                                                  "others": ["Sequence A"]}
    assert slots["TEST 1003"]["routes"] == [{"group": "intro-options", "route": 1, "preferred": False}]
    # Requirements outside any choice of routes carry no route path.
    assert all("routes" not in slot for slot in graph(client).json["requirements"] if slot["groupId"] != "core")


def test_a_preferred_route_is_marked_over_the_first(client, make_user, login_as, custom_programs):
    write, base = custom_programs
    base["groups"][0]["rule"]["children"][1]["preferred"] = True
    write(base)
    login_as(make_user())
    slots = {slot["options"][0]: slot for slot in graph(client).json["requirements"] if slot["groupId"] == "core"}
    assert slots["TEST 1003"]["routes"][0]["preferred"] is True
    assert slots["TEST 1001"]["routes"][0]["preferred"] is False
    assert slots["TEST 1003"]["alternatives"]["others"] == ["Sequence A"]


def test_any_of_single_courses_is_one_choice(client, make_user, login_as, custom_programs):
    write, base = custom_programs
    base["groups"][1]["rule"] = {"id": "calc-any", "type": "any", "label": "Calculus", "sourceRef": "synthetic",
                                 "children": [{"id": "c1", "type": "course", "code": "MATH 1001", "sourceRef": "synthetic"},
                                              {"id": "c2", "type": "course", "code": "MATH 3001", "sourceRef": "synthetic"}]}
    write(base)
    login_as(make_user())
    slot = next(slot for slot in graph(client).json["requirements"] if slot["groupId"] == "math")
    assert (slot["label"], slot["kind"], slot["options"]) == ("Calculus", "choice", ["MATH 1001", "MATH 3001"])
    assert slot["constraints"] == [{"type": "count", "minCourses": 1, "maxCourses": 1}]


def test_any_of_course_lists_is_one_choice_marked_any(client, make_user, login_as, custom_programs):
    write, base = custom_programs
    base["courseSets"]["route-a"] = {"codes": ["MATH 1001"], "sourceRef": "synthetic"}
    base["courseSets"]["route-b"] = {"codes": ["MATH 3001", "TEST 1001"], "sourceRef": "synthetic"}
    base["groups"][1]["rule"] = {"id": "lin-any", "type": "any", "label": "Linear Algebra", "sourceRef": "synthetic",
                                 "children": [
                                     {"id": "o1", "type": "credits", "courseSet": "route-a", "minCredits": 4,
                                      "sourceRef": "synthetic", "label": "Option 1"},
                                     {"id": "o2", "type": "credits", "courseSet": "route-b", "minCredits": 8,
                                      "sourceRef": "synthetic", "label": "Option 2"}]}
    write(base)
    login_as(make_user())
    slot = next(slot for slot in graph(client).json["requirements"] if slot["groupId"] == "math")
    assert (slot["kind"], slot["match"]) == ("choice", "any")
    assert [c["summary"] for c in slot["constraints"]] == ["4 credits from MATH 1001", "8 credits from MATH 3001, TEST 1001"]


def test_all_of_course_lists_is_not_marked_any(client, make_user, login_as, program_files):
    login_as(make_user())
    assert all("match" not in slot for slot in graph(client).json["requirements"])


def test_totals_beside_structural_rules_are_not_extra_slots(client, make_user, login_as, custom_programs):
    write, base = custom_programs
    # A total lists every course of its siblings (here MATH 1001 and more), so it only sums them up.
    base["courseSets"]["math-total"] = {"codes": ["MATH 1001", "MATH 3001"], "sourceRef": "synthetic"}
    base["groups"][1]["rule"]["children"].append(
        {"id": "math-total", "type": "credits", "courseSet": "math-total", "minCredits": 4, "sourceRef": "synthetic"})
    # A cap is a limit, not a requirement.
    base["groups"][1]["rule"]["children"].append(
        {"id": "math-cap", "type": "count", "courseSet": "math-electives", "maxCourses": 1, "sourceRef": "synthetic"})
    write(base)
    login_as(make_user())
    math = [slot for slot in graph(client).json["requirements"] if slot["groupId"] == "math"]
    assert [slot["options"] for slot in math] == [["MATH 1001"]]


def test_a_list_requirement_beside_structural_rules_is_kept(client, make_user, login_as, custom_programs):
    """Statistics BS Foundation Courses: "Calculus" (credits from a list) sits beside the structural
    "Linear Algebra" choice and covers none of its courses, so it is a requirement, not a total."""
    write, base = custom_programs
    base["groups"][1]["rule"]["children"] = [
        {"id": "calculus", "type": "credits", "courseSet": "math-electives", "minCredits": 4, "label": "Calculus",
         "sourceRef": "synthetic"},
        {"id": "lin-alg", "type": "any", "label": "Linear Algebra", "sourceRef": "synthetic", "children": [
            {"id": "la-1", "type": "course", "code": "MATH 1001", "sourceRef": "synthetic"},
            {"id": "la-2", "type": "all", "allowReuse": False, "label": "Sequence", "sourceRef": "synthetic", "children": [
                {"id": "la-2a", "type": "course", "code": "TEST 1001", "sourceRef": "synthetic"},
                {"id": "la-2b", "type": "course", "code": "TEST 1002", "sourceRef": "synthetic"}]}]},
    ]
    write(base)
    login_as(make_user())
    math = [slot for slot in graph(client).json["requirements"] if slot["groupId"] == "math"]
    assert [(slot["label"], slot["options"]) for slot in math][0] == ("Calculus", ["MATH 3001"])
    assert [slot["options"] for slot in math[1:]] == [["MATH 1001"], ["TEST 1001"], ["TEST 1002"]]


def test_concurrent_prerequisites_are_marked(client, make_user, login_as, custom_programs):
    write, base = custom_programs
    base["courseMetadata"]["TEST 1002"]["prerequisites"] = {"sourceRef": "synthetic", "expression": {
        "type": "all_of", "requirements": [
            {"type": "course", "course_code": "TEST 1001", "concurrent": True},
            {"type": "course", "course_code": "MATH 1001", "concurrent": True},
            {"type": "course", "course_code": "MATH 1001"}]}}
    write(base)
    login_as(make_user())
    edges = {(e["source"], e["target"]): e for e in graph(client).json["edges"]}
    assert edges[("TEST 1001", "TEST 1002")]["concurrent"] is True
    # Required first anywhere in the expression wins over a concurrent mention.
    assert edges[("MATH 1001", "TEST 1002")]["concurrent"] is False


def test_nodes_carry_the_full_prerequisite_tree(client, make_user, login_as, program_files):
    login_as(make_user())
    nodes = {node["code"]: node for node in graph(client).json["nodes"]}
    assert nodes["TEST 1002"]["prerequisites"]["type"] in ("course", "all_of", "any_of")
    assert nodes["TEST 3003"]["prerequisites"] is None


@pytest.mark.parametrize("rule, codes, expected", [
    ({"type": "credits", "minCredits": 11}, [f"CSCI {4000 + i}" for i in range(12)], ("11 credits must be CSCI", False)),
    ({"type": "count", "minCourses": 1, "label": "Upper Division Math-Oriented Requirement"},
     ["CSCI 4011", "MATH 4242", "STAT 5101", "MATH 5651"], ("1 course from Upper Division Math-Oriented", False)),
    ({"type": "credits", "minCredits": 2, "maxCredits": 4, "label": "Thesis Courses"}, ["ANSC 4999"], ("2 to 4 credits from ANSC 4999", False)),
    ({"type": "count", "maxCourses": 2, "label": "At most 2 GDES and PDES courses"}, ["GDES 1111", "PDES 2222"],
     ("At most 2 GDES and PDES courses", True)),
    ({"type": "credits", "minCredits": 1}, [f"X {i}" for i in range(5)], ("1 credit from a list of 5 courses", False)),
])
def test_constraint_summaries_are_generated_the_same_way_for_every_program(rule, codes, expected):
    from app.services.program_graph import constraint_summary
    summary = constraint_summary(rule, codes)
    assert (summary["summary"], summary["cap"]) == expected
