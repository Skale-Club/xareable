import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useTranslation } from "@/hooks/useTranslation";
import { useToast } from "@/hooks/use-toast";

export type ReferenceImage = { id: string; file: File; preview: string; base64: string };

function readReference(file: File) {
  return new Promise<ReferenceImage>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reader.onabort = () => reject(reader.error);
    reader.onload = () => {
      const preview = String(reader.result);
      resolve({ file, id: crypto.randomUUID(), preview, base64: preview.split(",")[1] });
    };
    reader.readAsDataURL(file);
  });
}

export function useReferenceImages(referenceImages: ReferenceImage[], setReferenceImages: Dispatch<SetStateAction<ReferenceImage[]>>) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [reading, setReading] = useState(false);
  const busy = useRef(false);
  async function addReferenceFiles(files: File[]) {
    if (busy.current) return [];
    const valid = files.filter(file => file.size > 0 && file.size <= 5 * 1024 * 1024 &&
      ["image/png", "image/jpeg", "image/webp"].includes(file.type));
    const slots = 4 - referenceImages.length;
    if (valid.length < files.length) toast({ title: t("Use PNG, JPEG or WebP files up to 5 MB."), variant: "destructive" });
    if (valid.length > slots) toast({ title: t("You can upload up to 4 reference images"), variant: "destructive" });
    busy.current = true;
    setReading(true);
    try {
      const results = await Promise.allSettled(valid.slice(0, slots).map(readReference));
      const added = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
      if (added.length !== results.length) toast({ title: t("Could not read the file."), variant: "destructive" });
      setReferenceImages(prev => [...prev, ...added].slice(0, 4));
      return added.map(img => img.file.name);
    } finally {
      busy.current = false;
      setReading(false);
    }
  }
  return { reading, addReferenceFiles, handleRemoveImage: (id: string) => setReferenceImages(prev => prev.filter(img => img.id !== id)) };
}
