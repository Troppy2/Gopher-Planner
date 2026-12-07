"""Course nodes and prerequisite edges for one program version, for the flow-chart graph.

Nodes are every course the program references. Edges come from the same resolved
prerequisite metadata the planner uses, so the graph and plan validation agree.
"""
import re

from app.repositories.catalog import find_courses
from app.services.metadata import referenced_codes, resolve_course
from app.services.programs import REVIEWED_PROGRAM_IDS, _index


class ProgramGraphError(ValueError):
    def __init__(self, message, code, status):
        super().__init__(message)
        self.message, self.code, self.status = message, code, status


def find_program(program_id, catalog_term):
    versions = [program for program in _index(None).values() if program["id"] == program_id]
    if not versions:
        raise ProgramGraphError("Unknown program", "unknown_program", 404)
    if catalog_term:
        for program in versions:
            if program["catalogTerm"] == catalog_term:
                return program
        raise ProgramGraphError("The requested program catalog version is unavailable", "catalog_term_unavailable", 404)
    if len(versions) > 1:
        raise ProgramGraphError("Select a catalog term for this program", "catalog_term_required", 400)
    return versions[0]


def group_memberships(program):
    """Map each course code to the requirement groups that can use it, in program order."""
    memberships = {}

    def add(code, group):
        entries = memberships.setdefault(code, [])
        if all(entry["id"] != group["id"] for entry in entries):
            entries.append({"id": group["id"], "label": group["label"], "category": group["category"]})

    def walk(rule, group):
        if rule["type"] == "course":
            add(rule["code"], group)
        if rule.get("courseSet") in program["courseSets"]:
            for code in program["courseSets"][rule["courseSet"]]["codes"]:
                add(code, group)
        for child in rule.get("children", []):
            walk(child, group)

    for group in program["groups"]:
        walk(group["rule"], group)
    return memberships


def prerequisite_links(expression, *, alternative=False):
    """Yield (code, alternative, concurrent) for every course in an expression. ``alternative``
    marks courses that sit under an any_of, so one of several choices is enough; ``concurrent``
    marks courses that may be taken in the same term."""
    if not isinstance(expression, dict):
        return
    kind = expression.get("type")
    if kind == "course" and expression.get("course_code"):
        yield expression["course_code"], alternative, bool(expression.get("concurrent"))
    for child in expression.get("requirements") or []:
        yield from prerequisite_links(child, alternative=alternative or kind == "any_of")


def build_graph(program):
    codes = sorted(referenced_codes(program))
    rows = find_courses(codes)
    memberships = group_memberships(program)
    nodes, edges, outside = [], {}, {}
    known = set(codes)
    for code in codes:
        record = resolve_course(code, program, rows.get(code))
        if record is None:
            nodes.append({"code": code, "title": None, "minimumCredits": None, "maximumCredits": None,
                          "offered": None, "groups": memberships.get(code, []), "metadataSource": None,
                          "prerequisiteState": "unknown", "prerequisites": None,
                          "metadataWarnings": ["course_metadata_unavailable"]})
            continue
        prerequisites = record["prerequisites"]
        nodes.append({"code": code, "title": record["title"], "minimumCredits": record["minimumCredits"],
                      "maximumCredits": record["maximumCredits"], "offered": record["offered"],
                      "groups": memberships.get(code, []), "metadataSource": record["metadataSource"],
                      "prerequisiteState": prerequisites["state"],
                      # The full tree, so the chart can tell which "one of" choices it merged into one box.
                      "prerequisites": prerequisites["expression"], "metadataWarnings": record["metadataWarnings"]})
        for source, alternative, concurrent in prerequisite_links(prerequisites["expression"]):
            if source == code:
                continue
            if source in known:
                key = (source, code)
                # A course required outright anywhere in the expression is not optional, and one
                # that must come first anywhere cannot share the term.
                was_alternative, was_concurrent = edges.get(key, (True, True))
                edges[key] = (was_alternative and alternative, was_concurrent and concurrent)
            else:
                outside.setdefault(code, set()).add(source)
    for node in nodes:
        node["outsidePrerequisites"] = sorted(outside.get(node["code"], ()))
    return {
        "program": {"id": program["id"], "name": program["name"], "catalogTerm": program["catalogTerm"],
                    "reviewed": program.get("officialProgramId") in REVIEWED_PROGRAM_IDS},
        "nodes": nodes,
        "edges": [{"source": source, "target": target, "alternative": alternative, "concurrent": concurrent}
                  for (source, target), (alternative, concurrent) in sorted(edges.items())],
        "requirements": requirement_slots(program),
    }


