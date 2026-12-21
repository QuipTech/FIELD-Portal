import Link from "next/link";

export type MachineTab = "components" | "history" | "documents" | "machine-app" | "tracking" | "config-history" | "manuals" | "cases";

interface MachineTabsProps {
  machineId: string;
  active: MachineTab;
  // Null while it loads or when it couldn't be counted.
  openCaseCount: number | null;
  // The Machine app tab: only with Machine Control on and permission to see it.
  showMachineApp?: boolean;
  // The Tracking tab: Machine Control on, permission, and the organisation's own machine.
  showTracking?: boolean;
}

// Every tab stays inside the machine page; a case row then opens the case.
export const MachineTabs = ({ machineId, active, openCaseCount, showMachineApp = true, showTracking = false }: MachineTabsProps) => {
  const allTabs: { key: MachineTab; label: string; href: string }[] = [
    { key: "components", label: "Components", href: `/machines/${machineId}` },
    { key: "history", label: "History", href: `/machines/${machineId}/history` },
    { key: "documents", label: "Documents", href: `/machines/${machineId}/documents` },
    { key: "machine-app", label: "Machine app", href: `/machines/${machineId}/machine-app` },
    { key: "tracking", label: "Tracking", href: `/machines/${machineId}/tracking` },
    { key: "config-history", label: "Configuration history", href: `/machines/${machineId}/config-history` },
    { key: "manuals", label: "Manuals", href: `/machines/${machineId}/manuals` },
    { key: "cases", label: "Open cases", href: `/machines/${machineId}/cases` },
  ];
  const tabs = allTabs.filter(
    (tab) => (tab.key !== "machine-app" || showMachineApp) && (tab.key !== "tracking" || showTracking),
  );

  return (
    // flex-none: the page is a scrolling flex column, and overflow-x-auto would
    // otherwise let this bar shrink to a sliver once the page is taller than
    // the window.
    <nav aria-label="Machine sections" className="flex flex-none items-end gap-5 overflow-x-auto border-b border-borderGray">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={active === tab.key ? "page" : undefined}
          className={`flex flex-none items-center gap-1.5 border-b-2 pb-2.5 text-[15px] ${
            active === tab.key ? "border-primary font-medium text-primaryHover" : "border-transparent text-bodyGray hover:text-ink"
          }`}
        >
          {tab.label}
          {tab.key === "cases" && openCaseCount !== null && (
            <span className="rounded-full bg-dangerTint px-1.5 text-xs font-medium text-danger">{openCaseCount}</span>
          )}
        </Link>
      ))}
    </nav>
  );
};
