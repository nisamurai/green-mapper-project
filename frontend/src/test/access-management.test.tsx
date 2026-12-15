import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createContext, useContext, type ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccessMangment } from "@/routes/app/dashboard/access-managment";

type User = { id: string; name: string; email: string; role: string; hasAccessToMatureContent: boolean };
const state = vi.hoisted(() => ({
  key: undefined as ((index: number, prev: unknown[] | null) => string | null) | undefined,
  data: undefined as User[][] | undefined, size: 1, loading: false, validating: false,
  setSize: vi.fn(), mutate: vi.fn(), fetch: vi.fn(), toast: vi.fn(),
}));
vi.mock("swr/infinite", () => ({
  default: (getKey: typeof state.key) => {
    state.key = getKey;
    return { data: state.data, size: state.size, setSize: state.setSize, isLoading: state.loading, isValidating: state.validating, mutate: state.mutate };
  },
}));
vi.mock("@/lib/fetcher", () => ({ fetcher: state.fetch }));
vi.mock("sonner", () => ({
  toast: { promise: async (run: () => Promise<void>, options: { success: string; error: string }) => {
    try { await run(); state.toast(options.success); } catch { state.toast(options.error); }
  } },
}));
vi.mock("@/components/ui/combobox", () => {
  type Combo = {
    items: User[]; inputValue: string; onInputValueChange(value: string): void; onValueChange(value: User | null): void;
    filter(value: User): boolean; itemToStringLabel(value: User): string; isItemEqualToValue(a: User, b: User): boolean;
  };
  const ComboContext = createContext<Combo | null>(null);
  function Combobox({ children, ...props }: Combo & { children: ReactNode }) {
    return <ComboContext.Provider value={props}>{children}</ComboContext.Provider>;
  }
  function ComboboxInput({ placeholder }: { placeholder: string }) {
    const combo = useContext(ComboContext)!;
    return <input placeholder={placeholder} value={combo.inputValue} onChange={(e) => combo.onInputValueChange(e.target.value)} />;
  }
  function ComboboxList({ children, onScroll }: { children(item: User): ReactNode; onScroll(): void }) {
    const combo = useContext(ComboContext)!;
    return <div onScroll={onScroll} aria-label="user list">{combo.items.filter(combo.filter).map(children)}</div>;
  }
  function ComboboxItem({ value, children }: { value: User; children: ReactNode }) {
    const combo = useContext(ComboContext)!;
    return <button type="button" onClick={() => {
      if (combo.isItemEqualToValue(value, value)) {
        combo.onValueChange(value);
        combo.onInputValueChange(combo.itemToStringLabel(value));
      }
    }}>{children}</button>;
  }
  const Pass = ({ children }: { children: ReactNode }) => <>{children}</>;
  return { Combobox, ComboboxInput, ComboboxList, ComboboxItem, ComboboxContent: Pass, ComboboxEmpty: Pass };
});

const user = { id: "target", name: "Unit User", email: "unit@example.invalid", role: "admin", hasAccessToMatureContent: true };
const mount = () => render(<MemoryRouter><AccessMangment /></MemoryRouter>);

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.clearAllMocks();
  state.data = [[user]];
  state.size = 1;
  state.loading = false;
  state.validating = false;
  state.fetch.mockResolvedValue({ success: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("F_Role_3: debounces search and restarts the result list", () => {
  vi.useFakeTimers();
  mount();
  const search = screen.getByPlaceholderText("Найти пользователя...");
  fireEvent.change(search, { target: { value: "  Unit  " } });
  act(() => vi.advanceTimersByTime(299));
  expect(state.key?.(0, null)).not.toContain("searchParam");
  act(() => vi.advanceTimersByTime(1));
  expect(state.key?.(0, null)).toContain("searchParam=Unit");
  expect(state.key?.(1, [user])).toBeNull();
  expect(state.setSize).toHaveBeenLastCalledWith(1);
});

it.each([[{ success: true }, "Данные обновлены!"], [{ error: "simulated failure" }, "Не удалось обновить данные!"], [null, "Не удалось обновить данные!"]])("F_Role_4: saves both values or displays an error (%j)", async (response, outcome) => {
  state.fetch.mockResolvedValue(response);
  mount();
  const save = screen.getByRole("button", { name: "Сохранить" });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: /Unit User/ }));
  expect(save).toBeEnabled();
  expect(screen.getByRole("checkbox")).toBeChecked();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(save);
  await waitFor(() => expect(state.toast).toHaveBeenCalledWith(outcome));
  expect(state.fetch).toHaveBeenCalledWith("/users/target/change_access", expect.objectContaining({ method: "PUT", body: '{"role":"admin","matureContent":false}' }));
  expect(state.mutate).toHaveBeenCalledTimes(response && "success" in response ? 1 : 0);
});

it("changing the search after selecting a result clears the selection", async () => {
  mount();
  fireEvent.click(screen.getByRole("button", { name: /Unit User/ }));
  const search = screen.getByPlaceholderText("Найти пользователя...");
  expect((search as HTMLInputElement).value).toContain("unit@example.invalid");
  await act(async () => fireEvent.change(search, { target: { value: "Other" } }));
  expect(screen.getByRole("button", { name: "Сохранить" })).toBeDisabled();
});

it("near the bottom of a full page a new page is requested", () => {
  state.data = [Array.from({ length: 60 }, (_, index) => ({ ...user, id: String(index) }))];
  mount();
  fireEvent.scroll(screen.getByLabelText("user list"));
  expect(state.setSize).toHaveBeenCalledWith(2);
});
