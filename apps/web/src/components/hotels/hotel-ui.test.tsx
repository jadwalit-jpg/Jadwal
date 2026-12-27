/**
 * Shared parts of the hotel editor: the floating save bar, a field with its
 * label, the yes/no window and the star rating.
 *
 * - The save bar is placed by the page around it. On the admin side the page
 *   may read right to left while the editor reads left to right.
 * - While the cookie banner is open, the bar sits above it.
 * - A field's label, hint and error are tied to it for screen readers.
 * - The yes/no window closes on Escape and starts on Cancel.
 */
import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CookieConsentProvider, useCookieConsent } from '@/context/cookie-consent';
import type { EditorMode } from './hotel-form';
import { Btn, Confirm, Field, HotelProvider, SaveBar, Stars, type HotelCtx } from './hotel-ui';

/** Stands in for the translator: prints the key, and the values when there are any. */
const tt = (key: string, options?: Record<string, unknown>) => (options && Object.keys(options).length ? `${key} ${JSON.stringify(options)}` : key);
const inEditor = (mode: EditorMode, children: React.ReactNode) => (
  <HotelProvider value={{ mode, tt } as unknown as HotelCtx}>{children}</HotelProvider>
);

afterEach(() => {
  document.documentElement.removeAttribute('dir');
  localStorage.clear();
});

describe('SaveBar', () => {
  const bar = (mode: EditorMode) =>
    render(
      inEditor(
        mode,
        <SaveBar note="You have unsaved changes">
          <Btn>Save</Btn>
        </SaveBar>,
      ),
    );
  /** The fixed box, and the row of buttons inside it. */
  const parts = () => {
    const row = screen.getByRole('button', { name: 'Save' }).parentElement as HTMLElement;
    return { row, fixed: row.parentElement as HTMLElement };
  };

  it('on a right-to-left admin page: is placed by the page, and reads left to right inside', () => {
    document.documentElement.dir = 'rtl';
    bar('admin');
    const { fixed, row } = parts();
    // "end-4" of a right-to-left box is the left side: away from the sidebar, which is on the right.
    expect(fixed).toHaveAttribute('dir', 'rtl');
    expect(fixed.className).toContain('fixed');
    expect(fixed.className).toContain('end-4');
    expect(row).toHaveAttribute('dir', 'ltr');
  });

  it('on a left-to-right admin page: both read left to right', () => {
    document.documentElement.dir = 'ltr';
    bar('admin');
    const { fixed, row } = parts();
    expect(fixed).toHaveAttribute('dir', 'ltr');
    expect(row).toHaveAttribute('dir', 'ltr');
  });

  it('on the vendor side: follows the page and sets no direction of its own inside', () => {
    document.documentElement.dir = 'rtl';
    bar('vendor');
    const { fixed, row } = parts();
    expect(fixed).toHaveAttribute('dir', 'rtl');
    expect(row).not.toHaveAttribute('dir');
  });

  it('sits higher than the toasts in the corner and has no lift while no banner is open', () => {
    bar('vendor');
    const { fixed } = parts();
    expect(fixed.className).toContain('bottom-[max(5rem,env(safe-area-inset-bottom))]');
    expect(fixed.style.bottom).toBe('');
  });

  it('shows why saving has to wait in place of the note, on every screen size', () => {
    render(
      inEditor(
        'vendor',
        <SaveBar note="You have unsaved changes" wait="Wait until the photos are uploaded.">
          <Btn>Save</Btn>
        </SaveBar>,
      ),
    );
    const wait = screen.getByRole('status');
    expect(wait).toHaveTextContent('Wait until the photos are uploaded.');
    expect(wait.className).not.toContain('max-sm:hidden');
    expect(screen.queryByText('You have unsaved changes')).not.toBeInTheDocument();
  });

  describe('with the cookie banner', () => {
    /** The banner as the site draws it: a dialog that is also a live region, 16 px above the bottom. */
    function Banner({ height }: { height: number }) {
      const { bannerOpen, accept } = useCookieConsent();
      if (!bannerOpen) return null;
      return (
        <div
          role="dialog"
          aria-live="polite"
          style={{ position: 'fixed', bottom: 16 }}
          ref={(el) => {
            // jsdom does no layout, so the height is given by hand.
            if (el) Object.defineProperty(el, 'offsetHeight', { value: height, configurable: true });
          }}
        >
          <button type="button" onClick={accept}>
            Accept
          </button>
        </div>
      );
    }
    const page = (banner: React.ReactNode) =>
      render(
        <CookieConsentProvider>
          {banner}
          {inEditor(
            'vendor',
            <SaveBar>
              <Btn>Save</Btn>
            </SaveBar>,
          )}
        </CookieConsentProvider>,
      );

    it('sits above the banner while it is open, and comes down when the visitor has answered', async () => {
      page(<Banner height={191} />);
      // 191 px of banner + 16 px under it + 12 px of air.
      await waitFor(() => expect(parts().fixed.style.bottom).toBe('219px'));
      fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
      await waitFor(() => expect(parts().fixed.style.bottom).toBe(''));
    });

    it('assumes a tall banner when it cannot find it on the page', async () => {
      page(null);
      await waitFor(() => expect(parts().fixed.style.bottom).toBe('236px'));
    });

    it('has no lift for a visitor who answered before', async () => {
      localStorage.setItem('jadwal_cookie_consent', 'declined');
      page(<Banner height={191} />);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(parts().fixed.style.bottom).toBe('');
    });
  });
});

