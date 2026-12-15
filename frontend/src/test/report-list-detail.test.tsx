import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DashboardReports } from "@/routes/app/dashboard/reports";
import { DashboardViewReport } from "@/routes/app/dashboard/view-report";
import { DashboardReportsPanel } from "@/routes/app/dashboard/reports-panel";

const state = vi.hoisted(() => ({
  user: undefined as { role: string; hasAccessToMatureContent: boolean } | undefined,
  card: undefined as Record<string, unknown> | undefined,
  pages: undefined as Record<string, unknown>[][] | undefined,
  key: undefined as ((index: number, prev: unknown[] | null) => string | null) | undefined,
  error: undefined as Error | undefined,
  loading: false,
  validating: false,
  observer: undefined as ((entries: { isIntersecting: boolean }[]) => void) | undefined,
  mutate: vi.fn(), setSize: vi.fn(), fetch: vi.fn(), toast: vi.fn(), disconnect: vi.fn(),
}));
vi.mock("swr", () => ({
  default: (key: string) => key === "/users/me" ? { data: state.user } : {
    data: state.card, error: state.error, isLoading: state.loading, mutate: state.mutate,
  },
  mutate: state.mutate,
}));
vi.mock("swr/infinite", () => ({
  default: (getKey: typeof state.key) => {
    state.key = getKey;
    return { data: state.pages, setSize: state.setSize, isValidating: state.validating, isLoading: state.loading, error: state.error };
  },
}));
vi.mock("@/lib/fetcher", () => ({ fetcher: state.fetch }));
vi.mock("sonner", () => ({
  toast: {
    success: state.toast, error: state.toast,
    promise: async (operation: () => Promise<unknown>, options: { success: string; error: string | ((error: Error) => string) }) => {
      try { await operation(); state.toast(options.success); }
      catch (error) { state.toast(typeof options.error === "function" ? options.error(error as Error) : options.error); }
    },
  },
}));
vi.mock("@/components/data-picker", () => ({
  DatePickerInput: ({ onChange, onDateChange }: { onChange?: (date: Date) => void; onDateChange?: (date: Date) => void }) =>
    <button onClick={() => (onChange ?? onDateChange)?.(new Date("2026-01-03T00:00:00Z"))}>Set fixture date</button>,
}));

const card = { issueId: 7, shortDescription: "Tree", detailedDescription: null, address: "Street", latitude: "0", longitude: "0",
  createdAt: "2026-01-01T00:00:00.000Z", expectedResolutionDate: null, statusName: "Status", typeName: "Road",
  userName: "Unit User", userPoints: 2, statusId: 1, matureContent: false, links: [] };

