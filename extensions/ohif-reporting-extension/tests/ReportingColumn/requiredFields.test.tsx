import fs from 'fs';
import path from 'path';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { RequiredFieldsNotice } from '../../src/ReportingColumn/ReportingColumn';
import ConfirmDialog from '../../src/reporting/ui/ConfirmDialog';

/** The Prelim and Sign dialogs list the empty required fields; Sign cannot be confirmed. */
describe('RequiredFieldsNotice in the Sign and Prelim dialogs', () => {
  const field = document.createElement('input');
  const blocked = { mode: 'block' as const, blocked: true, missing: [{ label: 'Indication', field }] };
  const warned = { mode: 'warn' as const, blocked: false, missing: [{ label: 'Indication', field }, { label: 'Impression', field }] };

  it('Sign: says to fill them in, the confirm button is off, a name jumps to its field', () => {
    const onJump = jest.fn();
    const onConfirm = jest.fn();
    render(
      <ConfirmDialog
        title="Sign this report"
        body={<RequiredFieldsNotice check={blocked} action="sign" onJump={onJump} />}
        confirmLabel="Sign"
        confirmDisabled={blocked.blocked}
        onConfirm={onConfirm}
        onCancel={() => undefined}
      />
    );
    expect(screen.getByTestId('required-fields-warning').textContent).toContain('This required field is empty. Fill it in before signing.');
    const sign = screen.getByRole('button', { name: 'Sign' }) as HTMLButtonElement;
    expect(sign.disabled).toBe(true);
    fireEvent.click(sign);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Indication' }));
    expect(onJump).toHaveBeenCalledWith(field);
  });

  it('Prelim: lists them and can still be issued', () => {
    const onConfirm = jest.fn();
    render(
      <ConfirmDialog
        title="Issue a preliminary"
        body={<RequiredFieldsNotice check={warned} action="prelim" onJump={() => undefined} />}
        confirmLabel="Issue prelim"
        confirmDisabled={warned.blocked}
        onConfirm={onConfirm}
        onCancel={() => undefined}
      />
    );
    expect(screen.getByTestId('required-fields-warning').textContent).toContain('These required fields are empty. You can still issue the preliminary.');
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Indication', 'Impression']);
    fireEvent.click(screen.getByRole('button', { name: 'Issue prelim' }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it('shows nothing when every required field has a value', () => {
    const { container } = render(<RequiredFieldsNotice check={{ mode: 'block', blocked: false, missing: [] }} action="sign" onJump={() => undefined} />);
    expect(container.innerHTML).toBe('');
  });

  it('ReportingColumn reads the check when the Prelim or Sign dialog opens (also from the Assistant) and holds a blocked confirm', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../src/ReportingColumn/ReportingColumn.tsx'), 'utf8');
    expect(source).toMatch(/dialog === 'prelim' \|\| dialog === 'sign' \? reportingDataService\.getRequiredFieldCheck\?\.\(dialog\)/);
    expect(source).toMatch(/if \(\(action === 'prelim' \|\| action === 'sign'\) && required\?\.blocked\)/);
    expect(source.match(/confirmDisabled=\{!!required\?\.blocked\}/g)).toHaveLength(2);
  });
});
