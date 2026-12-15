import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppLayout } from "@/components/app-layout";
import { DashboardLayout } from "@/components/dashboard-layout";
import { ThemeProvider, useTheme } from "@/components/theme-provider";

const fixture = vi.hoisted(() => ({
  session: null as { user: { id: string } } | null,
  error: null as Error | null, pending: false,
  role: undefined as string | undefined, signOut: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  authClient: { useSession: () => ({ data: fixture.session, isPending: fixture.pending, error: fixture.error }), signOut: fixture.signOut },
}));
vi.mock("swr", () => ({
  default: () => ({ data: fixture.role ? { name: "Unit", points: 2, role: fixture.role } : undefined }),
}));

function Location() {
  const { pathname, search } = useLocation();
  return <output aria-label="destination">{pathname + search}</output>;
}
function mount() {
  return render(<MemoryRouter initialEntries={["/app/dashboard/profile?panel=1#heading"]}>
    <Routes>
      <Route path="/app" element={<AppLayout />}>
        <Route index element={<p>Map</p>} />
        <Route path="dashboard" element={<DashboardLayout />}>
          <Route path="profile" element={<p>Private account</p>} />
        </Route>
      </Route>
      <Route path="*" element={<Location />} />
    </Routes>
  </MemoryRouter>);
}
function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  return <button onClick={() => setTheme("light")}>{theme}</button>;
}

beforeEach(() => {
  vi.clearAllMocks();
  fixture.session = null;
  fixture.error = null;
  fixture.pending = false;
  fixture.role = undefined;
  fixture.signOut.mockResolvedValue({});
  vi.stubGlobal("matchMedia", vi.fn().mockImplementation(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

it("F_Login_4: guard redirects to login and includes the original query and hash", async () => {
  mount();
  expect(await screen.findByLabelText("destination")).toHaveTextContent("/auth/login?redirect=%2Fapp%2Fdashboard%2Fprofile%3Fpanel%3D1%23heading");
});

it.each([["user", false], ["admin", false], ["operator", false], ["superAdmin", true], ["unknown", false], [undefined, false]])("F_Role_2: access menu visibility for %s", (role, available) => {
  fixture.role = role;
  fixture.session = { user: { id: "current" } };
  mount();
  expect(screen.getByText("Private account")).toBeInTheDocument();
  expect(Boolean(screen.queryByText("Панель управления доступом"))).toBe(available);
});

it("F_Login_5: sign-out completes before leaving the account", async () => {
  fixture.session = { user: { id: "current" } };
  fixture.role = "user";
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Выйти" }));
  expect(fixture.signOut).toHaveBeenCalledOnce();
  expect(await screen.findByLabelText("destination")).toHaveTextContent("/");
});

it("loading and session errors do not render protected content", () => {
  fixture.pending = true;
  const first = mount();
  expect(screen.queryByText("Private account")).toBeNull();
  first.unmount();
  fixture.pending = false;
  fixture.error = Error("session failed");
  mount();
  expect(screen.getByText("Error: session failed")).toBeInTheDocument();
  expect(screen.queryByText("Private account")).toBeNull();
});

it.each([true, false])("stores theme changes and follows the system setting (%s)", (dark) => {
  vi.mocked(matchMedia).mockImplementation(() => ({ matches: dark } as MediaQueryList));
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  expect(document.documentElement).toHaveClass(dark ? "dark" : "light");
  fireEvent.click(screen.getByRole("button", { name: "system" }));
  expect(localStorage.getItem("vite-ui-theme")).toBe("light");
  expect(document.documentElement).toHaveClass("light");
});
