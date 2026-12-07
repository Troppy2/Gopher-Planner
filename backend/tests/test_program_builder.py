"""Native catalog rules to v2 program files. Synthetic native records only; no network."""
import pytest

COURSES = {
    gid: {"course_group_id": gid, "revision_id": f"{gid}-2026-09-08", "code": code, "title": f"Title {code}",
          "credits_min": credits, "credits_max": credits, "typically_offered": offered, "prerequisite_text": prereq,
          "repeatable": "false", "effective_start_date": "2026-09-08", "effective_end_date": "",
          "source_url": f"https://umtc.catalog.prod.coursedog.com/courses/{gid}", "retrieved_at_utc": "2026-11-22T00:00:00Z"}
    for gid, code, credits, offered, prereq in [
        ("1", "TEST 1001", "4", "Every Fall & Spring", ""),
        ("2", "TEST 1002", "4", "Every Spring", "TEST 1001"),
        ("3", "TEST 1003", "3", "Periodic Fall", "TEST 1001 or TEST 1002"),
        ("4", "TEST 2001", "3", "", "[TEST 1001 or 1002] and TEST 1003"),
        ("5", "TEST 2002", "3", "Every Fall", "TEST 1001 or instr consent"),
        ("6", "TEST 2003", "", "Every Fall", ""),
    ]
}


def courses_rule(identity, groups, condition="completeVariableCoursesAndVariableCredits", **bounds):
    return {"condition": condition, "id": identity, "name": f"Rule {identity}",
            "value": {"condition": "courses", "id": f"v{identity}", "subSelections": [],
                      "values": [{"logic": logic, "value": ids} for logic, ids in groups]}, **bounds}


def native(rules, *, level="programRequirements", sections=None, notes=None, credits="120"):
    return {
        "program_id": "000001", "revision_id": "000001-2026-09-08", "name": "Synthetic Studies B.A.",
        "career": "Undergraduate", "program_type": "Major", "effective_start_date": "2026-09-08", "effective_end_date": "",
        "degree_credits_min": credits, "source_url": "https://umtc.catalog.prod.coursedog.com/programs/000001",
        "retrieved_at_utc": "2026-11-22T01:00:00+00:00",
        "requirements": {"requisitesSimple": sections or [
            {"id": "sec1", "name": "Major Requirements", "requirementLevel": level, "rules": rules}]},
        "requirement_levels": [{"key": "programRequirements", "notes": notes}] if notes else [],
    }


def build(record, overlay=None):
    from scripts.build_programs import build_program
    return build_program(record, COURSES, overlay=overlay)


def first_rule(program):
    return program["groups"][0]["rule"]


def test_builder_emits_a_valid_sourced_v2_program_with_term_from_the_revision_date():
    from app.schemas.programs import validate_program

    program = build(native([courses_rule("a", [("and", ["1"])], minCourses=1, minCredits=4)]))
    validate_program(program)
    assert (program["catalogTerm"], program["totalCredits"], program["name"]) == ("Fall 2026", 120, "Synthetic Studies B.A.")
    assert program["id"] == "synthetic-studies-ba"
    assert first_rule(program) == {"id": "r-a", "type": "course", "code": "TEST 1001", "sourceRef": "program", "label": "Rule a"}
    assert program["sources"]["program"]["url"] == "https://umtc.catalog.prod.coursedog.com/programs/000001"


@pytest.mark.parametrize("start,term", [("2026-09-08", "Fall 2026"), ("2027-01-19", "Spring 2027"), ("2027-09-07", "Fall 2027")])
def test_builder_maps_revision_start_dates_to_their_own_catalog_term(start, term):
    record = native([courses_rule("a", [("and", ["1"])])])
    record["effective_start_date"] = start
    assert build(record)["catalogTerm"] == term


