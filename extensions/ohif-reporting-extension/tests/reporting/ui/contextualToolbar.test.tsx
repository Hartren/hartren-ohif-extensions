import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { configure, focusField, mountPanel, panelApi, panelService, reportBox } from '../../__fixtures__/panel';
import ReportContent from '../../../src/reporting/ui/ReportContent';
import { editableFieldOf, placeToolbar } from '../../../src/reporting/ui/contextualToolbar';

const toolbar = () => screen.queryByRole('toolbar', { name: 'Formatting' });
const field = (id: string) => reportBox().querySelector(`#${id} > [data-generative]`) as HTMLElement;

async function mount(api = panelApi()) {
  const service = await panelService(api);
  const view = (v: 'reporting' | 'data') => (
    <>
      <button type="button">Outside</button>
      <ReportContent service={service} view={v} />
    </>
  );
  const utils = render(view('reporting'));
  return { service, setView: (v: 'reporting' | 'data') => utils.rerender(view(v)) };
}

async function type(id: string, text: string) {
  await act(async () => {
    field(id).textContent = text;
    reportBox().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

let applied: Array<[string, string]> = [];
beforeEach(() => {
  applied = [];
  (document as any).execCommand = (command: string) => {
    applied.push([command, document.getSelection()!.toString()]);
    return true;
  };
});
afterEach(() => {
  cleanup();
  delete (document as any).execCommand;
  delete (window as any).config;
});

describe('contextual formatting toolbar', () => {
  it('is absent until a field is active, then follows the active field as one toolbar', async () => {
    await mount();
    expect(toolbar()).toBeNull();
    expect(document.body.querySelector('.rr-toolbar-row')).toBeNull();
    expect(screen.getByTestId('check-report-btn')).toBeTruthy();
    focusField(field('brain'));
    const bar = toolbar();
    expect(bar).toBeTruthy();
    focusField(field('impression'));
    expect(screen.getAllByRole('toolbar')).toEqual([bar]);
  });

  it('shows on a click or tap and hides on an outside press, outside focus, or a form control', async () => {
    await mount();
    fireEvent.click(field('brain'));
    expect(toolbar()).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(toolbar()).toBeNull();
    focusField(field('brain'));
    act(() => screen.getByRole('button', { name: 'Outside' }).focus());
    expect(toolbar()).toBeNull();
    focusField(field('brain'));
    fireEvent.click(reportBox().querySelector('#reader')!);
    expect(toolbar()).toBeNull();
  });

  it('hides when switching to Report data or collapsing the panel', async () => {
    const { setView } = await mount();
    focusField(field('brain'));
    setView('data');
    setView('reporting');
    expect(toolbar()).toBeNull();
    cleanup();
    const { state } = await mountPanel();
    focusField(field('brain'));
    expect(toolbar()).toBeTruthy();
    act(() => state.collapse());
    act(() => state.open());
    expect(toolbar()).toBeNull();
  });

  it('applies buttons, dropdowns and the colour picker to the original selection and stays open', async () => {
    await mount();
    await type('brain', 'Small nodule');
    focusField(field('brain'), true);
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Bold' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    fireEvent.mouseUp(document.body);
    expect(applied).toContainEqual(['bold', 'Small nodule']);

    const size = screen.getByRole('combobox', { name: 'Size' }) as HTMLSelectElement;
    fireEvent.mouseDown(size);
    act(() => {
      size.focus();
      document.getSelection()!.removeAllRanges();
    });
    fireEvent.mouseUp(size);
    expect(toolbar()).toBeTruthy();
    fireEvent.change(size, { target: { value: size.options[0].value } });
    expect(applied).toContainEqual(['fontSize', 'Small nodule']);
    expect(document.activeElement).toBe(reportBox());
    expect(toolbar()).toBeTruthy();

    const colour = screen.getByLabelText('Text colour') as HTMLInputElement;
    fireEvent.mouseDown(colour);
    act(() => {
      colour.focus();
      document.getSelection()!.removeAllRanges();
    });
    fireEvent.mouseUp(colour);
    fireEvent.change(colour, { target: { value: '#aa0000' } });
    expect(applied).toContainEqual(['foreColor', 'Small nodule']);
    // The first Escape closes the picker only.
    fireEvent.keyDown(colour, { key: 'Escape' });
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
    expect(toolbar()).toBeTruthy();
    expect(document.activeElement).toBe(reportBox());
  });

  it.each(['Font', 'Size'])('Escape on an option of the open %s list closes only the list', async name => {
    await mount();
    await type('brain', 'Small nodule');
    focusField(field('brain'), true);
    const select = screen.getByRole('combobox', { name }) as HTMLSelectElement;
    fireEvent.mouseDown(select);
    const option = select.options[0];
    act(() => option.focus());
    fireEvent.mouseUp(select);
    // With appearance: base-select, Chromium targets the key at the focused option.
    fireEvent.keyDown(option, { key: 'Escape' });
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
    expect(toolbar()).toBeTruthy();
    fireEvent.keyDown(select, { key: 'Escape' });
    expect(toolbar()).toBeNull();
    expect(document.activeElement).toBe(reportBox());
  });

  it('closes the toolbar on the Escape after the one that closed the colour picker', async () => {
    await mount();
    await type('brain', 'Small nodule');
    focusField(field('brain'), true);
    const colour = screen.getByLabelText('Text colour') as HTMLInputElement;
    fireEvent.mouseDown(colour);
    act(() => colour.focus());
    fireEvent.mouseUp(colour);
    // The native colour picker takes the Escape that closes it: only its keyup reaches the page.
    fireEvent.keyUp(colour, { key: 'Escape' });
    expect(toolbar()).toBeTruthy();
    fireEvent.keyDown(colour, { key: 'Escape' });
    fireEvent.keyUp(colour, { key: 'Escape' });
    expect(toolbar()).toBeNull();
    expect(document.activeElement).toBe(reportBox());
  });

  it('still closes only the colour picker on an Escape whose keydown reaches the page', async () => {
    await mount();
    await type('brain', 'Small nodule');
    focusField(field('brain'), true);
    const colour = screen.getByLabelText('Text colour') as HTMLInputElement;
    fireEvent.mouseDown(colour);
    act(() => colour.focus());
    fireEvent.mouseUp(colour);
    fireEvent.keyDown(colour, { key: 'Escape' });
    fireEvent.keyUp(colour, { key: 'Escape' });
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
    expect(toolbar()).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(toolbar()).toBeNull();
  });

  it('is reachable from the keyboard, returns to the field, and Escape dismisses only the toolbar', async () => {
    await mount();
    await type('brain', 'Small nodule');
    focusField(field('brain'), true);
    fireEvent.keyDown(reportBox(), { key: 'F10', altKey: true });
    const first = document.activeElement as HTMLElement;
    expect(toolbar()!.contains(first)).toBe(true);
    fireEvent.keyDown(first, { key: 'Escape' });
    expect(document.activeElement).toBe(reportBox());
    expect(document.getSelection()!.toString()).toBe('Small nodule');

    fireEvent.click(field('brain'));
    expect(toolbar()).not.toBeNull();
    const tools = Array.from(toolbar()!.querySelectorAll<HTMLElement>('select, button, input'));
    act(() => tools[tools.length - 1].focus());
    fireEvent.keyDown(tools[tools.length - 1], { key: 'Tab' });
    expect(document.activeElement).toBe(reportBox());
    fireEvent.keyDown(reportBox(), { key: 'Tab', shiftKey: true });
    const bold = screen.getByRole('button', { name: 'Bold' });
    act(() => bold.focus());
    fireEvent.keyDown(bold, { key: 'ArrowRight' });
    expect(document.activeElement).not.toBe(bold);
    const outer = jest.fn();
    document.addEventListener('keydown', outer);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    document.removeEventListener('keydown', outer);
    expect(outer).not.toHaveBeenCalled();
    expect(toolbar()).toBeNull();
    expect(document.activeElement).toBe(reportBox());
    expect(document.getSelection()!.toString()).toBe('Small nodule');
  });

  it('leaves backwards on Shift+Tab from the first toolbar control instead of looping with the field', async () => {
    await mount();
    await type('brain', 'Small nodule');
    focusField(field('brain'), true);
    fireEvent.keyDown(reportBox(), { key: 'Tab', shiftKey: true });
    const first = document.activeElement as HTMLElement;
    expect(toolbar()!.contains(first)).toBe(true);
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    const outside = screen.getByRole('button', { name: 'Outside' });
    expect(document.activeElement).toBe(outside);
    expect(toolbar()).toBeNull();
    expect(document.activeElement).not.toBe(reportBox());
  });

  it('never shows on a signed report and hides when the report is locked while editing', async () => {
    await mount(panelApi({}, { templateId: 'user/brain', letterHtml: '<div><section data-section-name="Findings"><p>Signed text.</p></section></div>', letterStatus: 'Signed', letterUpdatedAt: '2026-10-14T10:00:00Z' }));
    fireEvent.click(reportBox().querySelector('p')!);
    expect(toolbar()).toBeNull();
    cleanup();
    const { service } = await mount();
    await act(async () => {
      await service.updateReport();
    });
    focusField(field('brain'));
    expect(toolbar()).toBeTruthy();
    await act(async () => {
      await service.sign();
    });
    expect(service.getLetterState().locked).toBe(true);
    expect(toolbar()).toBeNull();
  });

  it('respects showFormattingToolbar: false and the pinned option', async () => {
    configure({ showFormattingToolbar: false });
    await mount();
    focusField(field('brain'));
    expect(toolbar()).toBeNull();
    expect(screen.getByTestId('check-report-btn')).toBeTruthy();
    cleanup();
    configure({ presentation: { formattingToolbar: 'pinned' } });
    await mount();
    expect(toolbar()).toBeTruthy();
  });

  it('places the toolbar above, below, or around the caret, inside the bounds', () => {
    const bounds = { top: 0, left: 0, right: 300, bottom: 500 };
    const size = { width: 200, height: 30 };
    expect(placeToolbar({ field: { top: 100, left: 200, right: 290, bottom: 140 }, caret: null, size, bounds })).toEqual({ side: 'above', top: 66, left: 96 });
    expect(placeToolbar({ field: { top: 10, left: 10, right: 290, bottom: 50 }, caret: null, size, bounds }).side).toBe('below');
    const tall = placeToolbar({ field: { top: 0, left: 0, right: 300, bottom: 500 }, caret: { top: 200, left: 50, right: 51, bottom: 220 }, size, bounds });
    expect(tall.top).toBe(166);
    const root = document.createElement('div');
    root.innerHTML = '<section><h4 contenteditable="false">T</h4><p>x</p></section>';
    expect(editableFieldOf(root, root.querySelector('h4'))).toBeNull();
    expect(editableFieldOf(root, root.querySelector('p'))).toBe(root.querySelector('section'));
  });
});
