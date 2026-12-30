/**
 * A page's bottom bar publishes its height so the fixed helpers (WhatsApp
 * button, toasts, banners) can sit above it instead of on it.
 */
import { render } from '@testing-library/react';
import { BOTTOM_BAR_VAR, useBottomBarSpace } from '@/lib/bottom-bar';

function Bar() {
  const ref = useBottomBarSpace<HTMLDivElement>();
  return <div ref={ref} data-testid="bar" />;
}

const root = () => document.documentElement.style.getPropertyValue(BOTTOM_BAR_VAR);

/** jsdom has no layout: give the bar a height by hand. */
function withHeight(height: number) {
  return jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height);
}

afterEach(() => {
  jest.restoreAllMocks();
  document.documentElement.style.removeProperty(BOTTOM_BAR_VAR);
});

describe('useBottomBarSpace', () => {
  it('publishes the bar height on <html> and removes it when the bar goes away', () => {
    withHeight(72);
    const { unmount } = render(<Bar />);
    expect(root()).toBe('72px');
    unmount();
    expect(root()).toBe('');
  });

  it('publishes nothing while the bar is hidden (0 height at a wider breakpoint)', () => {
    withHeight(0);
    render(<Bar />);
    expect(root()).toBe('');
  });

  it('follows the bar when its height changes', () => {
    const callbacks: Array<() => void> = [];
    const original = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    class Observer {
      constructor(cb: () => void) {
        callbacks.push(cb);
      }
      observe() {}
      disconnect() {}
    }
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = Observer;
    try {
      const height = withHeight(60);
      render(<Bar />);
      expect(root()).toBe('60px');
      height.mockReturnValue(96); // the price wrapped onto a second line
      callbacks.forEach((cb) => cb());
      expect(root()).toBe('96px');
      height.mockReturnValue(0); // hidden at lg
      callbacks.forEach((cb) => cb());
      expect(root()).toBe('');
    } finally {
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = original;
    }
  });
});
