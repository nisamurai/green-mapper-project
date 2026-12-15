import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupAction, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarInput, SidebarInset, SidebarMenu, SidebarMenuAction, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarMenuSkeleton,
  SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem, SidebarProvider, SidebarRail, SidebarSeparator, SidebarTrigger,
} from "@/components/ui/sidebar";

const dimensions = vi.hoisted(() => ({ mobile: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => dimensions.mobile }));

beforeEach(() => {
  dimensions.mobile = false;
  document.cookie = "sidebar_state=; path=/; max-age=0";
});

it("desktop trigger, rail and keyboard shortcut toggle state and save a cookie", () => {
  const view = render(<SidebarProvider><SidebarTrigger /><SidebarRail /><Sidebar>Actions</Sidebar></SidebarProvider>);
  const sidebar = view.container.querySelector('[data-slot="sidebar"]');
  expect(sidebar).toHaveAttribute("data-state", "expanded");
  fireEvent.keyDown(window, { key: "b" });
  expect(sidebar).toHaveAttribute("data-state", "expanded");
  fireEvent.click(screen.getAllByRole("button", { name: "Toggle Sidebar" })[0]);
  expect(sidebar).toHaveAttribute("data-state", "collapsed");
  expect(document.cookie).toContain("sidebar_state=false");
  fireEvent.keyDown(window, { key: "b", ctrlKey: true });
  expect(sidebar).toHaveAttribute("data-state", "expanded");
  fireEvent.click(screen.getAllByRole("button", { name: "Toggle Sidebar" })[1]);
  expect(sidebar).toHaveAttribute("data-state", "collapsed");
  fireEvent.keyDown(window, { key: "b", metaKey: true });
  expect(sidebar).toHaveAttribute("data-state", "expanded");
  expect(document.cookie).toContain("sidebar_state=true");
});

it("a controlled sidebar requests a state change without mutating its prop", () => {
  const toggle = vi.fn();
  const click = vi.fn();
  const view = render(<SidebarProvider open={false} onOpenChange={toggle}>
    <SidebarTrigger onClick={click} /><Sidebar side="right" variant="inset" collapsible="icon">Controls</Sidebar>
  </SidebarProvider>);
  const sidebar = view.container.querySelector('[data-slot="sidebar"]');
  expect(sidebar).toHaveAttribute("data-collapsible", "icon");
  expect(sidebar).toHaveAttribute("data-side", "right");
  expect(sidebar).toHaveAttribute("data-variant", "inset");
  fireEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
  expect(toggle).toHaveBeenCalledWith(true);
  expect(click).toHaveBeenCalledOnce();
  expect(sidebar).toHaveAttribute("data-state", "collapsed");
});

it("a collapsible mobile sidebar opens its drawer and closes with Escape", async () => {
  dimensions.mobile = true;
  render(<SidebarProvider><SidebarTrigger /><Sidebar side="right">Mobile controls</Sidebar></SidebarProvider>);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
  expect(await screen.findByRole("dialog")).toHaveTextContent("Mobile controls");
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("always-open sidebar materializes groups, links and menu variants", () => {
  const view = render(<SidebarProvider defaultOpen={false}><Sidebar collapsible="none">
    <SidebarHeader>Header</SidebarHeader><SidebarInput aria-label="Search navigation" /><SidebarSeparator />
    <SidebarContent><SidebarGroup><SidebarGroupLabel>Group</SidebarGroupLabel>
      <SidebarGroupLabel asChild><h2>Accessible label</h2></SidebarGroupLabel>
      <SidebarGroupAction>New</SidebarGroupAction>
      <SidebarGroupAction asChild><a href="/new">New link</a></SidebarGroupAction>
      <SidebarGroupContent><SidebarMenu><SidebarMenuItem>
        <SidebarMenuButton isActive tooltip="Workspace">Active workspace</SidebarMenuButton>
        <SidebarMenuButton tooltip={{ children: "Hint" }} asChild><a href="/other">Other workspace</a></SidebarMenuButton>
        <SidebarMenuAction showOnHover>More</SidebarMenuAction>
        <SidebarMenuAction asChild><a href="/actions">Actions</a></SidebarMenuAction>
        <SidebarMenuBadge>2</SidebarMenuBadge><SidebarMenuSkeleton showIcon /><SidebarMenuSkeleton />
        <SidebarMenuSub><SidebarMenuSubItem>
          <SidebarMenuSubButton size="sm" isActive href="/compact">Compact</SidebarMenuSubButton>
          <SidebarMenuSubButton asChild size="md"><a href="/expanded">Expanded</a></SidebarMenuSubButton>
        </SidebarMenuSubItem></SidebarMenuSub>
      </SidebarMenuItem></SidebarMenu></SidebarGroupContent>
    </SidebarGroup></SidebarContent><SidebarFooter>Footer</SidebarFooter>
  </Sidebar><SidebarInset>Content</SidebarInset></SidebarProvider>);
  expect(screen.getByRole("heading", { name: "Accessible label" })).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Search navigation" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Active workspace" })).toHaveAttribute("data-active", "true");
  expect(screen.getByRole("link", { name: "Compact" })).toHaveAttribute("data-size", "sm");
  expect(screen.getByRole("link", { name: "Expanded" })).toHaveAttribute("data-size", "md");
  expect(view.container.querySelectorAll('[data-sidebar="menu-skeleton-icon"]')).toHaveLength(1);
  expect(screen.getByRole("main")).toHaveTextContent("Content");
});