describe('Field', () => {
  it('names the group by its label and describes it by the hint and the error', () => {
    render(
      inEditor(
        'vendor',
        <Field label="Extra bed price" hint="Per bed per night." error={['price']} required>
          <input />
        </Field>,
      ),
    );
    const field = screen.getByRole('group', { name: 'Extra bed price *' });
    expect(field).toHaveAccessibleDescription('Per bed per night. form.price');
    expect(field).toHaveAttribute('data-invalid');
  });

  it('has no description when there is no hint and no error', () => {
    render(
      inEditor(
        'vendor',
        <Field label="City">
          <input />
        </Field>,
      ),
    );
    const field = screen.getByRole('group', { name: 'City' });
    expect(field).not.toHaveAttribute('aria-describedby');
    expect(field).not.toHaveAttribute('data-invalid');
  });

  it('gives two fields on one page their own ids', () => {
    render(
      inEditor(
        'vendor',
        <>
          <Field label="Check-in" hint="From this time.">
            <input />
          </Field>
          <Field label="Check-out" hint="Until this time.">
            <input />
          </Field>
        </>,
      ),
    );
    expect(screen.getByRole('group', { name: 'Check-in' })).toHaveAccessibleDescription('From this time.');
    expect(screen.getByRole('group', { name: 'Check-out' })).toHaveAccessibleDescription('Until this time.');
  });
});

describe('Confirm', () => {
  function Question({ reason, reasonMax }: { reason?: boolean; reasonMax?: number }) {
    const [answer, setAnswer] = useState('open');
    if (answer !== 'open') return <p>{answer}</p>;
    return inEditor(
      'admin',
      <Confirm
        title="Take this hotel offline?"
        yes="Take offline"
        reason={reason}
        reasonMax={reasonMax}
        onYes={(text) => setAnswer(`yes: ${text}`)}
        onClose={() => setAnswer('closed')}
      />,
    );
  }

  it('starts on Cancel, so Enter does not confirm by accident', () => {
    render(<Question />);
    expect(screen.getByRole('button', { name: 'cancel' })).toHaveFocus();
  });

  it('closes on Escape, wherever the focus is', () => {
    render(<Question />);
    screen.getByRole('button', { name: 'Take offline' }).focus();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.getByText('closed')).toBeInTheDocument();
  });

  it('ignores other keys', () => {
    render(<Question />);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByRole('dialog', { name: 'Take this hotel offline?' })).toBeInTheDocument();
  });

  it('with a reason box: starts in the box, needs a reason, and closes on Escape too', () => {
    render(<Question reason />);
    const box = screen.getByRole('textbox');
    expect(box).toHaveFocus();
    expect(box).toHaveAttribute('maxlength', '500');
    expect(screen.getByRole('button', { name: 'Take offline' })).toBeDisabled();
    fireEvent.change(box, { target: { value: ' The photos are missing. ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Take offline' }));
    expect(screen.getByText('yes: The photos are missing.')).toBeInTheDocument();
  });

  it('takes the longest reason it is told', () => {
    render(<Question reason reasonMax={300} />);
    expect(screen.getByRole('textbox')).toHaveAttribute('maxlength', '300');
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(screen.getByText('closed')).toBeInTheDocument();
  });
});

describe('Stars', () => {
  it('read only: one picture that says the rating with its number', () => {
    render(<Stars value={4} label="Star rating" />);
    expect(screen.getByRole('img', { name: 'Star rating: 4' })).toBeInTheDocument();
  });

  it('read only without a rating: nothing', () => {
    const { container } = render(<Stars value={null} label="Star rating" />);
    expect(container).toBeEmptyDOMElement();
  });
});
