import React from 'react';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

export type SyntaxToken = { className: string; v: string };
export type EditorSelection = { start: number; end: number };
export type EditorInsertResult = 'inserted' | 'too-long' | 'composing' | 'unavailable';
export type SyntaxEditorControl = {
  insertText: (text: string, selection?: EditorSelection) => EditorInsertResult;
};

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
  controlRef?: React.Ref<SyntaxEditorControl>;
  onLimitExceeded?: () => void;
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
  controlRef,
  onLimitExceeded,
}: EditorProps) {
  const areaRef = React.useRef<HTMLTextAreaElement>(null);
  const preRef = React.useRef<HTMLPreElement>(null);
  const selectionRef = React.useRef<EditorSelection | null>(null);
  const composingRef = React.useRef(false);
  const compositionRef = React.useRef<({ value: string } & EditorSelection) | null>(null);
  const rememberSelection = React.useCallback(() => {
    const area = areaRef.current;
    if (area) selectionRef.current = { start: area.selectionStart, end: area.selectionEnd };
  }, []);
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
  React.useImperativeHandle(
    controlRef,
    () => ({
      insertText(text, selection) {
        const area = areaRef.current;
        if (!area || disabled) return 'unavailable';
        if (composingRef.current) return 'composing';
        const last = selectionRef.current;
        const start = Math.min(last?.start ?? area.value.length, area.value.length);
        const end = Math.min(last?.end ?? area.value.length, area.value.length);
        if (maxLength !== undefined && area.value.length - (end - start) + text.length > maxLength)
          return 'too-long';
        area.focus({ preventScroll: true });
        area.setSelectionRange(start, end);
        // Native editing keeps this insertion in the textarea's undo/redo history.
        // setRangeText or assigning value would silently discard that guarantee.
        try {
          if (!document.execCommand('insertText', false, text)) return 'unavailable';
        } catch {
          return 'unavailable';
        }
        onChange(area.value);
        area.setSelectionRange(
          start + (selection?.start ?? text.length),
          start + (selection?.end ?? text.length),
        );
        rememberSelection();
        syncScroll();
        return 'inserted';
      },
    }),
    [disabled, maxLength, onChange, rememberSelection, syncScroll],
  );
  React.useEffect(() => {
    const area = areaRef.current;
    if (!area || !onLimitExceeded || maxLength === undefined) return;
    const beforeInput = (event: InputEvent) => {
      if (!event.cancelable || event.isComposing || composingRef.current) return;
      if (!event.inputType.startsWith('insert')) return;
      const text =
        event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph'
          ? '\n'
          : (event.data ?? event.dataTransfer?.getData('text/plain'));
      if (
        text !== undefined &&
        text !== null &&
        area.value.length - (area.selectionEnd - area.selectionStart) + text.length > maxLength
      ) {
        event.preventDefault();
        onLimitExceeded();
      }
    };
    area.addEventListener('beforeinput', beforeInput);
    return () => area.removeEventListener('beforeinput', beforeInput);
  }, [maxLength, onLimitExceeded]);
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
        maxLength={onLimitExceeded ? undefined : maxLength}
        disabled={disabled}
        placeholder={placeholder}
        spellCheck={false}
        onScroll={syncScroll}
        onFocus={rememberSelection}
        onSelect={rememberSelection}
        onBlur={rememberSelection}
        onCompositionStart={event => {
          composingRef.current = true;
          const area = event.currentTarget;
          compositionRef.current = {
            value: area.value,
            start: area.selectionStart,
            end: area.selectionEnd,
          };
        }}
        onCompositionEnd={event => {
          composingRef.current = false;
          const area = event.currentTarget;
          const previous = compositionRef.current;
          compositionRef.current = null;
          if (
            onLimitExceeded &&
            maxLength !== undefined &&
            area.value.length > maxLength &&
            previous
          ) {
            area.value = previous.value;
            area.setSelectionRange(previous.start, previous.end);
            onChange(previous.value);
            onLimitExceeded();
          }
          rememberSelection();
        }}
        onPaste={event => {
          if (!onLimitExceeded || maxLength === undefined || composingRef.current) return;
          const area = event.currentTarget;
          const text = event.clipboardData.getData('text/plain');
          if (
            area.value.length - (area.selectionEnd - area.selectionStart) + text.length >
            maxLength
          ) {
            event.preventDefault();
            onLimitExceeded();
          }
        }}
        onChange={event => {
          const area = event.currentTarget;
          if (
            onLimitExceeded &&
            maxLength !== undefined &&
            !composingRef.current &&
            area.value.length > maxLength
          ) {
            area.value = value;
            const selection = selectionRef.current;
            if (selection) area.setSelectionRange(selection.start, selection.end);
            onLimitExceeded();
            return;
          }
          onChange(area.value);
          rememberSelection();
        }}
        className={cn('syntax-editor', className)}
      />
    </div>
  );
}
