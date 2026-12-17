/**
 * The question "leave without saving?" of the hotel editor (useLeaveGuard),
 * run against the browser history that jsdom keeps.
 *
 * Every test starts with two pages in the history: the hotel list, then the
 * editor. "Back" is the browser's Back button.
 *
 * - With nothing unsaved the hook asks nothing and adds nothing to the history.
 * - With unsaved changes it keeps ONE extra entry with the same address.
 *   Back then lands on the editor's own entry and the user is asked:
 *   "stay" steps forward again, "leave" goes back to the list.
 * - After a save, one Back press leaves the editor. No press does nothing.
 * - The language switch and Sign out send `jadwal:before-leave` first and stop
 *   when the hook cancels it.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useLeaveGuard } from './hotel-editor';

jest.mock('next/dynamic', () => ({ // The prices tab is not part of this test.
  __esModule: true,
  default: () => () => null,
}));

const QUESTION = 'You have changes that are not saved. Leave without saving?';
const LIST = '/admin/hotels';
const EDITOR = '/admin/hotels/hotel-1';

let confirm: jest.SpyInstance;
/** The user's answer to the question: true = leave, false = stay. */
const answer = (leave: boolean) => confirm.mockReturnValue(leave);
const guard = (dirty: boolean) => renderHook(({ dirty: d }) => useLeaveGuard(d, QUESTION), { initialProps: { dirty } });
const onExtraEntry = () => !!(window.history.state as { hotelLeaveGuard?: boolean } | null)?.hotelLeaveGuard;
const path = () => window.location.pathname;
/** Sends the event the sidebars send before a language switch or a sign out. True = go on. */
const mayLeave = () => window.dispatchEvent(new Event('jadwal:before-leave', { cancelable: true }));

