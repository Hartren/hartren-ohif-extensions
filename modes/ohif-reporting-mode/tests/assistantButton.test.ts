import { assistantToolbarButton } from '../src/assistantButton';

// The toolbar's Assistant button shows the Assistant logo; nothing else changes.
describe('Assistant toolbar button', () => {
  it('uses the Assistant logo icon, not the chat icon', () => {
    expect(assistantToolbarButton.props.icon).toBe('assistantLogo');
  });

  it('keeps the same button, command, tooltip and label', () => {
    expect(assistantToolbarButton).toEqual({
      id: 'Assistant',
      uiType: 'ohif.toolButton',
      props: expect.objectContaining({
        label: 'Assistant',
        tooltip: 'Assistant',
        commands: 'toggleAssistant',
        evaluate: 'evaluate.assistant',
      }),
    });
  });
});
