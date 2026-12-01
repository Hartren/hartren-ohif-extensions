import { blockEnterWhileCreating } from '../../src/ReportingColumn/useReportItemBusy';

/** The capture handler of the content area, given a real key event on a real box. */
function press(box: HTMLElement, isCreating: boolean) {
  const event = { key: 'Enter', target: box, preventDefault: jest.fn(), stopPropagation: jest.fn() };
  blockEnterWhileCreating(isCreating)(event as any);
  return event;
}

function addBox(busy: boolean) {
  const row = document.createElement('div');
  row.className = 'rr-add-row';
  row.setAttribute('aria-busy', String(busy));
  const box = document.createElement('textarea');
  box.className = 'rr-textarea rr-new-item-input';
  row.appendChild(box);
  document.body.appendChild(row);
  return box;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('blockEnterWhileCreating', () => {
  it('swallows Enter in an add box whose own save is running', () => {
    const event = press(addBox(true), true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  it('lets Enter through to a box that is not saving, even while the assistant creates an item', () => {
    const event = press(addBox(false), true);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });

  it('does nothing when no item is being created', () => {
    const event = press(addBox(true), false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});