def test_one_course_from_each_group_becomes_whole_sequence_with_credit_total():
    rule = first_rule(build(native([courses_rule("a", [("or", ["1", "2"]), ("and", ["3"])], minCourses=2, maxCourses=2, minCredits=7)])))
    assert rule["type"] == "all" and rule["allowReuse"] is True
    sequence, total = rule["children"]
    assert sequence["type"] == "all" and sequence["allowReuse"] is False
    assert [child["type"] for child in sequence["children"]] == ["any", "course"]
    assert (total["type"], total["minCredits"]) == ("credits", 7)


def test_pool_rule_keeps_credit_and_course_bounds_over_one_explicit_set():
    program = build(native([courses_rule("a", [("and", ["1"]), ("and", ["2"]), ("and", ["3"])], minCourses=1, maxCourses=1, minCredits=4)]))
    rule = first_rule(program)
    kinds = [(child["type"], child.get("minCredits"), child.get("minCourses"), child.get("maxCourses")) for child in rule["children"]]
    assert kinds == [("credits", 4, None, None), ("count", None, 1, None), ("count", None, None, 1)]
    assert program["courseSets"]["set-a"]["codes"] == ["TEST 1001", "TEST 1002", "TEST 1003"]


def test_all_and_groups_require_every_listed_course():
    rule = first_rule(build(native([courses_rule("a", [("and", ["1"]), ("and", ["2"])], condition="completedAllOf")])))
    assert rule["type"] == "all" and [child["code"] for child in rule["children"]] == ["TEST 1001", "TEST 1002"]


def test_nested_all_any_and_number_of_rules_preserve_alternatives():
    sub = [courses_rule(name, [("and", [gid])]) for name, gid in (("x", "1"), ("y", "2"), ("z", "3"))]
    program = build(native([{"condition": "allOf", "id": "outer", "name": "Outer", "subRules": [
        {"condition": "anyOf", "id": "choice", "name": "Choice", "subRules": sub[:2]},
        {"condition": "numberOf", "id": "two", "name": "Two of three", "number": 2, "subRules": sub}]}]))
    outer = first_rule(program)
    choice, two = outer["children"]
    assert choice["type"] == "any" and len(choice["children"]) == 2
    assert two["type"] == "any" and len(two["children"]) == 3
    assert all(branch["type"] == "all" and len(branch["children"]) == 2 for branch in two["children"])
    ids = []

    def walk(node):
        ids.append(node["id"])
        for child in node.get("children", []):
            walk(child)

    for group in program["groups"]:
        walk(group["rule"])
    assert len(ids) == len(set(ids))


def test_freeform_unknown_and_non_course_rules_become_review_instead_of_being_dropped():
    rules = [{"condition": "freeformText", "id": "f", "name": "Experience", "value": "Complete an international experience."},
             {"condition": "mystery", "id": "m", "name": "Mystery rule"},
             {"condition": "minimumCredits", "id": "attr", "name": "Attribute", "credits": 3,
              "value": {"condition": "courseAttributes", "values": []}}]
    rule = first_rule(build(native(rules)))
    assert [child["type"] for child in rule["children"]] == ["review", "review", "review"]
    assert "international experience" in rule["children"][0]["message"]


def test_unresolved_alternatives_remain_a_review_branch_and_unresolved_required_courses_review_the_rule():
    alternatives = first_rule(build(native([courses_rule("a", [("or", ["1", "missing"])], minCourses=1)])))
    assert alternatives["type"] == "any"
    assert [child["type"] for child in alternatives["children"]] == ["course", "review"]
    required = first_rule(build(native([courses_rule("b", [("and", ["1"]), ("and", ["missing"])], condition="completedAllOf")])))
    assert required["type"] == "review"


def test_courses_without_official_credits_are_never_given_guessed_metadata():
    program = build(native([courses_rule("a", [("or", ["1", "6"])], minCourses=1)]))
    assert "TEST 2003" not in program["courseMetadata"]
    assert [child["type"] for child in first_rule(program)["children"]] == ["course", "review"]


