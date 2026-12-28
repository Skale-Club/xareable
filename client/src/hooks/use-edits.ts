import { useState } from "react";
import { useUnsavedChanges } from "./use-unsaved-changes";

/** Changes made on top of what the server has. A refresh of the saved data never discards them. */
export function useEdits<T extends object>(saved: T | null | undefined) {
  const [edits, setEdits] = useState<Partial<T>>({});
  const dirty = (Object.keys(edits) as (keyof T)[]).some(key => JSON.stringify(edits[key]) !== JSON.stringify(saved?.[key]));
  useUnsavedChanges(dirty);
  return {
    value: { ...saved, ...edits } as T,
    edits,
    dirty,
    set: <K extends keyof T>(field: K, next: T[K]) => setEdits(current => ({ ...current, [field]: next })),
    reset: () => setEdits({}),
  };
}
