import React from 'react';
import { render } from '@testing-library/react';
import AssistantToolbarIcon, { ASSISTANT_TOOLBAR_ICON } from '../../src/ui/Assistant/AssistantToolbarIcon';

// The viewer toolbar's Assistant button shows the Assistant logo instead of the chat icon.
describe('Assistant toolbar icon', () => {
  it('is the Assistant mark in currentColor at toolbar size, hidden from screen readers', () => {
    const { container } = render(<AssistantToolbarIcon />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('width')).toBe('28');
    expect(svg.getAttribute('viewBox')).toBe('0 0 135 135');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelector('g')!.getAttribute('stroke')).toBe('currentColor');
    expect(svg.querySelector('rect')!.getAttribute('fill')).toBe('currentColor');
    expect(svg.querySelectorAll('path')).toHaveLength(4);
    expect(svg.getAttribute('data-icon')).toBe(ASSISTANT_TOOLBAR_ICON);
    expect(ASSISTANT_TOOLBAR_ICON).toBe('assistantLogo');
  });

});
