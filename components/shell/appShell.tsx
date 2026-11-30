import type { ReactNode } from "react";
import { MobileNavFrame } from "./mobileNavFrame";
import { SideNav } from "./sideNav";

interface AppShellProps {
  topBar: ReactNode;
  children: ReactNode;
}

export const AppShell = ({ topBar, children }: AppShellProps) => {
  return (
    <MobileNavFrame topBar={topBar} nav={<SideNav />}>
      {children}
    </MobileNavFrame>
  );
};
