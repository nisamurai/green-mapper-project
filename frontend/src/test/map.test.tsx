import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router";
import Feature from "ol/Feature";
import Map from "@/components/map";

type Event = { pixel: number[]; coordinate: number[]; type?: string };
const fake = vi.hoisted(() => ({
  key: undefined as ((index: number, prev: unknown[] | null) => string | null) | undefined,
  data: undefined as Record<string, unknown>[][] | undefined,
  error: undefined as Error | undefined,
  loading: false,
  events: new globalThis.Map<string, (event: Event) => void>(),
  layers: [] as { getSource(): { getFeatures(): Feature[] } }[],
  animate: vi.fn(), disconnect: vi.fn(), setTarget: vi.fn(), updateSize: vi.fn(),
  position: vi.fn(), renderSync: vi.fn(), chooseFeature: vi.fn(), resize: undefined as (() => void) | undefined,
}));
vi.mock("swr/infinite", () => ({
  default: (getKey: typeof fake.key) => {
    fake.key = getKey;
    return { data: fake.data, isLoading: fake.loading, error: fake.error };
  },
}));
vi.mock("@/components/quick-report-button", () => ({ QuickReportButton: () => null }));
vi.mock("ol/proj", () => ({ fromLonLat: (p: number[]) => p, toLonLat: (p: number[]) => p }));
vi.mock("ol/MapBrowserEvent", () => ({ default: class { type = "click"; } }));
vi.mock("ol/Overlay", () => ({ default: class { setPosition = fake.position; } }));
vi.mock("ol/Map", () => ({ default: class extends globalThis.Map {
  constructor(options?: { layers: typeof fake.layers }) {
    super();
    if (options) fake.layers = options.layers;
  }
  addOverlay() {}
  on(name: string, handler: (event: Event) => void) { fake.events.set(name, handler); }
  setTarget = fake.setTarget;
  updateSize = fake.updateSize;
  renderSync = fake.renderSync;
  getView = () => ({ getCenter: () => [30, 60], calculateExtent: () => [0, 0, 4000, 1000], animate: fake.animate });
  getSize = () => [100, 100];
  forEachFeatureAtPixel = fake.chooseFeature;
  getPixelFromCoordinate = () => [3, 14];
  dispatchEvent(event: Event) { fake.events.get(event.type! as string)?.(event); }
} }));

function Wrapper() {
  const { pathname, search } = useLocation();
  return <><Map /><output aria-label="current route">{pathname + search}</output></>;
}
function screenMap() {
  return <MemoryRouter><Wrapper /></MemoryRouter>;
}
function mapEvent(name: string, coordinate = [30, 60]) {
  act(() => fake.events.get(name)?.({ pixel: [3, 4], coordinate }));
}
const report = { issueId: 7, latitude: "0", longitude: "0", shortDescription: "Tree", typeName: "Road", userName: "Unit", userPoints: 2, matureContent: false };

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { fake.resize = callback; }
    observe() {}
    disconnect = fake.disconnect;
  });
  vi.stubGlobal("PointerEvent", MouseEvent);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
  vi.spyOn(console, "log").mockImplementation(() => {});
  fake.events.clear();
  fake.error = undefined;
  fake.data = undefined;
  fake.loading = false;
  fake.chooseFeature.mockReturnValue(undefined);
  window.history.replaceState({}, "", "/?latitude=60&longitude=30");
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

it("F_Map_2–3: movement recalculates query distance and caps the request at 1000", () => {
  const view = render(screenMap());
  expect(fake.key?.(0, null)).toContain("distance=0.05");
  expect(fake.key?.(1, [])).toBeNull();
  mapEvent("moveend");
  const url = new URL(fake.key?.(0, null) ?? "", "http://localhost");
  expect(Object.fromEntries(url.searchParams)).toEqual({ latitude: "60", longitude: "30", distance: "2", limit: "1000" });
  fake.resize?.();
  expect(fake.updateSize).toHaveBeenCalledOnce();
  view.unmount();
  expect(fake.disconnect).toHaveBeenCalledOnce();
  expect(fake.setTarget).toHaveBeenCalledWith(undefined);
});