function Location() {
  const { pathname } = useLocation();
  return <output aria-label="destination">{pathname}</output>;
}
function mount(Component: () => React.JSX.Element) {
  return render(<MemoryRouter initialEntries={["/app/reports/7"]}>
    <Routes>
      <Route path="/app/reports/:id" element={<Component />} />
      <Route path="*" element={<Location />} />
    </Routes>
  </MemoryRouter>);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VITE_MINIO_BASE_URL", "");
  vi.stubGlobal("IntersectionObserver", class {
    constructor(observer: typeof state.observer) { state.observer = observer; }
    observe() {}
    disconnect = state.disconnect;
  });
  state.user = undefined;
  state.card = card;
  state.pages = undefined;
  state.error = undefined;
  state.loading = false;
  state.validating = false;
  state.fetch.mockResolvedValue({ success: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState({}, "", "/");
});

it("F_List_3: requests page offsets and stops at an empty previous page", () => {
  window.history.replaceState({}, "", "/?showMyOnly=true");
  const view = mount(DashboardReports);
  expect(state.key?.(2, null)).toContain("limit=20&skip=40&showMyOnly=true");
  expect(state.key?.(3, [])).toBeNull();
  act(() => state.observer?.([{ isIntersecting: false }]));
  expect(state.setSize).not.toHaveBeenCalled();
  act(() => state.observer?.([{ isIntersecting: true }]));
  expect(state.setSize.mock.calls[0][0](2)).toBe(3);
  view.unmount();
  expect(state.disconnect).toHaveBeenCalled();
});

it("F_List_2/4/5: filter changes reset to first page and dangerous toggle requires access", () => {
  state.user = { role: "user", hasAccessToMatureContent: true };
  state.pages = [[card]];
  mount(DashboardReports);
  expect(screen.getByText("Tree")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Мои заявки" }));
  expect(state.key?.(0, null)).toContain("showMyOnly=true");
  fireEvent.click(screen.getByRole("checkbox", { name: "Только опасные заявки" }));
  expect(state.key?.(0, null)).toContain("showMatureOnly=true");
  fireEvent.click(screen.getByRole("button", { name: "Все заявки" }));
  expect(state.key?.(0, null)).toContain("showMyOnly=false");
  expect(state.setSize).toHaveBeenCalledTimes(3);
  state.setSize.mockClear();
  act(() => state.observer?.([{ isIntersecting: true }]));
  expect(state.setSize).not.toHaveBeenCalled();
});

it("without mature access checkbox is hidden and in-flight pages are not requested again", () => {
  state.validating = true;
  mount(DashboardReports);
  expect(screen.queryByRole("checkbox")).toBeNull();
  act(() => state.observer?.([{ isIntersecting: true }]));
  expect(state.setSize).not.toHaveBeenCalled();
});

it.each([[1, true], [2, true], [3, true], [4, true], [5, false]])("F_View_5: map action for status %d and coordinates (0, 0)", (statusId, enabled) => {
  state.card = { ...card, statusId, matureContent: true };
  const open = vi.spyOn(window, "open").mockImplementation(() => null);
  mount(DashboardViewReport);
  const button = screen.getByRole("button", { name: enabled ? "Показать на карте" : "Заявка на валидации" });
  if (enabled) {
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(open).toHaveBeenCalledWith("/app?issueId=7&longitude=0&latitude=0", "_blank");
  } else {
    expect(button).toBeDisabled();
    expect(open).not.toHaveBeenCalled();
  }
});

it("F_View_4: gallery cycles through photos and closes", () => {
  state.card = { ...card, links: ["/a.png", "/b.png"] };
  mount(DashboardViewReport);
  fireEvent.click(screen.getByAltText("Фото 1"));
  expect(screen.getByAltText("Просмотр")).toHaveAttribute("src", "/a.png");
  fireEvent.click(screen.getByRole("button", { name: "<" }));
  expect(screen.getByAltText("Просмотр")).toHaveAttribute("src", "/b.png");
  fireEvent.click(screen.getByRole("button", { name: ">" }));
  expect(screen.getByAltText("Просмотр")).toHaveAttribute("src", "/a.png");
  fireEvent.click(screen.getByRole("button", { name: "✕" }));
  expect(screen.queryByAltText("Просмотр")).toBeNull();
});

it.each(["error", "missing", "no coordinates"])("detail presentation: %s", (mode) => {
  if (mode === "error") state.error = Error("simulated failure");
  if (mode === "missing") state.card = undefined;
  if (mode === "no coordinates") state.card = { ...card, latitude: null, longitude: null };
  mount(DashboardViewReport);
  if (mode === "error" || mode === "missing") {
    expect(screen.getByText(mode === "error" ? "Ошибка при загрузке заявки" : "Заявка не найдена")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Вернуться к списку заявок" }));
    expect(screen.getByLabelText("destination")).toHaveTextContent("/reports");
  } else {
    expect(screen.queryByRole("button", { name: "Показать на карте" })).toBeNull();
    expect(screen.queryByText("Фотографии")).toBeNull();
  }
});

it("F_Moderation_9: a staff user updates the mature flag and refreshes the report", async () => {
  state.user = { role: "operator", hasAccessToMatureContent: false };
  mount(DashboardViewReport);
  const toggle = screen.getByRole("checkbox");
  fireEvent.click(toggle);
  await waitFor(() => expect(state.fetch).toHaveBeenCalledWith("/reports/7/matureContent", expect.objectContaining({ method: "PUT", body: '{"matureContent":true}' })));
  expect(state.mutate).toHaveBeenCalled();
});

it("moderation panel requests an additional page and stops on empty results", () => {
  state.user = { role: "operator", hasAccessToMatureContent: false };
  state.pages = [[]];
  mount(DashboardReportsPanel);
  expect(state.key?.(1, null)).toContain("skip=20");
  expect(state.key?.(2, [])).toBeNull();
  act(() => state.observer?.([{ isIntersecting: true }]));
  expect(state.setSize).not.toHaveBeenCalled();
});

it.each([
  ["admin", 1, "Начать рассмотрение", 2],
  ["admin", 3, "Вернуть в обработку", 1],
  ["operator", 2, "Пометить как выполненную", 3],
  ["operator", 1, "Отклонить", 4],
] as const)("F_Moderation_3–7: %s sees action for state %i", async (role, statusId, button, target) => {
  state.user = { role, hasAccessToMatureContent: true };
  state.pages = [[{ ...card, statusId, expectedResolutionDate: statusId === 3 ? "2026-01-03T00:00:00Z" : null, matureContent: statusId === 3 }]];
  mount(DashboardReportsPanel);
  fireEvent.click(screen.getByRole("checkbox", { name: "Только опасные заявки" }));
  expect(state.key?.(0, null)).toContain("showMatureOnly=true");
  fireEvent.click(screen.getByRole("button", { name: button }));
  await waitFor(() => expect(state.toast).toHaveBeenCalledWith("Статус заявки #7 изменен."));
  expect(state.fetch).toHaveBeenCalledWith("/reports/7/status", expect.objectContaining({ method: "PUT", body: JSON.stringify({ statusId: target }) }));
  expect(state.mutate).toHaveBeenCalled();
});

it.each(["success", "rejected", "empty", "network", "unknown error"])("staff deletion handles %s", async (mode) => {
  state.user = { role: "admin", hasAccessToMatureContent: false };
  state.pages = [[{ ...card, statusId: 4, createdAt: null }]];
  const messages = { success: "Заявка #7 успешно удалена.", rejected: "Ошибка: denied", empty: "Ошибка: Неизвестная ошибка", network: "Ошибка: offline", "unknown error": "Ошибка: Ошибка сети." };
  if (mode === "rejected") state.fetch.mockResolvedValue({ error: "denied" });
  if (mode === "empty") state.fetch.mockResolvedValue(null);
  if (mode === "network") state.fetch.mockRejectedValue(Error("offline"));
  if (mode === "unknown error") state.fetch.mockRejectedValue(Error());
  mount(DashboardReportsPanel);
  fireEvent.click(screen.getByRole("button", { name: "Удалить" }));
  await waitFor(() => expect(state.toast).toHaveBeenCalledWith(messages[mode as keyof typeof messages]));
  expect(state.fetch).toHaveBeenCalledWith("/reports/7", { method: "DELETE" });
  expect(state.mutate).toHaveBeenCalledTimes(mode === "success" ? 1 : 0);
});

it.each(["reject", "empty", "throw", "unknown error"])("staff status mutation handles %s", async (mode) => {
  state.user = { role: "operator", hasAccessToMatureContent: false };
  state.pages = [[card]];
  const messages = { reject: "Ошибка: denied", empty: "Ошибка: Неизвестная ошибка", throw: "Ошибка: offline", "unknown error": "Ошибка: Ошибка сети." };
  if (mode === "reject") state.fetch.mockResolvedValue({ error: "denied" });
  if (mode === "empty") state.fetch.mockResolvedValue(null);
  if (mode === "throw") state.fetch.mockRejectedValue(Error("offline"));
  if (mode === "unknown error") state.fetch.mockRejectedValue(Error());
  mount(DashboardReportsPanel);
  fireEvent.click(screen.getByRole("button", { name: "Отклонить" }));
  await waitFor(() => expect(state.toast).toHaveBeenCalledWith(messages[mode as keyof typeof messages]));
  expect(state.mutate).not.toHaveBeenCalled();
});

it.each(["loading", "failed"])("reports panel renders the %s state", (mode) => {
  state.loading = mode === "loading";
  state.error = mode === "failed" ? Error("fixture error") : undefined;
  mount(DashboardReportsPanel);
  expect(screen.getByText(mode === "loading" ? "Загрузка заявок..." : "Ошибка загрузки: fixture error")).toBeInTheDocument();
});

it.each(["success", "error", "no response"])("F_Moderation_10: date change %s", async (mode) => {
  state.user = { role: "superAdmin", hasAccessToMatureContent: false };
  state.card = { ...card, matureContent: true, userName: null, typeName: null, statusName: null, userPoints: null,
    createdAt: null, detailedDescription: "Details", expectedResolutionDate: "2026-01-02T00:00:00Z" };
  if (mode === "error") state.fetch.mockResolvedValue({ error: "denied" });
  if (mode === "no response") state.fetch.mockResolvedValue(null);
  mount(DashboardViewReport);
  expect(screen.getByText("Аноним")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Set fixture date" }));
  await waitFor(() => expect(state.fetch).toHaveBeenCalledWith("/reports/7/expectedResolutionDate", expect.objectContaining({ method: "PUT" })));
  expect(state.mutate).toHaveBeenCalledTimes(mode === "success" ? 1 : 0);
});