def test_supplemental_metadata_is_sourced_per_course_and_conservatively_parsed():
    program = build(native([courses_rule("a", [("and", [gid]) for gid in "12345"], minCourses=5)]))
    metadata = program["courseMetadata"]
    assert metadata["TEST 1001"]["prerequisites"] == {"expression": None, "sourceRef": "course-1"}
    assert metadata["TEST 1001"]["offered"] == ["Fall", "Spring"]
    assert metadata["TEST 1003"]["offered"] is None
    assert metadata["TEST 1002"]["prerequisites"]["expression"] == {"type": "course", "course_code": "TEST 1001"}
    assert metadata["TEST 2001"]["prerequisites"]["expression"] == {"type": "all_of", "requirements": [
        {"type": "any_of", "requirements": [{"type": "course", "course_code": "TEST 1001"}, {"type": "course", "course_code": "TEST 1002"}]},
        {"type": "course", "course_code": "TEST 1003"}]}
    assert metadata["TEST 2002"]["prerequisites"]["expression"] == {"type": "condition", "text": "TEST 1001 or instr consent"}
    assert program["sources"]["course-1"]["url"].endswith("/courses/1")


def test_prerequisite_parser_refuses_ambiguous_mixed_connectors():
    from scripts.build_programs import parse_prerequisites

    assert parse_prerequisites("TEST 1001 or TEST 1002 and TEST 1003") == {
        "type": "condition", "text": "TEST 1001 or TEST 1002 and TEST 1003"}
    assert parse_prerequisites("TEST 1001, TEST 1002") == {"type": "all_of", "requirements": [
        {"type": "course", "course_code": "TEST 1001"}, {"type": "course", "course_code": "TEST 1002"}]}


def test_sub_plans_and_section_notes_are_explicit_review_obligations():
    sections = [
        {"id": "sec1", "name": "Core", "requirementLevel": "programRequirements", "rules": [courses_rule("a", [("and", ["1"])])]},
        {"id": "sub", "name": "Track A", "requirementLevel": "programSubPlanRequirements", "rules": [courses_rule("b", [("and", ["2"])])]},
    ]
    program = build(native([], sections=sections, notes="<p>Complete the liberal education requirements.</p>"))
    labels = {group["label"]: group for group in program["groups"]}
    assert labels["Sub-plan requirements"]["rule"]["type"] == "review"
    assert "Track A" in labels["Sub-plan requirements"]["rule"]["message"]
    assert "liberal education" in labels["Additional program requirements"]["rule"]["message"]
    assert labels["Additional program requirements"]["category"] == "Liberal ed"


def test_programs_without_a_sourced_degree_total_are_skipped_with_a_reason():
    from scripts.build_programs import ProgramSkipped

    with pytest.raises(ProgramSkipped):
        build(native([courses_rule("a", [("and", ["1"])])], credits=""))


def test_overlay_replaces_named_groups_and_adds_sourced_policies_without_inventing_metadata():
    from app.schemas.programs import validate_program

    overlay = {
        "name": "Synthetic B.A.", "officialName": "Synthetic Studies B.A.",
        "sources": {"guide": {"url": "https://example.invalid/guide", "retrieved": "2026-11-22", "section": "Grades"}},
        "gradePolicy": {"minGrade": "C-", "allowS": False, "sourceRef": "guide"},
        "dropGroups": [], "replaceRules": {"r-a": {"id": "r-a", "type": "course", "code": "TEST 1002", "sourceRef": "guide"}},
        "courseSets": {}, "sharing": [], "adjustments": [],
    }
    program = validate_program(build(native([courses_rule("a", [("and", ["1"])])]), overlay=overlay))
    assert program["name"] == "Synthetic B.A." and program["officialName"] == "Synthetic Studies B.A."
    assert first_rule(program)["code"] == "TEST 1002"
    assert "TEST 1002" in program["courseMetadata"]
    assert all(group["gradePolicy"]["minGrade"] == "C-" for group in program["groups"])


