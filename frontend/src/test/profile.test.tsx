import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { DashboardProfile } from "@/routes/app/dashboard/profile";
import { getRoleLabel } from "@/lib/utils";

const mock = vi.hoisted(() => ({
  user: undefined as { name: string; role: string; points: number; twoFactorEnabled: boolean } | undefined,
  session: null as { user: { twoFactorEnabled: boolean } } | null,
  refetch: vi.fn(), mutate: vi.fn(), enable: vi.fn(), disable: vi.fn(), toast: vi.fn(),
}));
vi.mock("swr", () => ({ default: () => ({ data: mock.user, mutate: mock.mutate }) }));
vi.mock("@/lib/auth", () => ({ authClient: { useSession: () => ({ data: mock.session, refetch: mock.refetch }), twoFactor: { enable: mock.enable, disable: mock.disable } } }));
vi.mock("sonner", () => ({ toast: mock.toast }));

beforeEach(() => {
  vi.resetAllMocks();
  mock.user = { name: "Unit User", role: "operator", points: 2, twoFactorEnabled: false };
  mock.session = null;
  mock.enable.mockResolvedValue({ error: null });
  mock.disable.mockResolvedValue({ error: null });
});

it.each([["user", "Пользователь"], ["operator", "Оператор"], ["admin", "Админ"], ["superAdmin", "Главный админ"], ["unknown", "Пользователь"]])("F_Profile_1: role %s has a label", (role, label) => {
  expect(getRoleLabel(role)).toBe(label);
});

it("F_Profile_1: profile renders name, role and points or loading placeholders", () => {
  const view = render(<DashboardProfile />);
  expect(screen.getByText("Unit User")).toBeInTheDocument();
  expect(screen.getByText("Статус: Оператор")).toBeInTheDocument();
  expect(screen.getByText("Рейтинг: 2")).toBeInTheDocument();
  mock.user = undefined;
  view.rerender(<DashboardProfile />);
  expect(screen.getByText("Рейтинг: Загрузка...")).toBeInTheDocument();
});

it.each([false, true])("F_Profile_3: set second factor when it is %s", async (enabled) => {
  mock.session = { user: { twoFactorEnabled: enabled } };
  render(<DashboardProfile />);
  const button = screen.getByRole("button", { name: enabled ? "Выключить 2FA" : "Включить 2FA" });
  const password = screen.getByPlaceholderText("Введите пароль");
  fireEvent.click(button);
  expect(mock.toast).toHaveBeenCalledWith("Введите пароль");
  expect(mock.enable).not.toHaveBeenCalled();
  expect(mock.disable).not.toHaveBeenCalled();
  fireEvent.change(password, { target: { value: "Password123" } });
  fireEvent.click(button);
  await waitFor(() => expect(mock.toast).toHaveBeenCalledWith(enabled ? "2FA выключена" : "2FA включена"));
  expect(enabled ? mock.disable : mock.enable).toHaveBeenCalledWith({ password: "Password123" });
  expect(mock.refetch).toHaveBeenCalledOnce();
  expect(mock.mutate).toHaveBeenCalledOnce();
  expect(password).toHaveValue("");
});

it("F_Profile_3: rejected password keeps the form and does not refresh the account", async () => {
  mock.enable.mockResolvedValue({ error: {} });
  render(<DashboardProfile />);
  const password = screen.getByPlaceholderText("Введите пароль");
  fireEvent.change(password, { target: { value: "bad" } });
  fireEvent.click(screen.getByRole("button", { name: "Включить 2FA" }));
  await waitFor(() => expect(mock.toast).toHaveBeenCalledWith("Не удалось обновить 2FA"));
  expect(password).toHaveValue("bad");
  expect(mock.refetch).not.toHaveBeenCalled();
});
