import { useRef, useState } from "react";

export function CanvasTitleInput({
  title,
  label,
  placeholder,
  onSave,
}: {
  title: string;
  label: string;
  placeholder?: string;
  onSave: (title: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const canceled = useRef(false);

  return (
    <input
      // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves title selection to the input.
      className="nodrag nopan field-sizing-content min-w-[1ch] max-w-full truncate bg-transparent outline-none placeholder:text-current focus:text-clip"
      aria-label={label}
      placeholder={placeholder}
      value={draft ?? title}
      readOnly={saving}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={async (event) => {
        if (canceled.current) {
          canceled.current = false;
          setDraft(undefined);
          return;
        }
        if (saving || draft === undefined) return;
        const next = event.currentTarget.value.trim();
        if (next === title || (!next && !placeholder)) {
          setDraft(undefined);
          return;
        }
        setSaving(true);
        if (await onSave(next)) setDraft(undefined);
        setSaving(false);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape" || event.key === "Enter") {
          event.stopPropagation();
          event.preventDefault();
          if (event.key === "Escape") canceled.current = true;
          event.currentTarget.blur();
        }
      }}
    />
  );
}
