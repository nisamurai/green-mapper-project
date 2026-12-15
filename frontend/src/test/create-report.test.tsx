import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DashboardCreateReport } from "@/routes/app/dashboard/create-report";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), error: vi.fn(), success: vi.fn(), mutate: vi.fn(), create: vi.fn(), revoke: vi.fn(),
  types: [{ typeId: 1, name: "Road" }, { typeId: 2, name: "Water" }],
}));
vi.mock("swr", () => ({ default: () => ({ data: fake.types }), mutate: fake.mutate }));
vi.mock("@/lib/fetcher", () => ({ fetcher: fake.fetch }));
vi.mock("sonner", () => ({ toast: { error: fake.error, success: fake.success } }));

function mount(query = "?latitude=0&longitude=0") {
  return render(<MemoryRouter initialEntries={["/app/dashboard/create-report" + query]}><DashboardCreateReport /></MemoryRouter>);
}
const text = () => screen.getByPlaceholderText("Кратко опишите суть проблемы");
const address = () => screen.getByPlaceholderText("Впишите адрес ближайшего объекта");
const description = () => screen.getByPlaceholderText("Подробно опишите проблему");
const submit = () => fireEvent.click(screen.getByRole("button", { name: "Отправить заявку" }));

beforeEach(() => {
  vi.clearAllMocks();
  fake.fetch.mockResolvedValue({ issueId: 7 });
  fake.create.mockImplementation((file: File) => "blob:unit/" + file.name);
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: fake.create });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: fake.revoke });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function fill() {
  fireEvent.click(screen.getByRole("combobox"));
  const search = await screen.findByPlaceholderText("Поиск проблемы...");
  fireEvent.change(search, { target: { value: "road" } });
  expect(screen.queryByText("Water")).toBeNull();
  fireEvent.click(screen.getByText("Road"));
  fireEvent.change(text(), { target: { value: "Tree" } });
  fireEvent.change(address(), { target: { value: "Street" } });
}

it("F_Issue_1/4: coordinates are readonly and an incomplete form is blocked", () => {
  mount();
  for (const label of ["Широта", "Долгота"]) {
    const input = screen.getByPlaceholderText(label);
    expect(input).toHaveValue("0");
    expect(input).toBeDisabled();
  }
  submit();
  expect(fake.error).toHaveBeenCalled();
  expect(fake.fetch).not.toHaveBeenCalled();
});

it("F_Issue_2–7: sends one selected type and accepts the boundary lengths", async () => {
  fake.mutate.mockImplementation(async (matches) => {
    expect(matches("/reports/7")).toBe(true);
    expect(matches("/users/me")).toBe(false);
    expect(matches(["/reports/7"])).toBe(false);
  });
  mount();
  await fill();
  fireEvent.change(text(), { target: { value: "x".repeat(200) } });
  fireEvent.change(description(), { target: { value: "x".repeat(1000) } });
  fireEvent.change(address(), { target: { value: "x".repeat(255) } });
  vi.useFakeTimers();
  await act(async () => submit());
  expect(fake.success).toHaveBeenCalledWith("Заявка успешно создана!");
  act(() => vi.advanceTimersByTime(100));
  const [url, options] = fake.fetch.mock.calls[0];
  expect(url).toBe("/reports/");
  expect(options.method).toBe("POST");
  expect(options.body.getAll("typeId")).toEqual(["1"]);
  expect(options.body.get("shortDescription")).toHaveLength(200);
  expect(options.body.get("detailedDescription")).toHaveLength(1000);
  expect(options.body.get("address")).toHaveLength(255);
});

it("F_Issue_11: a stored quick-report photo is restored as a file preview", async () => {
  const uri = "data:image/png;base64,eA==";
  localStorage.setItem("photo", uri);
  localStorage.setItem("pendingPhoto", "fixture");
  const load = vi.fn().mockResolvedValue({ blob: async () => new Blob(["x"], { type: "image/png" }) });
  vi.stubGlobal("fetch", load);
  mount();
  expect(await screen.findByAltText("Загруженное фото 1")).toHaveAttribute("src", "blob:unit/photo.png");
  expect(load).toHaveBeenCalledWith(uri);
  expect(localStorage.getItem("pendingPhoto")).toBeNull();
});

it.each([["text", 201], ["description", 1001], ["address", 256], ["blanks in text", 0], ["blanks in address", 0]])("F_Issue_5–7: invalid %s is blocked", async (field, length) => {
  mount();
  await fill();
  const inputs = { text, description, address, "blanks in text": text, "blanks in address": address };
  fireEvent.change(inputs[field as keyof typeof inputs](), { target: { value: length ? "x".repeat(length) : "   " } });
  submit();
  expect(fake.error).toHaveBeenCalled();
  expect(fake.fetch).not.toHaveBeenCalled();
});

it("F_Issue_8/9/11: previews only accepted files and clears selected images", () => {
  const view = mount();
  const fileInput = () => view.container.querySelector("input[type=file]")!;
  const bad = new File(["x"], "bad.gif", { type: "image/gif" });
  fireEvent.change(fileInput(), { target: { files: [bad] } });
  expect(fake.error).toHaveBeenCalledWith(expect.stringContaining("jpg или png"));
  expect(fake.create).not.toHaveBeenCalled();
  const big = new File([new Uint8Array(3 * 1024 * 1024 + 1)], "big.png", { type: "image/png" });
  fireEvent.change(fileInput(), { target: { files: [big] } });
  expect(fake.error).toHaveBeenCalledWith(expect.stringContaining("превышает 3 МБ"));
  const images = [0, 1, 2, 3].map((n) => new File(["data"], n + ".png", { type: "image/png" }));
  fireEvent.change(fileInput(), { target: { files: images } });
  expect(screen.getAllByAltText(/Загруженное фото/)).toHaveLength(3);
  expect(fake.error).toHaveBeenCalledWith(expect.stringContaining("3"));
  fireEvent.click(screen.getByRole("button", { name: "Убрать" }));
  expect(screen.queryAllByAltText(/Загруженное фото/)).toHaveLength(0);
  expect(fake.revoke).toHaveBeenCalledWith("blob:unit/0.png");
});
