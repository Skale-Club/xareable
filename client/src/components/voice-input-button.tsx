import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useAudioRecorder } from "@/hooks/use-audio-recorder";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { apiRequest } from "@/lib/queryClient";

/** Records the voice and hands back the text. While recording it shows the sound and the time left. */
export function VoiceInputButton({ onTranscription, disabled = false }: { onTranscription: (text: string) => void; disabled?: boolean }) {
  const { isRecording, duration, waveformData, audioBase64, audioBlob, isSupported, startRecording, stopRecording, resetRecording, maxDuration } = useAudioRecorder();
  const { toast } = useToast();
  const { t } = useTranslation();
  const [transcribing, setTranscribing] = useState(false);
  const transcribed = useRef(false);

  const transcribe = useCallback(async () => {
    if (!audioBase64 || !audioBlob) return;
    setTranscribing(true);
    try {
      const response = await apiRequest("POST", "/api/transcribe", { audioData: audioBase64, mimeType: audioBlob.type });
      const data = await response.json();
      if (data.text) {
        onTranscription(data.text);
        toast({ title: t("Transcription complete"), description: t("Your voice has been converted to text.") });
      }
    } catch (error) {
      toast({
        title: t("Transcription failed"),
        description: (error instanceof Error && error.message) || t("Failed to transcribe audio. Please try again."),
        variant: "destructive",
      });
    } finally {
      setTranscribing(false);
      resetRecording();
    }
  }, [audioBase64, audioBlob, onTranscription, resetRecording, toast, t]);

  useEffect(() => {
    if (isRecording) transcribed.current = false;
    else if (audioBase64 && !transcribed.current) {
      transcribed.current = true;
      void transcribe();
    }
  }, [audioBase64, isRecording, transcribe]);

  async function start() {
    try {
      await startRecording();
    } catch {
      toast({ title: t("Microphone access denied"), description: t("Please allow microphone access to use voice input."), variant: "destructive" });
    }
  }

  if (!isSupported) return null;

  if (isRecording) {
    const left = Math.max(0, maxDuration - duration);
    return (
      <Button type="button" variant="outline" size="sm" className="max-w-full border-destructive/40" onClick={stopRecording}>
        <Square aria-hidden="true" className="fill-destructive text-destructive" />
        <span aria-hidden="true" className="flex h-5 min-w-0 items-center gap-0.5 overflow-hidden">
          {waveformData.map((level, index) => (
            <span key={index} className="w-0.5 shrink-0 rounded-full bg-destructive" style={{ height: Math.max(3, level * 20) }} />
          ))}
        </span>
        <span className="tabular-nums">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>
        {t("Stop")}
      </Button>
    );
  }

  return (
    <Button type="button" variant="outline" size="sm" disabled={disabled || transcribing} onClick={() => void start()}>
      {transcribing ? <Spinner /> : <Mic aria-hidden="true" />}
      {t(transcribing ? "Transcribing..." : "Voice")}
    </Button>
  );
}
