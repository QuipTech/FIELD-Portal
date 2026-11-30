import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ThemeToggleButton } from "./themeToggleButton";
import { UserMenu, type UserMenuItem } from "./userMenu";
import { NotificationBell } from "./notificationBell";

interface TopBarProps {
  children?: ReactNode;
  actions?: ReactNode;
  logoHref?: string;
  userInitials?: string;
  userName?: string;
  userRoleLabel?: string;
  userMenuItems?: UserMenuItem[];
  showThemeToggle?: boolean;
}

export const TopBar = ({
  children,
  actions,
  logoHref = "/dashboard",
  userInitials,
  userName,
  userRoleLabel,
  userMenuItems,
  showThemeToggle = true,
}: TopBarProps) => {
  return (
    <div className="flex h-14 flex-none items-center max-md:h-auto max-md:min-h-14 max-md:flex-wrap max-md:py-2 gap-3.5 border-b border-borderGray bg-surface px-4 max-md:gap-2 max-md:px-2">
      <Link href={logoHref} className="flex flex-none items-center gap-2 max-sm:hidden">
        <Image src="/quiptechFieldLogo.png" alt="QuipTech FIELD" width={140} height={47} className="h-5 w-auto dark:brightness-0 dark:invert" />
      </Link>
      {children}
      {/* On a phone a page's actions take their own row, under the rest. */}
      <div className="ml-auto flex items-center gap-3 max-sm:contents">
        {actions ? (
          <div className="flex items-center gap-3 max-sm:order-last max-sm:w-full max-sm:flex-wrap max-sm:justify-end max-sm:gap-2 max-sm:empty:hidden">
            {actions}
          </div>
        ) : null}
        <div className="flex items-center gap-3 max-sm:ml-auto max-sm:gap-1.5">
          {/* Every page with a top bar is signed in, so the bell is always here. */}
          <NotificationBell />
          {showThemeToggle && <ThemeToggleButton />}
          {/* Bell, theme and user menu sit in the same place on every page. */}
          <UserMenu initials={userInitials} name={userName} roleLabel={userRoleLabel} items={userMenuItems} />
        </div>
      </div>
    </div>
  );
};
