import type { ReplayFixture } from '../replay-types';

/**
 * A three-step session against a made-up notes window: focus the note, type a
 * line, press Save. Written by hand for the replay demo (not captured from a
 * live run), so it contains nothing from a real screen.
 */
export const NOTES_THREE_STEP_FIXTURE: ReplayFixture = {
  id: 'notes-three-step',
  title: 'Save a note (three steps)',
  task: 'Write "Ship the replay demo" in the note and save it.',
  synthetic: true,
  desktop: {
    width: 800,
    height: 500,
    windowTitle: 'Notes',
    cursor: [640, 400],
    focusedId: null,
    elements: [
      { id: 'note-body', kind: 'input', label: 'Note', rect: [64, 120, 672, 48] },
      {
        id: 'save-button',
        kind: 'button',
        label: 'Save',
        rect: [64, 200, 120, 44],
        commitsInputId: 'note-body',
      },
    ],
    values: { 'note-body': '' },
    committed: {},
  },
  steps: [
    {
      id: 'focus-note',
      title: 'Click the note field',
      note: 'The Notes window is open and the note is empty. I will click the note field first.',
      action: { action: 'left_click', coordinate: [300, 144] },
    },
    {
      id: 'type-note',
      title: 'Type the note',
      note: 'The field is focused. Typing the line now.',
      action: { action: 'type', text: 'Ship the replay demo' },
    },
    {
      id: 'press-save',
      title: 'Press Save',
      note: 'The text is in. Pressing Save to finish.',
      action: { action: 'left_click', coordinate: [124, 222] },
    },
  ],
};
