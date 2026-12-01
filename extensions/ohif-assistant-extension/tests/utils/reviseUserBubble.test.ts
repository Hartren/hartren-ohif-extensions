import { reviseUserBubble, userMessageOf } from '../../src/utils/reviseUserBubble';

describe('reviseUserBubble (a spoken turn resent with clearLast)', () => {
  const chat = [
    { content: '3.3 cm nodule', sender: 'user' },
    { content: 'Recorded.', sender: 'bot' },
    { content: 'no effusion', sender: 'user' },
  ];

  it('replaces the last user bubble with that text, and leaves the input alone', () => {
    const next = reviseUserBubble(chat, { previous: 'no effusion' }, 'no effusion or pneumothorax');
    expect(next.map(m => m.content)).toEqual(['3.3 cm nodule', 'Recorded.', 'no effusion or pneumothorax']);
    expect(chat[2].content).toBe('no effusion');
  });

  it('never touches a bot bubble with the same text, and adds a bubble when the old one is not shown', () => {
    const next = reviseUserBubble(chat, { previous: 'Recorded.' }, 'right upper lobe');
    expect(next).toHaveLength(4);
    expect(next[1]).toEqual({ content: 'Recorded.', sender: 'bot' });
    expect(next[3]).toEqual({ content: 'right upper lobe', sender: 'user' });
  });

  it('matches the turn id, so the same words said twice revise the right bubble', () => {
    const spoken = [
      { content: 'no effusion', sender: 'user', turnId: 1 },
      { content: 'Recorded.', sender: 'bot' },
      { content: 'no effusion', sender: 'user', turnId: 2 },
      { content: 'no effusion', sender: 'user' },
    ];
    const next = reviseUserBubble(spoken, { turnId: 1, previous: 'no effusion' }, 'no effusion or pneumothorax');
    expect(next.map(m => m.content)).toEqual(['no effusion or pneumothorax', 'Recorded.', 'no effusion', 'no effusion']);
    expect(next[0]).toEqual({ content: 'no effusion or pneumothorax', sender: 'user', turnId: 1 });
  });

  it('a bubble with another turn id is never matched by text; an unknown turn adds a bubble', () => {
    const spoken = [{ content: 'no effusion', sender: 'user', turnId: 2 }];
    const next = reviseUserBubble(spoken, { turnId: 1, previous: 'no effusion' }, 'no effusion or pneumothorax');
    expect(next).toEqual([spoken[0], { content: 'no effusion or pneumothorax', sender: 'user', turnId: 1 }]);
  });

  it('userMessageOf reads both payloads', () => {
    expect(userMessageOf('typed')).toEqual({ text: 'typed' });
    expect(userMessageOf({ text: 'spoken', turnId: 3 })).toEqual({ text: 'spoken', turnId: 3 });
    expect(userMessageOf(null)).toEqual({ text: '' });
  });
});
