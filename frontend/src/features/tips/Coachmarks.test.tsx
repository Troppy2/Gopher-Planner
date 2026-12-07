import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { Coachmarks } from "./Coachmarks";
import { resetTips, seenTips, tipsOff } from "./tips";

function Page() {
  return (
    <MemoryRouter initialEntries={["/catalog"]}>
      <label className="searchbar">Search<input /></label>
      <div className="filters">Filters</div>
      <Coachmarks enabled />
    </MemoryRouter>
  );
}

describe("Coachmarks", () => {
  beforeEach(() => {
    resetTips();
    // jsdom has no layout; treat every element as on screen.
    Element.prototype.getClientRects = function () { return [{}] as unknown as DOMRectList; };
    Element.prototype.scrollIntoView = () => {};
  });

  it("shows a screen's tips one at a time and remembers them", async () => {
    render(<Page />);
    expect(await screen.findByRole("heading", { name: "Search the catalog" }, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("Tip 1 of 2")).toBeInTheDocument();
    expect(document.querySelector(".searchbar")).toHaveClass("tip-target");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Narrow it down" }, { timeout: 3000 })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(seenTips()).toEqual(new Set(["catalog-search", "catalog-filters"]));
    expect(document.querySelector(".tip-target")).toBeNull();
  });

  it("turns every tip off", async () => {
    render(<Page />);
    await userEvent.click(await screen.findByRole("button", { name: "Turn off tips" }, { timeout: 3000 }));
    expect(tipsOff()).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
