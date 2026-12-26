import { Facebook, Instagram, Link2 } from "lucide-react";
import { SiTiktok } from "react-icons/si";

export function SocialPlatformIcon({ platform, className }: { platform: string; className?: string }) {
  const Icon = platform === "instagram" ? Instagram : platform === "facebook" ? Facebook : platform === "tiktok" ? SiTiktok : Link2;
  return <Icon aria-hidden="true" className={className} />;
}
