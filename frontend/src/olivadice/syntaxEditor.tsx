import React from 'react';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

export type SyntaxToken = { className: string; v: string };

type EditorProps = {
  value: string;
  onChange: (value: string) => void;
  tokens: SyntaxToken[];
  highlightClass: string;
  className?: string;
  wrapperClassName?: string;
  maxLength?: number;
  id?: string;
  disabled?: boolean;
  placeholder?: string;
};

export function SyntaxEditor({
  value,
  onChange,
  tokens,
  highlightClass,
  className,
  wrapperClassName = 'relative mt-2',
  maxLength,
  id,
  disabled,
  placeholder,
}: EditorProps) {
  const areaRef = React.useRef<HTMLTextAreaElement>(null);
  const preRef = React.useRef<HTMLPreElement>(null);
  const syncScroll = React.useCallback(() => {
    const area = areaRef.current;
    const pre = preRef.current;
    if (!area || !pre) return;
    pre.scrollTop = area.scrollTop;
    pre.scrollLeft = area.scrollLeft;
  }, []);
  const syncLayout = React.useCallback(() => {
    const area = areaRef.current;
    const pre = preRef.current;
    if (!area || !pre) return;
    // Lock overlay box to the textarea's actual client area so scrollbar width never causes
    // line-wrap divergence or caret drift on desktop or mobile, while preserving fractional
    // subpixel width when no scrollbar is present.
    const rect = area.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const style = window.getComputedStyle(area);
    const borderX =
      (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0);
    const borderY =
      (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    const scrollbarX = Math.max(0, Math.round(area.offsetWidth - area.clientWidth - borderX));
    const scrollbarY = Math.max(0, Math.round(area.offsetHeight - area.clientHeight - borderY));
    pre.style.width = scrollbarX > 0 ? `${Math.max(0, rect.width - scrollbarX)}px` : '100%';
    pre.style.height = scrollbarY > 0 ? `${Math.max(0, rect.height - scrollbarY)}px` : '100%';
    pre.scrollTop = area.scrollTop;
    pre.scrollLeft = area.scrollLeft;
  }, []);
  React.useLayoutEffect(syncLayout, [value, className, syncLayout]);
  React.useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    let active = true;
    const fonts = document.fonts;
    if (fonts?.ready) {
      void fonts.ready.then(() => {
        if (active) syncLayout();
      });
    }
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncLayout) : null;
    observer?.observe(area);
    window.addEventListener('resize', syncLayout);
    return () => {
      active = false;
      observer?.disconnect();
      window.removeEventListener('resize', syncLayout);
    };
  }, [syncLayout]);
  return (
    <div className={cn('syntax-stack', wrapperClassName)}>
      <pre
        ref={preRef}
        aria-hidden
        className={cn('syntax-highlight', highlightClass)}
      >
        {tokens.map((token, index) => (
          <span
            key={index}
            className={token.className}
          >
            {token.v}
          </span>
        ))}
        {'\n'}
      </pre>
      <Textarea
        ref={areaRef}
        id={id}
        value={value}
        maxLength={maxLength}
        disabled={disabled}
        placeholder={placeholder}
        spellCheck={false}
        onScroll={syncScroll}
        onChange={event => onChange(event.target.value)}
        className={cn('syntax-editor', className)}
      />
    </div>
  );
}
