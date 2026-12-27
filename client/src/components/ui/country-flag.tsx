import { lazy, Suspense } from "react";
import { IconBrazil, IconSpain, IconUnitedStates } from "nucleo-flags";

const COMMON = { US: IconUnitedStates, BR: IconBrazil, ES: IconSpain };
const WorldFlag = lazy(() => import("@/components/ui/world-flag"));

/** The app's only source of flags. `code` is the ISO country code, such as "BR". */
export function CountryFlag({ code, className }: { code: string; className?: string }) {
  if (code in COMMON) {
    const Flag = COMMON[code as keyof typeof COMMON];
    return <Flag className={className} aria-hidden />;
  }
  return (
    <Suspense fallback={<span className={className} />}>
      <WorldFlag code={code} className={className} />
    </Suspense>
  );
}