def test_credit_cap_only_lists_are_review_rather_than_required_courses():
    rule = first_rule(build(native([courses_rule("cap", [("and", ["1"]), ("and", ["2"])], maxCredits=3)])))
    assert rule["type"] == "review"
    assert "at most 3 credits" in rule["message"]


def test_overlay_replacements_do_not_leave_orphan_course_sets():
    overlay = {"sources": {}, "replaceRules": {"r-a": {"id": "r-a", "type": "course", "code": "TEST 1001", "sourceRef": "program"}}}
    program = build(native([courses_rule("a", [("and", ["1"]), ("and", ["2"])], minCourses=1, minCredits=3)]), overlay=overlay)
    assert program["courseSets"] == {}
    assert set(program["courseMetadata"]) == {"TEST 1001"}


def test_prerequisite_text_none_is_a_verified_absence():
    from scripts.build_programs import parse_prerequisites
    assert parse_prerequisites("none") is None
    assert parse_prerequisites("None.") is None



def test_overlay_marks_named_rules_as_preferred():
    from app.schemas.programs import validate_program

    overlay = {"sources": {}, "preferredRules": ["r-a"]}
    program = validate_program(build(native([courses_rule("a", [("and", ["1"])])]), overlay=overlay))
    assert first_rule(program)["preferred"] is True


def test_overlay_preferred_courses_are_copied_to_the_program():
    from app.schemas.programs import validate_program

    program = validate_program(build(native([courses_rule("a", [("and", ["1"])])]), overlay={"sources": {}, "preferredCourses": ["TEST 1001"]}))
    assert program["preferredCourses"] == ["TEST 1001"]


ALSO = ("<p>Students are required to take one upper division writing intensive course within the major. If that "
        "requirement has not been satisfied within the core major requirements, students must choose one course from "
        "the following list. Some of these courses may also fulfill other major requirements.</p>")


def section(identity, name, description=None):
    rule = courses_rule(identity, [("and", ["2"]), ("and", ["3"])], minCourses=1)
    if description is not None:
        rule["description"] = description
    return {"id": identity, "name": name, "requirementLevel": "programRequirements", "rules": [rule]}


def overlays(*sections):
    program = build(native([], sections=list(sections)))
    return {group["label"]: group.get("overlay") for group in program["groups"]}


@pytest.mark.parametrize("name", ["Upper Division Writing Intensive within the major",
                                  "Upper-Division Writing Intensive Coursework within the Major",
                                  " Upper Division Writing Intensive within the Major ",
                                  "Upper Division Writing Intensive Courses"])
def test_writing_intensive_sections_whose_text_allows_double_counting_become_overlay_groups(name):
    from app.schemas.programs import validate_program

    result = overlays(section("core", "Core", None), section("wi", name, ALSO))
    assert result == {"Core": None, name.strip(): True}
    validate_program(build(native([], sections=[section("core", "Core"), section("wi", name, ALSO)])))


@pytest.mark.parametrize("description", [
    "<p>Some of these courses may also fulfill other requirements.</p>",
    "<p>Some of these courses may&nbsp;also&nbsp;satisfy other major requirements.</p>",
    "<p>For the majority of students, this requirement will be satisfied within the core major requirements, "
    "but students may choose a course from this list.</p>",
])
def test_each_sourced_wording_of_double_counting_is_recognized(description):
    assert overlays(section("wi", "Upper Division Writing Intensive within the Major", description)) == {
        "Upper Division Writing Intensive within the Major": True}


@pytest.mark.parametrize("description", [None, "", "<p>Choose one course from the following list.</p>",
                                         "<p>These courses may not also fulfill other major requirements.</p>"])
def test_writing_intensive_sections_without_that_statement_keep_consuming_evidence(description):
    assert overlays(section("wi", "Upper Division Writing Intensive within the major", description)) == {
        "Upper Division Writing Intensive within the major": None}