SET_RULES = {"count", "credits"}
CONSTRAINT_KEYS = ("minCourses", "maxCourses", "minCredits", "maxCredits")


def _is_set_rule(rule):
    return rule["type"] in SET_RULES and bool(rule.get("courseSet"))


def _constraint(rule):
    out = {"type": rule["type"], "courseSet": rule["courseSet"]}
    out.update({key: rule[key] for key in CONSTRAINT_KEYS if key in rule})
    if rule.get("label"):
        out["label"] = rule["label"]
    return out


LARGE_SET = 10  # a list this long reads better as "must be CSCI" than as a list or a name
SHORT_LIST = 3  # a list this short is named course by course
NAME_SUFFIX = re.compile(r"\s+(requirements?|courses?)$", re.IGNORECASE)


def _amount(rule):
    """'11 credits', '1 course', '2 to 4 credits' or 'At most 2 courses' from a count or credit rule."""
    unit = "credit" if rule["type"] == "credits" else "course"
    low = rule.get("minCredits" if unit == "credit" else "minCourses")
    high = rule.get("maxCredits" if unit == "credit" else "maxCourses")
    plural = lambda n: f"{n} {unit}{'' if n == 1 else 's'}"
    if low is not None and high is not None:
        return plural(low) if low == high else f"{low} to {plural(high)}"
    if low is not None:
        return plural(low)
    return f"At most {plural(high)}"


def constraint_summary(rule, codes):
    """A short, generated line for a count or credit rule, so every program reads the same way.

    A long list from one subject becomes "11 credits must be CSCI"; a short list names its
    courses; anything else uses the rule's own label without trailing "Requirement" or
    "Courses". Caps ("at most") are marked so the chart can keep them out of the card header.
    """
    amount = _amount(rule)
    subjects = {code.split()[0] for code in codes}
    is_cap = rule.get("minCourses") is None and rule.get("minCredits") is None
    if is_cap and rule.get("label"):
        # Cap labels already say "At most ...".
        return {"summary": rule["label"].strip(), "cap": True}
    if len(codes) >= LARGE_SET and len(subjects) == 1:
        text = f"{amount} must be {subjects.pop()}"
    elif codes and len(codes) <= SHORT_LIST:
        text = f"{amount} from {', '.join(codes)}"
    elif rule.get("label"):
        text = f"{amount} from {NAME_SUFFIX.sub('', rule['label'].strip())}"
    else:
        text = f"{amount} from a list of {len(codes)} courses"
    return {"summary": text, "cap": is_cap}


def _preferred(children):
    for child in children:
        if child.get("preferred") or "preferred" in (child.get("label") or "").lower():
            return child
    return children[0]


def _route_name(rule):
    return rule.get("label") or rule.get("code") or "Another route"


