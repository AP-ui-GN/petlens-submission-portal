"use client";

export function ConsentStep({
  body,
  checked,
  blocked,
  onChange,
}: {
  body: string | null;
  checked: boolean;
  blocked: string | null;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="space-y-2">
      {blocked ? <p className="text-sm text-danger">{blocked}</p> : null}
      <label className="flex items-start gap-3 text-sm leading-6 text-navy">
        <input type="checkbox" className="mt-1" checked={checked} onChange={(event) => onChange(event.target.checked)} />
        <span>{body ?? "Loading the consent text."}</span>
      </label>
    </div>
  );
}