def test_other_sections_that_mention_double_counting_never_become_overlays():
    """Mixed sections (for example a whole "Program Requirements" block) say this of one sub-rule only."""
    assert overlays(section("prog", "Program Requirements", ALSO), section("found", "Foundation Courses", ALSO)) == {
        "Program Requirements": None, "Foundation Courses": None}


def test_overlay_flag_survives_an_overlay_file_that_replaces_the_groups_rule():
    record = native([], sections=[section("core", "Core"), section("wi", "Upper Division Writing Intensive within the major", ALSO)])
    replacement = {"id": "r-wi", "type": "course", "code": "TEST 1003", "sourceRef": "program"}
    program = build(record, overlay={"replaceRules": {"r-wi": replacement}})
    wi = next(group for group in program["groups"] if group["label"].startswith("Upper"))
    assert wi["overlay"] is True and wi["rule"] == replacement


# Part B: the official record lists the writing intensive options as "0 - 1 course(s)" because the course may
# already come from the core; the prose still requires one. Sourced by "required to take one ... writing intensive".

def udwi_rule(identity, codes, **bounds):
    rule = courses_rule(identity, [("and", [code]) for code in codes], **bounds)
    rule["description"] = ALSO
    return rule


def udwi_section(rule, name="Upper Division Writing Intensive within the major"):
    return {"id": "wi", "name": name, "requirementLevel": "programRequirements", "rules": [rule]}


def wi_group(program):
    return next(group for group in program["groups"] if group["label"].startswith("Upper"))


@pytest.mark.parametrize("bounds", [{"minCourses": 0, "maxCourses": 1}, {"maxCourses": 1}])
def test_an_optional_looking_writing_list_becomes_at_least_one_course_when_the_text_requires_one(bounds):
    from app.schemas.programs import validate_program

    program = build(native([], sections=[section("core", "Core"), udwi_section(udwi_rule("wi", ["3", "4"], **bounds))]))
    rule = wi_group(program)["rule"]
    assert (rule["type"], rule["minCourses"], rule["maxCourses"]) == ("count", 1, 1)
    validate_program(program)


def test_without_the_required_one_sentence_the_upper_bound_is_left_alone():
    rule = udwi_rule("wi", ["3", "4"], minCourses=0, maxCourses=1)
    rule["description"] = "<p>Some of these courses may also fulfill other major requirements.</p>"
    group = wi_group(build(native([], sections=[udwi_section(rule)])))
    assert group["overlay"] is True and "minCourses" not in group["rule"]


def test_the_required_one_sentence_alone_does_not_make_an_overlay_or_a_bound():
    rule = udwi_rule("wi", ["3", "4"], minCourses=0, maxCourses=1)
    rule["description"] = "<p>Students are required to take one upper division writing intensive course within the major.</p>"
    group = wi_group(build(native([], sections=[udwi_section(rule)])))
    assert "overlay" not in group and "minCourses" not in group["rule"]


def test_an_existing_lower_bound_is_kept():
    group = wi_group(build(native([], sections=[udwi_section(udwi_rule("wi", ["2", "3", "4"], minCourses=2, maxCourses=2))])))
    assert group["rule"]["type"] == "all"
    assert [(node.get("minCourses"), node.get("maxCourses")) for node in group["rule"]["children"]] == [(2, None), (None, 2)]


WI_COURSES = {
    gid: {**COURSES["1"], "course_group_id": gid, "revision_id": f"{gid}-2026-09-08", "code": code, "title": f"Title {code}",
          "credits_min": "3", "credits_max": "3", "prerequisite_text": "",
          "source_url": f"https://umtc.catalog.prod.coursedog.com/courses/{gid}"}
    for gid, code in [("w1", "TEST 3101W"), ("w2", "TEST 3102W"), ("w3", "TEST 1103W")]
}


