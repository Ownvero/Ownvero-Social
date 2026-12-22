export interface Notice {
  type: 'success' | 'error';
  text: string;
}

export function noticeFromPublish(publish?: { state: string; errors: string[] }): Notice | undefined {
  if (!publish) return undefined;
  if (publish.state === 'failed') {
    return { type: 'error', text: `Could not publish to every channel. ${publish.errors.join(' ')}` };
  }
  if (publish.state === 'in_progress') {
    return {
      type: 'success',
      text: 'Still uploading in the background. Check the post on the calendar in a few minutes.',
    };
  }
  return { type: 'success', text: 'Published.' };
}
