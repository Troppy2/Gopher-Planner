import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Course, PrerequisiteExpression } from "@/api/types";
import { PrerequisiteTree, prereqState, simplify } from "./PrerequisiteTree";

const c = (code: string, status: Course["status"], term: string | null = null): Course => ({
  code, status, term, title: `Synthetic ${code}`, credits: 4, requirement: "Major core", offered: [], prereqs: [], concurrent: [], professors: [],
});
const course = (code: string, concurrent = false): PrerequisiteExpression => ({ type: "course", course_code: code, ...(concurrent ? { concurrent } : {}) });
const tree: PrerequisiteExpression = {
  type: "all_of",
  requirements: [
    { type: "all_of", requirements: [course("TEST 1001")] },
    { type: "any_of", requirements: [course("TEST 2001"), { type: "any_of", requirements: [course("TEST 2002", true)] }] },
  ],
};

describe("PrerequisiteTree", () => {
  it("collapses wrapper groups", () => {
    expect(simplify(tree)).toEqual({
      type: "all_of",
      requirements: [course("TEST 1001"), { type: "any_of", requirements: [course("TEST 2001"), course("TEST 2002", true)] }],
    });
  });

  it("only calls prerequisites completed when every needed course is done", () => {
    expect(prereqState(tree, [c("TEST 1001", "done"), c("TEST 2002", "done")])).toBe("done");
    expect(prereqState(tree, [c("TEST 1001", "done"), c("TEST 2001", "plan", "Fall 2027")])).toBe("covered");
    expect(prereqState(tree, [c("TEST 1001", "prog")])).toBe("missing");
    expect(prereqState({ type: "condition", text: "Instructor consent" }, [])).toBe("check");
  });

  it("shows each course's status in plain language and opens a course", async () => {
    const onOpenCourse = vi.fn();
    render(<PrerequisiteTree expression={tree} courses={[c("TEST 1001", "done"), c("TEST 2001", "plan", "Fall 2027")]} onOpenCourse={onOpenCourse} />);
    for (const text of ["Covered by courses you're taking or have planned.", "Take all of these", "Take any one of these", "Completed", "Planned, Fall 2027", "Can be taken the same term", "or"]) {
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    }
    expect(screen.queryByText("ANY OF")).toBeNull();
    // TEST 2001 is planned, so the other option in that group isn't needed.
    expect(screen.getByText("Not needed")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "TEST 2002" }));
    expect(onOpenCourse).toHaveBeenCalledWith("TEST 2002");
  });
});
