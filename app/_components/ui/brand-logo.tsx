import Image from "next/image";

// The enclosing link or field names the brand. Inline paths follow the site
// theme and deliberately have no IDs, as a page can contain several logos.
export function BrandLogo({ src, size = 36 }: { src?: string; size?: number }) {
  if (src) return <Image unoptimized src={src} width={size} height={size} alt=""
    className="shrink-0 rounded-lg object-contain" />;

  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 1024 1024"
    className="shrink-0" aria-hidden="true" focusable="false">
    <path fill="#7BB736" d="M514 59 873 285 515 522 153 286Z" />
    <path fill="var(--brand-logo-ink)" d="M144 306 504 540V965L401 899V675L366 652V715L287 665V597L245 569V805L144 742Z" />
    <path fill="#7BB736" d="M527 540 880 305V443L660 588V753L880 606V740L527 965Z" />
  </svg>;
}
