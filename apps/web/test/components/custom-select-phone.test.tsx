/**
 * CustomSelect is shared by customer pages (home search, explore filters) and
 * by admin and vendor screens. The 44px rows and trigger are for customer
 * pages on a phone only, so they must use the `cphone:` variant and nothing
 * that would also resize the staff screens.
 */
import { render, screen, fireEvent } from '@testing-library/react';
import CustomSelect from '@/components/custom-select';

const OPTIONS = [
  { value: 'boats', label: 'Boats', group: 'Sea' },
  { value: 'jetski', label: 'Jet ski', group: 'Sea' },
  { value: 'camps', label: 'Camps' },
];

function open(props: Partial<React.ComponentProps<typeof CustomSelect>> = {}) {
  const onChange = jest.fn();
  render(<CustomSelect options={OPTIONS} value="" onChange={onChange} placeholder="All categories" {...props} />);
  const trigger = screen.getByRole('button', { name: /All categories/ });
  fireEvent.click(trigger);
  return { onChange, trigger };
}

/** No size class that would also apply on a staff screen or on desktop. */
const onlyCustomerPhoneSize = (el: Element) => {
  const classes = el.className.split(/\s+/);
  expect(classes).toContain('cphone:min-h-11');
  expect(classes).not.toContain('min-h-11');
  expect(classes).not.toContain('max-sm:min-h-11');
};

describe('CustomSelect on a customer phone', () => {
  it('trigger: 44px through cphone only, padding as before', () => {
    const { trigger } = open();
    onlyCustomerPhoneSize(trigger);
    expect(trigger.className).toMatch(/px-3 py-2\.5/);
  });

  it('rows: the placeholder row and every option are 44px through cphone only', () => {
    open();
    const rows = screen.getAllByRole('button').filter((b) => /Boats|Jet ski|Camps/.test(b.textContent ?? ''));
    expect(rows).toHaveLength(3);
    rows.forEach(onlyCustomerPhoneSize);
    // The first "All categories" is the trigger, the second the clear row in the list.
    const clearRow = screen.getAllByRole('button', { name: /All categories/ })[1];
    onlyCustomerPhoneSize(clearRow);
    for (const row of [...rows, clearRow]) expect(row.className).toMatch(/px-4 py-2\.5/);
  });

  it('group heading: no wide letter spacing in Arabic, through cphone only', () => {
    open();
    const heading = screen.getByText('Sea');
    const classes = heading.className.split(/\s+/);
    expect(classes).toContain('tracking-widest');
    expect(classes).toContain('cphone:rtl:tracking-normal');
    expect(classes).not.toContain('rtl:tracking-normal');
  });

  it('choosing still reports the value', () => {
    const { onChange } = open();
    fireEvent.click(screen.getByText('Jet ski'));
    expect(onChange).toHaveBeenCalledWith('jetski');
  });
});
