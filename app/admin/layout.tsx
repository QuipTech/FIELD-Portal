"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { LoadingSpinner } from "@/components/ui/loadingSpinner";
import { usePermissions } from "@/lib/auth/usePermissions";
import { PERMISSIONS } from "@/lib/auth/permissionCodes";
import { useSupportStaffAccess } from "@/lib/hooks/useSupportStaffAccess";

// The admin portal is for the platform administrator and QuipTech support
// staff; anyone else is sent to their dashboard. The API enforces the same,
// so this only keeps them off screens that would show nothing.
const AdminLayout = ({ children }: { children: ReactNode }) => {
  const router = useRouter();
  const { isLoaded, can } = usePermissions();
  const staff = useSupportStaffAccess();
  const isPlatformAdmin = isLoaded && can(PERMISSIONS.managePlatform);
  const isAllowed = isPlatformAdmin || staff.isStaff;
  const isRefused = isLoaded && staff.isLoaded && !isAllowed;

  useEffect(() => {
    if (isRefused) router.replace("/dashboard");
  }, [isRefused, router]);

  if (!isAllowed) {
    return (
      <div className="flex h-dvh items-center justify-center bg-surfaceGray">
        <LoadingSpinner size="md" />
      </div>
    );
  }
  return <>{children}</>;
};

export default AdminLayout;
