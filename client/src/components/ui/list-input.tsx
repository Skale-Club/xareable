import { useEffect, useState, type ComponentPropsWithoutRef } from "react";
import { Textarea } from "@/components/ui/textarea";

const split = (text: string) => text.split(",").map(item => item.trim()).filter(Boolean);

/** A list typed as text, separated by commas. */
export function ListInput({ value, onChange, ...props }: {
  value: readonly string[] | undefined;
  onChange: (value: string[]) => void;
} & Omit<ComponentPropsWithoutRef<typeof Textarea>, "value" | "onChange">) {
  const joined = (value ?? []).join(", ");
  const [text, setText] = useState(joined);

  // Keeps the comma being typed, and still follows changes made elsewhere.
  useEffect(() => {
    setText(current => split(current).join(", ") === joined ? current : joined);
  }, [joined]);

  return (
    <Textarea rows={2} {...props} value={text} onBlur={() => setText(joined)}
      onChange={event => { setText(event.target.value); onChange(split(event.target.value)); }} />
  );
}
