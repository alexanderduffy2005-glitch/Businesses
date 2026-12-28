// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Recording } from './Recording';

describe('a recording', () => {
  it('asks for a fresh link when the old one has stopped working, and carries on from the same place', () => {
    const { container } = render(<Recording callId="c1" />);
    const a = container.querySelector('audio')!;
    expect(a.getAttribute('src')).toBe('/api/recordings/c1');
    const load = vi.spyOn(a, 'load').mockImplementation(() => {});
    const play = vi.spyOn(a, 'play').mockResolvedValue();
    Object.defineProperty(a, 'paused', { value: false });
    a.currentTime = 95;
    fireEvent.error(a);
    expect(load).toHaveBeenCalledTimes(1);
    a.currentTime = 0;
    fireEvent.loadedMetadata(a);
    expect(a.currentTime).toBe(95);
    expect(play).toHaveBeenCalledTimes(1);
    fireEvent.error(a); // failed straight away again: it is not the link
    expect(load).toHaveBeenCalledTimes(1);
  });
});