def requirement_slots(program):
    """Flatten each group's rule tree into the requirements a student fills one at a time.

    A slot is either one required course (``kind: "course"``) or a choice from a list of
    courses with its count and credit constraints (``kind: "choice"``). Where a rule offers
    whole alternative routes (an ``any`` over sequences), the preferred route is shown and
    the others are named in ``alternatives``, so the chart never guesses which route a
    student took. A count or credit rule placed beside structural rules in an ``all`` is a
    total that summarizes its siblings, and is not repeated as a slot, only when its list holds
    every course of those siblings; otherwise it is a requirement of its own (Statistics BS
    "Calculus" beside "Linear Algebra"). Caps ("at most") are never slots. Review notes are not
    slots.

    Every route of an ``any`` is listed. Each slot under a route carries ``routes``: the path of
    ``{"group", "route", "preferred"}`` choices that lead to it, outermost first, so the chart
    can draw the route the student is actually on and drop the others. ``alternatives`` names
    the routes of the innermost choice for the hover text.

    An ``any`` over course lists stays one choice marked ``match: "any"``, because any one of
    its lists is enough.
    """
    sets = program["courseSets"]
    slots = []

    def set_codes(rules):
        codes = []
        for rule in rules:
            for code in sets.get(rule["courseSet"], {}).get("codes", []):
                if code not in codes:
                    codes.append(code)
        return codes

    def rule_codes(rule):
        codes = set(sets.get(rule.get("courseSet"), {}).get("codes", [])) if _is_set_rule(rule) else set()
        if rule["type"] == "course":
            codes.add(rule["code"])
        for child in rule.get("children", []):
            codes |= rule_codes(child)
        return codes

    def is_total(rule, structural):
        """A set rule that only sums up its structural siblings, or caps them."""
        if rule.get("minCourses") is None and rule.get("minCredits") is None:
            return True
        covered = set().union(*(rule_codes(child) for child in structural))
        return bool(covered) and covered <= rule_codes(rule)

    def described(rule):
        return {**_constraint(rule), **constraint_summary(rule, set_codes([rule]))}

    def add(rule, group, label, kind, options, constraints, alternatives, path, match=None):
        slot = {"id": rule["id"], "groupId": group["id"], "groupLabel": group["label"],
                "category": group.get("category"), "label": label, "kind": kind,
                "options": options, "constraints": constraints}
        if alternatives:
            slot["alternatives"] = alternatives
        if path:
            slot["routes"] = list(path)
        if match:
            slot["match"] = match
        slots.append(slot)

    def walk(rule, group, label, alternatives, own_label=True, path=()):
        children = [child for child in rule.get("children", []) if child["type"] != "review"]
        set_like = rule["type"] == "course" or _is_set_rule(rule) or (
            rule["type"] in ("all", "any") and children
            and (all(_is_set_rule(child) for child in children)
                 or (rule["type"] == "any" and all(child["type"] == "course" for child in children))))
        if own_label or set_like:
            label = rule.get("label") or label
        if rule["type"] == "course":
            add(rule, group, rule.get("label"), "course", [rule["code"]], [], alternatives, path)
        elif _is_set_rule(rule):
            add(rule, group, label, "choice", set_codes([rule]), [described(rule)], alternatives, path)
        elif not set_like and rule["type"] == "any" and len(children) > 1:
            chosen = _preferred(children)
            names = [_route_name(child) for child in children]
            for index, child in enumerate(children):
                others = [name for other, name in zip(children, names) if other is not child]
                step = {"group": rule["id"], "route": index, "preferred": child is chosen}
                walk(child, group, label, {"requirement": label, "shown": names[index], "others": others},
                     own_label=False, path=(*path, step))
        elif set_like and all(_is_set_rule(child) for child in children):
            # In an ``any`` each list is a separate way to finish; in an ``all`` every list applies.
            match = "any" if rule["type"] == "any" and len(children) > 1 else None
            add(rule, group, label, "choice", set_codes(children), [described(child) for child in children],
                alternatives, path, match)
        elif set_like and len(children) == 1:
            add(children[0], group, label, "course", [children[0]["code"]], [], alternatives, path)
        elif set_like:
            codes = [child["code"] for child in children]
            add(rule, group, label, "choice", codes, [{"type": "count", "minCourses": 1, "maxCourses": 1}],
                alternatives, path)
        else:
            structural = [child for child in children if not _is_set_rule(child)]
            for child in children:
                if structural and _is_set_rule(child) and is_total(child, structural):
                    continue
                walk(child, group, label, alternatives, path=path)

    for group in program["groups"]:
        walk(group["rule"], group, group["label"], None)
    return slots


def program_graph(program_id, catalog_term=None):
    return build_graph(find_program(program_id, (catalog_term or "").strip() or None))

