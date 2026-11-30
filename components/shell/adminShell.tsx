import type { ReactNode } from "react";
import { MobileNavFrame } from "./mobileNavFrame";
import { AdminSideNav } from "./adminSideNav";

interface AdminShellProps {
  topBar: ReactNode;
  children: ReactNode;
}

export const AdminShell = ({ topBar, children }: AdminShellProps) => {
  return (
    <MobileNavFrame topBar={topBar} nav={<AdminSideNav />}>
      {children}
    </MobileNavFrame>
  );
};
