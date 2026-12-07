"""Every program file in data/programs builds a sound flowchart graph.

These checks run over all real programs, so a fix for one major cannot quietly break
another. When a new major shows a problem, add a test for it here or in
test_program_graph_api.py before fixing it.
"""
import json
from pathlib import Path

import pytest

from app.services.program_graph import _is_set_rule, requirement_slots

PROGRAMS = sorted((Path(__file__).parents[1] / "data" / "programs").glob("*.json"))


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def rule_codes(rule, sets):
    codes = set(sets.get(rule.get("courseSet"), {}).get("codes", [])) if rule.get("courseSet") else set()
    if rule["type"] == "course":
        codes.add(rule["code"])
    for child in rule.get("children", []):
        codes |= rule_codes(child, sets)
    return codes


def lost_requirements(program, slots):
    """List requirements (count or credit rules with a minimum) that no slot represents.

    A rule is fine when a slot is built from it, or when it is a total: its list holds every
    course of its sibling rules. Otherwise, if some of its courses are in no slot, the
    student would never see them on the chart.
    """
    sets = program["courseSets"]
    used = {slot["id"] for slot in slots} | {c.get("courseSet") for slot in slots for c in slot["constraints"]}
    shown = {code for slot in slots for code in slot["options"]}
    lost = []

    def walk(rule, siblings):
        if (_is_set_rule(rule) and rule["id"] not in used and rule["courseSet"] not in used
                and (rule.get("minCourses") is not None or rule.get("minCredits") is not None)):
            mine = rule_codes(rule, sets)
            others = set().union(*(rule_codes(s, sets) for s in siblings if s is not rule))
            if not (others and others <= mine) and mine - shown:
                lost.append(rule.get("label") or rule["id"])
        for child in rule.get("children", []):
            walk(child, rule.get("children", []))

    for group in program["groups"]:
        walk(group["rule"], [])
    return lost


def test_every_program_file_is_checked():
    assert len(PROGRAMS) >= 150


@pytest.mark.parametrize("path", PROGRAMS, ids=lambda p: p.stem)
def test_program_graph_is_sound(path):
    program = load(path)
    slots = requirement_slots(program)

    ids = [slot["id"] for slot in slots]
    assert len(ids) == len(set(ids)), "slot ids must be unique"
    assert all(slot["options"] for slot in slots), "every slot lists at least one course"
    assert lost_requirements(program, slots) == []

    # Each choice of routes has exactly one preferred route.
    preferred = {}
    for slot in slots:
        for step in slot.get("routes", []):
            preferred.setdefault(step["group"], set())
            if step["preferred"]:
                preferred[step["group"]].add(step["route"])
    assert all(len(routes) == 1 for routes in preferred.values()), preferred