beforeEach(() => {
  // A new entry also drops whatever an earlier test left ahead of it.
  window.history.pushState({ page: 'list' }, '', LIST);
  window.history.pushState({ page: 'editor' }, '', EDITOR);
  confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('nothing unsaved', () => {
  it('adds nothing to the history and asks nothing', () => {
    const entries = window.history.length;
    guard(false);
    expect(window.history.length).toBe(entries);
    expect(onExtraEntry()).toBe(false);
    expect(mayLeave()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('lets the page be closed or reloaded', () => {
    guard(false);
    const closing = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(false);
  });

  it('Back goes to the list as always', async () => {
    guard(false);
    window.history.back();
    await waitFor(() => expect(path()).toBe(LIST));
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('unsaved changes', () => {
  it('keeps one extra entry with the same address, however often the form changes', () => {
    const entries = window.history.length;
    const { rerender } = guard(false);
    rerender({ dirty: true });
    expect(window.history.length).toBe(entries + 1);
    expect(onExtraEntry()).toBe(true);
    expect(path()).toBe(EDITOR);

    // Saved, changed again, saved, changed again.
    for (const dirty of [false, true, false, true]) rerender({ dirty });
    expect(window.history.length).toBe(entries + 1);
  });

  it('language switch or sign out: "stay" stops it, "leave" lets it go on', () => {
    guard(true);
    answer(false);
    expect(mayLeave()).toBe(false);
    expect(confirm).toHaveBeenCalledWith(QUESTION);
    answer(true);
    expect(mayLeave()).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('asks in the words it was last given', () => {
    const { rerender } = renderHook(({ question }) => useLeaveGuard(true, question), { initialProps: { question: QUESTION } });
    rerender({ question: 'لديك تغييرات لم تُحفظ. هل تريد المغادرة دون حفظ؟' });
    answer(false);
    mayLeave();
    expect(confirm).toHaveBeenLastCalledWith('لديك تغييرات لم تُحفظ. هل تريد المغادرة دون حفظ؟');
  });

  it('closing or reloading the page: the browser asks', () => {
    guard(true);
    const closing = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
  });

  it('Back, then "stay": still in the editor, on the extra entry again, and the next Back asks again', async () => {
    guard(true);
    answer(false);
    window.history.back();
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    // The hook stepped forward again. It did not add an entry.
    await waitFor(() => expect(onExtraEntry()).toBe(true));
    expect(path()).toBe(EDITOR);

    window.history.back();
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onExtraEntry()).toBe(true));
    expect(path()).toBe(EDITOR);
  });

  it('Back, then "leave": goes to the list with one press and one question', async () => {
    guard(true);
    answer(true);
    window.history.back();
    await waitFor(() => expect(path()).toBe(LIST));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(QUESTION);
  });

  it('"stay" first and "leave" on the second try', async () => {
    guard(true);
    answer(false);
    window.history.back();
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onExtraEntry()).toBe(true));

    answer(true);
    window.history.back();
    await waitFor(() => expect(path()).toBe(LIST));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('does not ask a second time when "leave" unloads the page', async () => {
    guard(true);
    answer(true);
    window.history.back();
    await waitFor(() => expect(path()).toBe(LIST));
    const closing = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(false);
  });
});

describe('"leave" with no page to go back to', () => {
  it('stays open and, a moment later, guards the changes again', async () => {
    guard(true);
    answer(true);
    window.history.back();
    // From here on Back leads nowhere, as in a tab that was opened on the editor.
    jest.spyOn(window.history, 'back').mockImplementation(() => undefined);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(path()).toBe(EDITOR);

    const closing = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(closing()).toBe(false);
    await waitFor(() => expect(closing()).toBe(true), { timeout: 3000 });
    answer(false);
    expect(mayLeave()).toBe(false);
  });
});

describe('after a save', () => {
  it('one Back press leaves the editor, with no question', async () => {
    const { rerender } = guard(false);
    rerender({ dirty: true });
    rerender({ dirty: false });
    expect(onExtraEntry()).toBe(true);

    window.history.back();
    await waitFor(() => expect(path()).toBe(LIST));
    expect(confirm).not.toHaveBeenCalled();
  });

  it('an extra entry left by an earlier visit: Back from it goes on to the list', async () => {
    // The editor was left by a link while on its extra entry, and the user came back to it.
    window.history.pushState({ hotelLeaveGuard: true }, '', EDITOR);
    guard(false);
    window.history.back();
    await waitFor(() => expect(path()).toBe(LIST));
    expect(confirm).not.toHaveBeenCalled();
  });

  it('two extra entries of earlier visits are passed in one go', async () => {
    window.history.pushState({ hotelLeaveGuard: true }, '', EDITOR);
    window.history.pushState({ hotelLeaveGuard: true }, '', EDITOR);
    guard(false);
    window.history.back();
    await waitFor(() => expect(path()).toBe(LIST));
  });
});

describe('a link on the page', () => {
  /** A link as the app draws them: its own click handler does the navigation. */
  function page() {
    const followed = jest.fn((event: React.MouseEvent) => event.preventDefault());
    render(
      <a href={LIST} onClick={followed}>
        Back to hotels
      </a>,
    );
    return followed;
  }

  it('"stay" stops the click before the link sees it', () => {
    guard(true);
    const followed = page();
    answer(false);
    fireEvent.click(screen.getByRole('link', { name: 'Back to hotels' }));
    expect(confirm).toHaveBeenCalledWith(QUESTION);
    expect(followed).not.toHaveBeenCalled();
  });

  it('"leave" lets the click through', () => {
    guard(true);
    const followed = page();
    answer(true);
    fireEvent.click(screen.getByRole('link', { name: 'Back to hotels' }));
    expect(followed).toHaveBeenCalledTimes(1);
  });

  it('is not asked about with nothing unsaved', () => {
    guard(false);
    const followed = page();
    fireEvent.click(screen.getByRole('link', { name: 'Back to hotels' }));
    expect(followed).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('a click with Ctrl or Cmd opens a new tab and loses nothing, so it is not asked about', () => {
    guard(true);
    const followed = page();
    fireEvent.click(screen.getByRole('link', { name: 'Back to hotels' }), { ctrlKey: true });
    expect(followed).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('when the editor is closed', () => {
  it('stops listening', () => {
    const { unmount } = guard(true);
    unmount();
    answer(false);
    expect(mayLeave()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });
});
