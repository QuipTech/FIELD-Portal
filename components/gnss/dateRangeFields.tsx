import { Input } from "@/components/ui/input";

interface DateRangeFieldsProps {
  fromDay: string;
  toDay: string;
  onChange: (range: { fromDay: string; toDay: string }) => void;
}

// Two date inputs, "YYYY-MM-DD" each; either may be empty.
export const DateRangeFields = ({ fromDay, toDay, onChange }: DateRangeFieldsProps) => (
  <div className="flex flex-wrap items-center gap-2 text-sm text-bodyGray">
    <label className="flex items-center gap-1.5">
      From
      <Input
        type="date"
        className="!h-9"
        value={fromDay}
        max={toDay || undefined}
        onChange={(event) => onChange({ fromDay: event.target.value, toDay })}
      />
    </label>
    <label className="flex items-center gap-1.5">
      To
      <Input
        type="date"
        className="!h-9"
        value={toDay}
        min={fromDay || undefined}
        onChange={(event) => onChange({ fromDay, toDay: event.target.value })}
      />
    </label>
  </div>
);
