import React, { useEffect, useId, useRef } from 'react';
import { CheckIcon } from './menuIcons';
import { ChevronDownIcon } from './panelIcons';
import { Popover, usePopoverState } from './Popover';

export interface PickerOption { key: string; value: string; label: string; owner: string }
export interface PickerGroup { label: string | null; options: PickerOption[] }
export interface PickerFilter<F extends string> { value: F; label: string }

/** One full-width button that opens a filterable, grouped list of choices. */
export default function TemplatePicker<F extends string>({
  value,
  valueLabel,
  groups,
  filters,
  filter,
  onFilter,
  onPick,
  note,
  disabled,
}: {
  value: string;
  valueLabel: string;
  groups: PickerGroup[];
  filters: PickerFilter<F>[];
  filter: F;
  onFilter: (filter: F) => void;
  onPick: (value: string) => void;
  note: string | null;
  disabled: boolean;
}) {
  const popover = usePopoverState();
  const listRef = useRef<HTMLDivElement>(null);
  const noteId = useId();
  const open = popover.open && !disabled;
  const { setOpen } = popover;

  // A picker that becomes disabled closes, so it does not reopen by itself when enabled again.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled, setOpen]);

  const options = () => Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
  const onListKey = (event: React.KeyboardEvent) => {
    const list = options();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: list.length - 1 }[event.key];
    if (next === undefined || list.length === 0) return;
    event.preventDefault();
    list[Math.max(0, Math.min(list.length - 1, next))].focus();
  };
  const firstKey = groups.flatMap(group => group.options).find(option => option.value === value)?.key ?? groups[0]?.options[0]?.key;

  return (
    <Popover
      open={open}
      onOpenChange={popover.setOpen}
      label="Choose a template"
      align="stretch"
      className="rr-picker"
      panelClassName="rr-picker-panel"
      trigger={props => (
        <>
          <button
            {...props}
            type="button"
            className="rr-picker-button"
            data-testid="template-picker"
            data-value={value}
            disabled={disabled}
            aria-label={valueLabel ? `Template: ${valueLabel}` : 'Template'}
            aria-describedby={note ? noteId : undefined}
            title={note ? `${valueLabel}\n${note}` : valueLabel || 'Template'}
            onKeyDown={event => {
              if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                props.onClick();
              }
            }}
          >
            <span className="rr-picker-value">{valueLabel}</span>
            <ChevronDownIcon />
          </button>
          {note && <span id={noteId} className="rpt-sr-only">{note}</span>}
        </>
      )}
    >
      {close => (
        <>
          {filters.length > 0 && (
            <div className="rr-picker-filter" role="group" aria-label="Show templates">
              {filters.map(option => (
                <button key={option.value} type="button" aria-pressed={filter === option.value} onClick={() => onFilter(option.value)}>
                  {option.label}
                </button>
              ))}
            </div>
          )}
          <div ref={listRef} className="rr-picker-list" role="listbox" aria-label="Templates" onKeyDown={onListKey}>
            {groups.map(group => {
              const items = group.options.map(option => (
                <button
                  key={option.key}
                  type="button"
                  role="option"
                  className="rr-picker-option"
                  aria-selected={option.value === value}
                  data-value={option.value}
                  data-owner={option.owner}
                  data-autofocus={option.key === firstKey ? 'true' : undefined}
                  tabIndex={option.key === firstKey ? 0 : -1}
                  title={option.label}
                  onClick={() => {
                    close();
                    onPick(option.value);
                  }}
                >
                  <span>{option.label}</span>
                  {option.value === value && <CheckIcon size={13} />}
                </button>
              ));
              return group.label ? (
                <div key={group.label} role="group" aria-label={group.label}>
                  <div className="rr-picker-group" aria-hidden="true">{group.label}</div>
                  {items}
                </div>
              ) : (
                <React.Fragment key="all">{items}</React.Fragment>
              );
            })}
          </div>
          {note && <p className="rr-template-note">{note}</p>}
        </>
      )}
    </Popover>
  );
}
