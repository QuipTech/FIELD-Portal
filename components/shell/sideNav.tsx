"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Icon, type IconName } from "../icons/icon";
import { LogoutButton } from "./logoutButton";
import { NavUnreadBadge } from "./navUnreadBadge";
import { useUnreadCaseCount } from "@/lib/hooks/useUnreadCaseCount";
import { useSupportStaffAccess } from "@/lib/hooks/useSupportStaffAccess";
import { usePermissions } from "@/lib/auth/usePermissions";
import { PERMISSIONS } from "@/lib/auth/permissionCodes";
import { usePersonalBilling } from "@/lib/hooks/usePersonalBilling";

interface NavLink {
  href: string;
  label: string;
  icon: IconName;
}

// Only when the organisation has it turned on and the person may see it.
const MACHINE_CONTROL_LINK: NavLink = { href: "/machine-control", label: "Machine Control", icon: "broadcast" };
const BILLING_HREF = "/settings/billing";

const primaryLinks: NavLink[] = [
  { href: "/dashboard", label: "Dashboard", icon: "grid" },
  { href: "/machines", label: "Machines", icon: "truck" },
  MACHINE_CONTROL_LINK,
  { href: "/knowledge", label: "Knowledge", icon: "book" },
  { href: "/assistant", label: "AI assistant", icon: "spark" },
  { href: "/cases", label: "Support cases", icon: "life" },
  { href: BILLING_HREF, label: "Billing", icon: "card" },
];

const NavItem = ({ href, label, icon, active, badgeCount = 0 }: NavLink & { active: boolean; badgeCount?: number }) => (
  <Link
    href={href}
    className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-[15px] transition-colors ${
      active ? "bg-white/[0.16] font-medium text-white" : "text-white/75 hover:bg-white/10"
    }`}
  >
    <Icon name={icon} className={active ? "stroke-white" : "stroke-white/60"} />
    <span className="truncate">{label}</span>
    {label && <NavUnreadBadge count={badgeCount} />}
  </Link>
);

// Support staff's assigned cases are listed here too, so its badge counts both.
const CASES_HREF = "/cases";

export const SideNav = () => {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const unreadCaseCount = useUnreadCaseCount("customer");
  const { isStaff, isAdmin } = useSupportStaffAccess();
  // The admin's queue lives in the admin portal; here only assigned cases count.
  const staffCaseCount = useUnreadCaseCount("staff", isStaff && !isAdmin);
  const { can, machineControlEnabled } = usePermissions();
  const showMachineControl = machineControlEnabled && can(PERMISSIONS.viewMachineControl);
  const canManageBilling = can(PERMISSIONS.manageBilling);
  // Billing is for organisation admins, unless every user pays their own
  // subscription (REQUIRE_USER_SUBSCRIPTION), when everyone needs it.
  const personal = usePersonalBilling(!canManageBilling);
  const showBilling = canManageBilling || personal.status?.userSubscriptionRequired === true;
  const links = primaryLinks.filter(
    (link) =>
      (link.href !== BILLING_HREF || showBilling) && (link.href !== MACHINE_CONTROL_LINK.href || showMachineControl),
  );

  return (
    <div
      className={`flex flex-none flex-col gap-0.5 rounded-r-[18px] bg-gradient-to-b from-brandDeep to-[#221C52] p-3 pt-3 transition-[width] duration-150 ${
        collapsed ? "w-16" : "w-[216px]"
      }`}
    >
      <button
        type="button"
        aria-label={collapsed ? "Expand menu" : "Collapse menu"}
        onClick={() => setCollapsed((value) => !value)}
        className="mb-1.5 ml-0.5 flex h-[30px] w-[30px] items-center justify-center rounded-lg text-white/55 hover:bg-white/10"
      >
        <Icon name="panel" className="stroke-current" />
      </button>
      {links.map((link) => (
        <NavItem
          key={link.href}
          {...link}
          label={collapsed ? "" : link.label}
          active={pathname.startsWith(link.href)}
          badgeCount={link.href === CASES_HREF ? unreadCaseCount + staffCaseCount : 0}
        />
      ))}
      <div className="mt-auto flex flex-col gap-0.5 border-t border-white/[0.16] pt-2.5">
        {can(PERMISSIONS.managePlatform) && (
          <NavItem href="/admin/dashboard" label={collapsed ? "" : "Admin portal"} icon="shield" active={false} />
        )}
        <NavItem
          href="/settings"
          label={collapsed ? "" : "Settings"}
          icon="settings"
          active={pathname.startsWith("/settings") && !pathname.startsWith("/settings/billing")}
        />
        <LogoutButton
          className="flex items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-[15px] text-white/75 transition-colors hover:bg-white/10"
          iconClassName="stroke-white/60"
          label={collapsed ? "" : "Log out"}
        />
      </div>
    </div>
  );
};
