import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Login } from "@/routes/auth/login";
import { TwoFactor } from "@/routes/auth/two-factor";

const auth = vi.hoisted(() => ({ login: vi.fn(), send: vi.fn(), verify: vi.fn(), toast: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  authClient: { signIn: { email: auth.login }, twoFactor: { sendOtp: auth.send, verifyOtp: auth.verify } },
}));
vi.mock("sonner", () => ({ toast: auth.toast }));

function Location() {
  const { pathname, search } = useLocation();
  return <output aria-label="destination">{pathname + search}</output>;
}
function mount(path: string) {
  return render(<MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/auth">
        <Route path="login" element={<Login />} />
        <Route path="2fa" element={<TwoFactor />} />
      </Route>
      <Route path="*" element={<Location />} />
    </Routes>
  </MemoryRouter>);
}

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  auth.send.mockResolvedValue({ error: null });
  auth.verify.mockResolvedValue({ error: null });
});
afterEach(() => vi.useRealTimers());

function submitLogin() {
  fireEvent.change(screen.getByLabelText("Почта"), { target: { value: "unit@example.invalid" } });
  fireEvent.change(screen.getByLabelText("Пароль"), { target: { value: "Password123" } });
  fireEvent.click(screen.getByRole("button", { name: "Войти" }));
}

it.each([["/auth/login", "/app"], ["/auth/login?redirect=%2Ftarget", "/target"]])("F_Login_1: accepted login goes to %s", async (path, target) => {
  auth.login.mockImplementation(async (_params, { onSuccess }) => {
    await onSuccess({ data: {} });
    return { error: null };
  });
  mount(path);
  submitLogin();
  expect(await screen.findByLabelText("destination")).toHaveTextContent(target);
  expect(auth.login).toHaveBeenCalledWith(expect.objectContaining({ callbackURL: target }), expect.anything());
});

it.each([["INVALID_EMAIL_OR_PASSWORD", "Неправильный логин или пароль!"], ["OTHER", "Ошибка"]])("F_Login_2: error %s retains fields", async (code, message) => {
  auth.login.mockResolvedValue({ error: { code } });
  mount("/auth/login");
  submitLogin();
  await waitFor(() => expect(auth.toast).toHaveBeenCalledWith(message));
  expect(screen.getByLabelText("Почта")).toHaveValue("unit@example.invalid");
  expect(screen.getByLabelText("Пароль")).toHaveValue("Password123");
  expect(screen.queryByLabelText("destination")).toBeNull();
});

it("F_Login_6: login needing a second factor opens code entry", async () => {
  auth.login.mockImplementation(async (_params, { onSuccess }) => {
    await onSuccess({ data: { twoFactorRedirect: true } });
    return { error: null };
  });
  mount("/auth/login?redirect=%2Ftarget");
  submitLogin();
  expect(await screen.findByLabelText("Код")).toBeInTheDocument();
  expect(sessionStorage.getItem("postLoginRedirect")).toBe("/target");
  expect(auth.send).toHaveBeenCalledTimes(1);
});

it.each([["/auth/2fa?redirect=%2Ftarget", null, "/target"], ["/auth/2fa", "/saved", "/saved"], ["/auth/2fa", null, "/app"]])("F_Login_7: accepted OTP returns to %s", async (path, saved, target) => {
  if (saved) sessionStorage.setItem("postLoginRedirect", saved);
  mount(path);
  fireEvent.change(screen.getByLabelText("Код"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Подтвердить" }));
  expect(await screen.findByLabelText("destination")).toHaveTextContent(target);
  expect(auth.verify).toHaveBeenCalledWith({ code: "123456" });
  expect(sessionStorage.getItem("postLoginRedirect")).toBeNull();
});

it("F_Login_8: invalid OTP remains entered", async () => {
  auth.verify.mockResolvedValue({ error: {} });
  mount("/auth/2fa");
  fireEvent.change(screen.getByLabelText("Код"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Подтвердить" }));
  await waitFor(() => expect(auth.toast).toHaveBeenCalledWith("Неверный код"));
  expect(screen.getByLabelText("Код")).toHaveValue("123456");
  expect(screen.queryByLabelText("destination")).toBeNull();
});

it.each([[{ status: 429, retryAfterSeconds: 1, message: "Подождите" }, 1], [{ status: 429 }, 60], [{ status: 500 }, 0]])("F_Login_9: resend error %j", async (error, seconds) => {
  vi.useFakeTimers();
  auth.send.mockResolvedValueOnce({ error });
  mount("/auth/2fa");
  await act(async () => {});
  expect(auth.toast).toHaveBeenCalledWith("message" in error ? error.message : "Не удалось отправить код");
  const button = screen.getByRole("button", { name: /^Отправить код ещё раз/ });
  if (seconds > 0) {
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent(String(seconds));
    for (let second = 0; second < seconds; second++) act(() => vi.advanceTimersByTime(1000));
  }
  expect(button).toBeEnabled();
  await act(async () => fireEvent.click(button));
  expect(auth.send).toHaveBeenCalledTimes(2);
  expect(button).toBeDisabled();
});
