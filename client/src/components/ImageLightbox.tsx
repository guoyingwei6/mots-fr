import { X } from "lucide-react";

interface ImageLightboxProps {
  src: string | null;
  alt: string;
  onClose: () => void;
}

export function ImageLightbox({ src, alt, onClose }: ImageLightboxProps) {
  if (!src) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="查看插画大图"
      onClick={onClose}
    >
      <div
        className="fixed inset-0 bg-[rgba(14,17,23,0.72)] anim-fade-in"
        aria-hidden="true"
      />
      <div
        className="relative z-10 max-w-[92vw] max-h-[88vh] flex flex-col items-center gap-3 anim-panel-in"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭放大视图"
          className="self-end w-10 h-10 rounded-full bg-[var(--surface)] text-[var(--fg)] inline-flex items-center justify-center shadow-[var(--shadow-md)] hover:bg-[var(--surface-subtle)] cursor-pointer transition-[background-color] duration-150"
        >
          <X className="w-5 h-5" strokeWidth={1.8} />
        </button>
        <img
          src={src}
          alt={alt}
          className="max-w-[90vw] max-h-[78vh] w-auto h-auto rounded-[12px] bg-[var(--surface)] shadow-[var(--shadow-lg)] object-contain"
        />
        <p className="text-[15px] text-[#ECEEF3]">{alt}</p>
      </div>
    </div>
  );
}
