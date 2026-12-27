import { useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { apiRequest } from "@/lib/queryClient";

function toBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Uploads a site picture, which the server saves at once. `uploading` is the address in use. */
export function useImageUpload(onUploaded: () => void) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [uploading, setUploading] = useState<string | null>(null);

  async function upload(endpoint: string, file: File) {
    setUploading(endpoint);
    try {
      await apiRequest("POST", endpoint, { file: await toBase64(file), contentType: file.type });
      onUploaded();
      toast({ title: t("Image saved") });
    } catch (error) {
      toast({ title: t("Upload failed"), description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    } finally {
      setUploading(null);
    }
  }

  return { upload, uploading };
}
