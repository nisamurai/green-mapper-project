import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QuickReportButton } from "@/components/quick-report-button";

function Location() {
  const { pathname, search, state } = useLocation();
  return <><output aria-label="destination">{pathname + search}</output><output aria-label="photo">{state?.photo?.name}</output></>;
}
function mount() {
  return render(<MemoryRouter initialEntries={["/original"]}><QuickReportButton aria-label="camera" /><Location /></MemoryRouter>);
}
const fixture = new File(["photo"], "unit.png", { type: "image/png" });
const geo = vi.fn();
const camera = vi.fn();
function browserFeature(name: string, value: unknown) {
  Object.defineProperty(navigator, name, { configurable: true, value });
}
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  browserFeature("geolocation", { getCurrentPosition: geo });
  browserFeature("mediaDevices", { getUserMedia: camera });
  geo.mockImplementation((accept) => accept({ coords: { latitude: 0, longitude: 30 } }));
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, "geolocation");
  Reflect.deleteProperty(navigator, "mediaDevices");
});

it.each([[new File(["x"], "unit.gif", { type: "image/gif" }), "Можно загрузить только jpg или png."],
  [new File([new Uint8Array(3 * 1024 * 1024 + 1)], "unit.png", { type: "image/png" }), "Размер изображения не должен превышать 3 МБ."]])("invalid photo is rejected and message can be dismissed", (file, message) => {
  const view = mount();
  fireEvent.change(view.container.querySelector("input")!, { target: { files: [] } });
  expect(screen.queryByRole("button", { name: "Закрыть" })).toBeNull();
  fireEvent.change(view.container.querySelector("input")!, { target: { files: [file] } });
  expect(screen.getByText(message)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
  expect(screen.queryByText(message)).toBeNull();
  expect(geo).not.toHaveBeenCalled();
});

it("image fallback stores the photo and opens the report with coordinates", async () => {
  const view = mount();
  fireEvent.change(view.container.querySelector("input")!, { target: { files: [fixture] } });
  await waitFor(() => expect(screen.getByLabelText("destination")).toHaveTextContent("/app/dashboard/create-report?latitude=0&longitude=30"));
  expect(localStorage.getItem("photo")).toBe("data:image/png;base64,cGhvdG8=");
  expect(screen.getByLabelText("photo")).toHaveTextContent("unit.png");
});

it.each(["missing", "denied"])("user returns to the map after geolocation is %s", async (mode) => {
  if (mode === "missing") browserFeature("geolocation", undefined);
  else geo.mockImplementation((_accept, fail) => fail({ code: 1 }));
  const view = mount();
  fireEvent.change(view.container.querySelector("input")!, { target: { files: [fixture] } });
  fireEvent.click(await screen.findByRole("button", { name: "ОК" }));
  expect(screen.getByLabelText("destination")).toHaveTextContent("/app");
});

it.each([[new DOMException("forbidden", "NotAllowedError"), /Доступ к камере был отклонён/], [new Error("broken"), /Не удалось открыть камеру/]])("camera error %s is actionable", async (error, message) => {
  if (location.protocol !== "https:" && location.hostname !== "localhost") {
    throw Error("This test requires jsdom on localhost");
  }
  camera.mockRejectedValue(error);
  mount();
  vi.useFakeTimers();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "camera" })));
  act(() => vi.advanceTimersByTime(200));
  vi.useRealTimers();
  expect(screen.getByText(message)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "ОК" }));
  expect(screen.getByLabelText("destination")).toHaveTextContent("/app");
});

it("camera press is reset and absence of browser geolocation is reported", () => {
  vi.useFakeTimers();
  browserFeature("geolocation", undefined);
  mount();
  const button = screen.getByRole("button", { name: "camera" });
  fireEvent.click(button);
  expect(button).toHaveClass("ring-4");
  act(() => vi.advanceTimersByTime(200));
  expect(button).not.toHaveClass("ring-4");
  expect(screen.getByText(/Не удалось получить ваше местоположение/)).toBeInTheDocument();
});

it("authorized camera shows the preview and allows a picture to be taken", async () => {
  const stop = vi.fn();
  camera.mockResolvedValue({ getTracks: () => [{ stop }] });
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as never);
  const photo = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => callback(new Blob(["unit"], { type: "image/jpeg" })));
  try {
    mount();
    vi.useFakeTimers();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "camera" })));
    act(() => vi.advanceTimersByTime(200));
    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: "📸" }));
    await waitFor(() => expect(screen.getByLabelText("photo")).toHaveTextContent("photo.jpg"));
    expect(screen.getByLabelText("destination")).toHaveTextContent("/app/dashboard/create-report?latitude=0&longitude=30");
    expect(stop).toHaveBeenCalledOnce();
  } finally { canvas.mockRestore(); photo.mockRestore(); }
});
