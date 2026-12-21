'use client';
// CMP-010 Select의 목록 상자 변형: 네이티브 팝업 대신 디자인 시스템 .menu/.menu-item을 띄운다.
// 라벨·힌트·오류는 Field로 잇고, 트리거는 .input-group 모양이다. 목록은 화면 최상위 층에 포털로 띄워
// 스크롤·대화상자 안에서도 잘리지 않게 하고, 열려 있는 동안 위치를 다시 잰다.
// 키보드: ArrowDown/ArrowUp/Home/End/Enter/Space/Escape/Tab. 포커스는 트리거에 두고 aria-activedescendant로 항목을 가리킨다.
import { forwardRef, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../../lib/cx';
import { Icon } from '../../icons';
import { Field, fieldControlProps, type FieldBaseProps } from '../Field/Field';

export interface MenuSelectOption {
  value: string;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}

export interface MenuSelectProps extends Omit<FieldBaseProps, 'id'> {
  id: string;
  options?: readonly MenuSelectOption[];
  /** 고르기 전 안내(값 ''일 때 보인다) */
  placeholder?: string;
  size?: 'md' | 'sm';
  showFocus?: boolean;
  /** .input-group에 붙일 클래스(기존 Select와 같은 자리) */
  className?: string;
  fieldClassName?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (e: { target: { value: string } }) => void;
  onValueChange?: (value: string) => void;
  disabled?: boolean;
  name?: string;
  required?: boolean;
  'aria-describedby'?: string;
  style?: CSSProperties;
}

interface MenuPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

const firstEnabled = (options: readonly MenuSelectOption[], from: number, step: 1 | -1): number => {
  const n = options.length;
  for (let k = 0; k < n; k += 1) {
    const i = ((from + step * k) % n + n) % n;
    if (!options[i]!.disabled) return i;
  }
  return -1;
};

const menuLayerRoot = (): Element =>
  document.querySelector('.pk.page') ?? document.querySelector('.pk') ?? document.body;

export const MenuSelect = forwardRef<HTMLButtonElement, MenuSelectProps>(function MenuSelect(
  {
    id,
    label,
    hint,
    error,
    optional,
    requiredMark,
    hideLabel,
    options = [],
    placeholder,
    size = 'md',
    showFocus = false,
    className,
    fieldClassName,
    value,
    defaultValue,
    onChange,
    onValueChange,
    disabled,
    name,
    required,
    'aria-describedby': describedBy,
    style,
  },
  ref,
) {
  const base = useId();
  const listId = `${base}-listbox`;
  const [open, setOpen] = useState(false);
  const [internal, setInternal] = useState(() => defaultValue ?? (placeholder === undefined ? (options[0]?.value ?? '') : ''));
  const current = value !== undefined ? value : internal;
  const selectedIndex = options.findIndex((o) => o.value === current);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<MenuPosition | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const aria = fieldControlProps({ id, hint, error, describedBy });

  const setTriggerRef = (el: HTMLButtonElement | null) => {
    triggerRef.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  };

  const close = useCallback((focus = false) => {
    setOpen(false);
    if (focus) triggerRef.current?.focus();
  }, []);

  const emit = (next: string) => {
    if (value === undefined) setInternal(next);
    onChange?.({ target: { value: next } });
    onValueChange?.(next);
  };

  const choose = (o: MenuSelectOption | undefined) => {
    if (!o || o.disabled) return;
    emit(o.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const openMenu = (start?: number) => {
    if (disabled) return;
    const at = start ?? (selectedIndex >= 0 && !options[selectedIndex]?.disabled ? selectedIndex : firstEnabled(options, 0, 1));
    setActive(at);
    setOpen(true);
  };

  const move = (step: 1 | -1) => {
    if (options.length === 0) return;
    setActive((cur) => firstEnabled(options, (cur < 0 ? (step > 0 ? -1 : 0) : cur) + step, step));
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) openMenu();
      else move(1);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) openMenu(selectedIndex >= 0 ? selectedIndex : firstEnabled(options, 0, -1));
      else move(-1);
      return;
    }
    if (e.key === 'Home' || e.key === 'End') {
      if (!open) return;
      e.preventDefault();
      setActive(firstEnabled(options, e.key === 'Home' ? 0 : options.length - 1, e.key === 'Home' ? 1 : -1));
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      if (!open) {
        e.preventDefault();
        openMenu();
        return;
      }
      e.preventDefault();
      choose(active >= 0 ? options[active] : selected);
      return;
    }
    if (e.key === 'Escape') {
      if (!open) return;
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key === 'Tab' && open) close(false);
  };

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const measure = () => {
      const r = (boxRef.current ?? triggerRef.current)?.getBoundingClientRect();
      if (!r || r.width <= 0) return;
      const vh = window.innerHeight;
      const vw = window.innerWidth;
      const gap = 6;
      const margin = 8;
      const desired = Math.min(348, Math.max(1, options.length) * 44 + 12);
      const below = vh - r.bottom - gap - margin;
      const above = r.top - gap - margin;
      const placeAbove = below < Math.min(desired, 180) && above > below;
      const maxHeight = Math.max(88, Math.min(desired, placeAbove ? above : below));
      setPos({
        left: Math.max(margin, Math.min(r.left, vw - r.width - margin)),
        width: r.width,
        ...(placeAbove ? { bottom: vh - r.top + gap } : { top: r.bottom + gap }),
        maxHeight,
      });
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && (triggerRef.current?.contains(target) || menuRef.current?.contains(target))) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  const activeId = open && active >= 0 ? `${listId}-opt-${active}` : undefined;
  const trigger = (
    <>
      <div
        ref={boxRef}
        className={cx(
          'input-group',
          size === 'sm' && 'input-group-sm',
          error ? 'is-error' : undefined,
          showFocus && 'is-focus',
          disabled && 'is-disabled',
          className,
        )}
        style={style}
      >
        <button
          ref={setTriggerRef}
          id={aria.id}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={activeId}
          aria-disabled={disabled || undefined}
          aria-invalid={aria['aria-invalid']}
          aria-describedby={aria['aria-describedby']}
          aria-required={required || undefined}
          className={cx('min-w-0 flex-1 truncate', size === 'sm' ? 'text-[14px]' : 'text-[16px]', selected ? 'text-(--text)' : 'text-(--text-muted)')}
          disabled={disabled}
          onClick={() => {
            if (open) close(false);
            else openMenu();
          }}
          onKeyDown={onKeyDown}
        >
          {selected ? selected.label : (placeholder ?? '')}
        </button>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} />
      </div>
      {name ? <input type="hidden" name={name} value={current} /> : null}
      {open && pos
        ? createPortal(
            <div
              ref={menuRef}
              id={listId}
              role="listbox"
              aria-labelledby={aria.id}
              className="menu fixed z-[1000]"
              style={{
                left: pos.left,
                width: pos.width,
                minWidth: pos.width,
                ...(pos.top !== undefined ? { top: pos.top } : {}),
                ...(pos.bottom !== undefined ? { bottom: pos.bottom } : {}),
                maxHeight: pos.maxHeight,
                overflowY: 'auto',
              }}
            >
              {options.map((o, i) => (
                <button
                  key={o.value}
                  id={`${listId}-opt-${i}`}
                  type="button"
                  role="option"
                  aria-selected={o.value === current}
                  aria-disabled={o.disabled || undefined}
                  disabled={o.disabled}
                  tabIndex={-1}
                  className={cx('menu-item', (i === active || o.value === current) && 'is-active', o.disabled && 'cursor-not-allowed text-(--text-muted)')}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => {
                    if (!o.disabled) setActive(i);
                  }}
                  onClick={() => choose(o)}
                >
                  <span className="col grow" style={{ gap: 1 }}>
                    <span>{o.label}</span>
                    {o.description ? <span className="t-xs muted">{o.description}</span> : null}
                  </span>
                  {o.value === current ? <Icon name="check" size={16} /> : null}
                </button>
              ))}
              {options.length === 0 ? (
                <p className="t-sm muted" style={{ padding: '8px 10px', margin: 0 }}>
                  고를 수 있는 항목이 없습니다
                </p>
              ) : null}
            </div>,
            menuLayerRoot(),
          )
        : null}
    </>
  );

  return (
    <Field
      id={id}
      label={label}
      hint={hint}
      error={error}
      optional={optional}
      requiredMark={requiredMark}
      hideLabel={hideLabel}
      className={fieldClassName}
    >
      {trigger}
    </Field>
  );
});
