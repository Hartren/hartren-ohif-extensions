import React from 'react';
import { resolvePresentation } from '../../sdk/hartrenConfig';
import { ChevronDownIcon } from './panelIcons';
import { Popover, usePopoverState } from './Popover';

export interface SplitButtonOption {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  testId?: string;
}

function Option({ option }: { option: SplitButtonOption }) {
  return (
    <label className="rpt-option">
      <input type="checkbox" data-testid={option.testId} checked={option.checked} onChange={event => option.onChange(event.target.checked)} />
      <span>{option.label}</span>
      {option.hint && <span className="rpt-option-hint" aria-hidden="true">{option.hint}</span>}
    </label>
  );
}

/**
 * A main action with a menu of related settings beside it. Opening the menu or changing a setting never
 * runs the main action. A dot on the menu button shows that a setting is on.
 */
export default function SplitButton({
  children,
  menuLabel,
  options,
  side = 'below',
  align = 'start',
  emphasis = false,
  className,
}: {
  children: React.ReactNode;
  menuLabel: string;
  options: SplitButtonOption[];
  side?: 'above' | 'below';
  align?: 'start' | 'end';
  emphasis?: boolean;
  className?: string;
}) {
  const menu = usePopoverState();
  if (options.length === 0) return <>{children}</>;
  if (resolvePresentation().autoOptions === 'inline') {
    return (
      <span className="rpt-split-inline">
        {children}
        {options.map(option => <Option key={option.label} option={option} />)}
      </span>
    );
  }
  const on = options.filter(option => option.checked);
  const description = on.length ? `${menuLabel} (${on.map(option => option.label).join(', ')} on)` : menuLabel;
  return (
    <span className={`rpt-split-button${className ? ` ${className}` : ''}`} data-emphasis={emphasis ? 'true' : undefined}>
      {children}
      <Popover
        open={menu.open}
        onOpenChange={menu.setOpen}
        label={menuLabel}
        role="group"
        side={side}
        align={align}
        className="rpt-split-menu"
        panelClassName="rpt-menu"
        trigger={props => (
          <button {...props} type="button" className="rpt-split-toggle" aria-label={description} title={description}>
            <ChevronDownIcon size={12} />
            {on.length > 0 && <i className="rpt-split-dot" data-testid="split-dot" aria-hidden="true" />}
          </button>
        )}
      >
        {options.map(option => <Option key={option.label} option={option} />)}
      </Popover>
    </span>
  );
}
