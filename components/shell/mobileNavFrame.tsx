"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";

interface MobileNavFrameProps {
  topBar: ReactNode;
  nav: ReactNode;
  children: ReactNode;
}

// From md up this is the plain shell: top bar, side nav, page. Below it the
// side nav is a drawer opened from a menu button, so the page gets the width.
export const MobileNavFrame = ({ topBar, nav, children }: MobileNavFrameProps) => {
  const [isNavOpen, setIsNavOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => setIsNavOpen(false), [pathname]);

  useEffect(() => {
    if (!isNavOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && setIsNavOpen(false);
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isNavOpen]);

  return (
    <div className="flex h-dvh flex-col bg-surfaceGray">
      <div className="flex flex-none items-stretch">
        <button
          type="button"
          aria-label="Open menu"
          aria-expanded={isNavOpen}
          onClick={() => setIsNavOpen(true)}
          className="flex w-12 flex-none flex-col items-center justify-center gap-1 border-b border-borderGray bg-surface md:hidden"
        >
          <span className="h-0.5 w-5 bg-ink" />
          <span className="h-0.5 w-5 bg-ink" />
          <span className="h-0.5 w-5 bg-ink" />
        </button>
        <div className="min-w-0 flex-1">{topBar}</div>
      </div>
      <div className="flex min-h-0 flex-1 [&>*]:min-w-0 max-md:[&_main]:m-2 max-md:[&_main]:p-3">
        <div
          className={
            isNavOpen
              ? "fixed inset-y-0 left-0 z-40 flex overflow-y-auto md:contents"
              : "hidden md:contents"
          }
        >
          {nav}
        </div>
        {isNavOpen && (
          <div
            aria-hidden="true"
            onClick={() => setIsNavOpen(false)}
            className="fixed inset-0 z-30 bg-inkStatic/40 md:hidden"
          />
        )}
        {children}
      </div>
    </div>
  );
};
