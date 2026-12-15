import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DatePickerInput } from "@/components/data-picker";
import { DataTable } from "@/components/data-table";
import { Field, FieldError, FieldLegend, FieldSeparator, FieldSet } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupTextarea } from "@/components/ui/input-group";
import { Calendar } from "@/components/ui/calendar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox, ComboboxInput, ComboboxChips, ComboboxChip, ComboboxChipsInput } from "@/components/ui/combobox";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import { act } from "@testing-library/react";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("validation messages are omitted, deduplicated and rendered with their order preserved", () => {
  const view = render(<FieldError />);
  expect(screen.queryByRole("alert")).toBeNull();
  view.rerender(<FieldError errors={[{ message: "Invalid" }, { message: "Invalid" }]} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Invalid");
  view.rerender(<FieldError errors={[{ message: "First" }, undefined, {}, { message: "Second" }]} />);
  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["First", "Second"]);
  view.rerender(<FieldError errors={[{ message: "Ignored" }]}>Override</FieldError>);
  expect(screen.getByRole("alert")).toHaveTextContent("Override");
});

it("field and addon render their labels and addon click focuses the input", () => {
  render(<FieldSet><FieldLegend variant="label">Details</FieldLegend><Field orientation="horizontal">
    <InputGroup><InputGroupInput aria-label="Field" /><InputGroupAddon><span>Addon</span><InputGroupButton>Action</InputGroupButton></InputGroupAddon></InputGroup>
    <InputGroup><InputGroupTextarea aria-label="Comment" /></InputGroup>
    <FieldSeparator /><FieldSeparator>or</FieldSeparator>
  </Field></FieldSet>);
  const field = screen.getByRole("textbox", { name: "Field" });
  fireEvent.click(screen.getByText("Addon"));
  expect(field).toHaveFocus();
  screen.getByRole("textbox", { name: "Comment" }).focus();
  fireEvent.click(screen.getByRole("button", { name: "Action" }));
  expect(field).not.toHaveFocus();
  expect(screen.getByText("or")).toBeInTheDocument();
});

it("F_Moderation_10: accepts a valid date, ignores invalid text and opens the calendar", () => {
  const onChange = vi.fn();
  render(<DatePickerInput label="Date" initValue="2026-01-01T00:00:00Z" onChange={onChange} />);
  const field = screen.getByLabelText("Date");
  expect(onChange).toHaveBeenLastCalledWith(new Date("2026-01-01T00:00:00Z"));
  fireEvent.change(field, { target: { value: "invalid" } });
  expect(onChange).toHaveBeenCalledTimes(1);
  fireEvent.change(field, { target: { value: "2026-01-02T00:00:00Z" } });
  expect(onChange).toHaveBeenLastCalledWith(new Date("2026-01-02T00:00:00Z"));
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(screen.getByRole("dialog")).toBeVisible();
});

it("calendar reflects range endpoints, middle dates and outside days", () => {
  const first = new Date(2026, 0, 3);
  const last = new Date(2026, 0, 5);
  const view = render(<Calendar mode="range" selected={{ from: first, to: last }} month={first} showOutsideDays />);
  expect(view.container.querySelector('[data-range-start="true"]')).toBeInTheDocument();
  expect(view.container.querySelector('[data-range-middle="true"]')).toBeInTheDocument();
  expect(view.container.querySelector('[data-range-end="true"]')).toBeInTheDocument();
});

it("data table renders empty state, grouping and data cells", () => {
  const columns = [{ accessorKey: "name", header: "Name" }, { header: "Results", columns: [{ accessorKey: "score", header: "Score" }] }];
  const view = render(<DataTable columns={columns} data={[]} />);
  expect(screen.getByText("No results.")).toBeInTheDocument();
  view.rerender(<DataTable columns={columns} data={[{ name: "Unit", score: 2 }]} />);
  expect(screen.getByRole("columnheader", { name: "Score" })).toBeInTheDocument();
  expect(screen.getByRole("cell", { name: "Unit" })).toBeInTheDocument();
  expect(screen.queryByText("No results.")).toBeNull();
});

it("badge variants use distinct styles and a composed button preserves the link", () => {
  render(<><Badge>Label</Badge><Badge variant="secondary">Other</Badge>
    <Badge variant="destructive">Critical</Badge><Badge variant="outline">Outline</Badge>
    <Button asChild><a href="/act">Action</a></Button></>);
  expect(screen.getByText("Label")).toHaveClass("bg-primary");
  expect(screen.getByText("Other")).toHaveClass("bg-secondary");
  expect(screen.getByText("Critical")).toHaveClass("bg-destructive");
  expect(screen.getByText("Outline")).toHaveClass("text-foreground");
  expect(screen.getByRole("link", { name: "Action" })).toHaveAttribute("data-slot", "button");
});

it("combobox exposes a clear control and supports hiding the trigger", () => {
  const view = render(<Combobox items={["Unit"]} defaultValue="Unit"><ComboboxInput placeholder="Find" showClear /></Combobox>);
  expect(screen.getByRole("combobox")).toHaveValue("Unit");
  expect(view.container.querySelector('[data-slot="combobox-trigger-icon"]')).toBeInTheDocument();
  const clear = view.container.querySelector("svg.lucide-x")!.closest("button")!;
  fireEvent.click(clear);
  expect(screen.getByRole("combobox")).toHaveValue("");
  view.rerender(<Combobox items={["Unit"]}><ComboboxInput placeholder="Find" showTrigger={false} /></Combobox>);
  expect(view.container.querySelector('[data-slot="combobox-trigger-icon"]')).toBeNull();
});

it("combobox selected chips can expose a remove control", () => {
  const view = render(<Combobox multiple items={["A", "B"]} defaultValue={["A", "B"]}>
    <ComboboxChips><ComboboxChip>A</ComboboxChip><ComboboxChip showRemove={false}>B</ComboboxChip><ComboboxChipsInput /></ComboboxChips>
  </Combobox>);
  expect(view.container.querySelectorAll('[data-slot="combobox-chip"]')).toHaveLength(2);
  expect(view.container.querySelectorAll('[data-slot="combobox-chip-remove"]')).toHaveLength(1);
});

it("application toaster renders a queued message", async () => {
  render(<Toaster />);
  await act(async () => { toast("Unit toast", { duration: Infinity }); });
  expect(await screen.findByText("Unit toast")).toBeInTheDocument();
  toast.dismiss();
});