it("F_Map_3–7: coordinates produce a marker and a free point replaces its popup", () => {
  fake.data = [[report, { ...report, issueId: 8, latitude: null }, { ...report, issueId: 9, longitude: "bad" }]];
  render(screenMap());
  const features = fake.layers[1].getSource().getFeatures();
  expect(features.map((feature) => feature.get("issueId"))).toEqual([7]);
  fake.chooseFeature.mockReturnValueOnce(features[0]);
  mapEvent("click", [0, 0]);
  expect(screen.getByText("ID заявки: 7")).toBeVisible();
  expect(screen.getByText("Описание: Tree")).toBeVisible();
  expect(screen.getByText("Рейтинг создателя: 2")).toBeVisible();
  mapEvent("click", [30, 60]);
  expect(screen.queryByText("ID заявки: 7")).toBeNull();
  expect(screen.getByText(/30\.0000000, 60\.0000000/)).toBeVisible();
  expect(fake.layers[2].getSource().getFeatures()).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Создать заявку" }));
  expect(screen.getByLabelText("current route")).toHaveTextContent("/app/dashboard/create-report?latitude=60&longitude=30");
  fireEvent.click(screen.getByTitle("закрыть"));
  expect(fake.layers[2].getSource().getFeatures()).toHaveLength(0);
});

it("loaded markers update in place and obsolete markers are removed", () => {
  fake.data = [[report, { ...report, issueId: 8 }]];
  const view = render(screenMap());
  const source = fake.layers[1].getSource();
  const marker = source.getFeatures()[0];
  fake.data = [[{ ...report, shortDescription: "Updated" }]];
  view.rerender(screenMap());
  expect(source.getFeatures()).toEqual([marker]);
  expect(marker.get("shortDescription")).toBe("Updated");
});

it("an unloaded map does not demand page data without bounds", () => {
  window.history.replaceState({}, "", "/");
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(0);
  const cancel = vi.spyOn(window, "cancelAnimationFrame");
  fake.loading = true;
  const view = render(screenMap());
  expect(fake.key?.(0, null)).toBeNull();
  view.unmount();
  expect(cancel).toHaveBeenCalled();
});

it.each([
  [{ ip: "192.0.2.7" }, { lat: 60, lon: 30 }, [30, 60], 2],
  [{ ip: "192.0.2.7" }, { lat: "bad", lon: 30 }, [30.3, 59.95], 2],
  [{}, {}, null, 1],
] as const)("initial geolocation handles %j / %j", async (ip, locationData, center, calls) => {
  window.history.replaceState({}, "", "/");
  const fetch = vi.fn()
    .mockResolvedValueOnce({ json: async () => ip })
    .mockResolvedValueOnce({ json: async () => locationData });
  vi.stubGlobal("fetch", fetch);
  render(screenMap());
  await act(async () => {});
  expect(fetch).toHaveBeenCalledTimes(calls);
  expect(fake.key?.(0, null)).toBeNull();
  await act(async () => vi.advanceTimersByTime(100));
  if (center) expect(fake.animate).toHaveBeenCalledWith({ center, zoom: 12, duration: 600 });
  else expect(fake.animate).not.toHaveBeenCalled();
});

it("F_View_5: linked zero-coordinate marker opens its report and navigates to details", async () => {
  window.history.replaceState({}, "", "/?issueId=7&latitude=0&longitude=0");
  fake.data = [[report]];
  render(screenMap());
  fake.chooseFeature.mockImplementation((_pixel, choose) => choose(fake.layers[1].getSource().getFeatures()[0]));
  await act(async () => vi.advanceTimersByTime(100));
  expect(screen.getByText("ID заявки: 7")).toBeVisible();
  fireEvent.click(screen.getByTitle("подробнее"));
  expect(screen.getByLabelText("current route")).toHaveTextContent("/app/reports/7");
});

it("map displays a request error and leaves polling isolated", () => {
  fake.error = Error("simulated failure");
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  render(screenMap());
  expect(screen.getByText("Ошибка загрузки заявок: simulated failure")).toBeVisible();
  expect(consoleError).toHaveBeenCalled();
});