def build_with_writing(core_codes):
    from scripts.build_programs import build_program
    sections = [{"id": "core", "name": "Core", "requirementLevel": "programRequirements",
                 "rules": [courses_rule("core", [("and", [gid]) for gid in core_codes], minCourses=len(core_codes))]},
                udwi_section(udwi_rule("wi", ["w2", "4"], minCourses=0, maxCourses=1))]
    return build_program(native([], sections=sections), {**COURSES, **WI_COURSES})


def test_upper_division_writing_courses_required_elsewhere_but_missing_from_the_list_become_a_review_branch():
    from app.schemas.programs import validate_program

    program = build_with_writing(["w1", "w3", "1"])
    rule = wi_group(program)["rule"]
    assert rule["type"] == "any" and rule["label"] == "Rule wi"  # the list's own label moves to the outer rule
    listed, route = rule["children"]
    assert "label" not in listed
    assert (listed["type"], listed["minCourses"]) == ("count", 1)
    taken, review = route["children"]
    assert route["type"] == "all" and (taken["type"], taken["minCourses"]) == ("count", 1)
    assert program["courseSets"][taken["courseSet"]]["codes"] == ["TEST 3101W"]
    assert review["type"] == "review" and "TEST 3101W" in review["message"]
    assert review["message"].count("Verify this requirement") == 1
    assert "TEST 1103W" not in review["message"] and "TEST 1001" not in review["message"]
    validate_program(program)


def test_no_review_branch_when_every_upper_division_writing_course_elsewhere_is_already_listed():
    rule = wi_group(build_with_writing(["w2", "w3"]))["rule"]
    assert rule["type"] == "count" and rule["minCourses"] == 1


def test_built_writing_rules_evaluate_short_met_and_review_as_intended():
    from app.services.requirements import evaluate_program

    def status(program, *codes):
        program = {**program, "groups": [{**group, "gradePolicy": {"minGrade": "C-", "allowS": False, "sourceRef": "program"}}
                                         for group in program["groups"]]}  # isolate the rule shape from missing grade policies
        courses = [{"code": code, "credits": 3, "status": "done", "grade": "A", "term": "Fall 2025"} for code in codes]
        rows = evaluate_program(program, courses)["requirementProgress"]
        return next(row for row in rows if row["id"] == wi_group(program)["id"])["completedStatus"]

    plain = build_with_writing(["w2"])
    assert status(plain) == "unsatisfied"                       # was "satisfied" before: no lower bound
    assert status(plain, "TEST 3102W") == "satisfied"           # the listed course also counts for Core
    gap = build_with_writing(["w1"])
    assert status(gap) == "unsatisfied"                         # no writing course at all: still short
    assert status(gap, "TEST 3101W") == "needs_review"          # core W course not on the list: never a false Short
    assert status(gap, "TEST 3102W") == "satisfied"             # a listed course settles it


def test_hand_reviewed_overlays_get_the_lower_bound_but_no_machine_review_branch():
    from scripts.build_programs import build_program
    sections = [{"id": "core", "name": "Core", "requirementLevel": "programRequirements",
                 "rules": [courses_rule("core", [("and", ["w1"])], minCourses=1)]},
                udwi_section(udwi_rule("wi", ["w2", "4"], minCourses=0, maxCourses=1))]
    program = build_program(native([], sections=sections), {**COURSES, **WI_COURSES}, overlay={"sourceNote": "Reviewed."})
    rule = wi_group(program)["rule"]
    assert (rule["type"], rule["minCourses"]) == ("count", 1)


def test_a_list_beside_an_unresolved_options_review_also_gets_the_lower_bound():
    rule = udwi_rule("wi", ["3", "4"], maxCourses=1)
    rule["value"]["values"].append({"logic": "and", "value": ["no-such-course"]})
    group = wi_group(build(native([], sections=[udwi_section(rule)])))
    assert group["rule"]["type"] == "any"
    count, unresolved = group["rule"]["children"]
    assert (count["type"], count["minCourses"], unresolved["type"]) == ("count", 1, "review")
