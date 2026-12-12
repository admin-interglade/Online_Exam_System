import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { LineChart } from './LineChart';

const POINTS = [
  { key: 'a', label: '1 Oct', value: 40, detail: '1 Oct 2026, 10:00 am' },
  { key: 'b', label: '8 Oct', value: 100, detail: '8 Oct 2026, 10:00 am' },
  { key: 'c', label: '15 Oct', value: 0 },
];
const percent = (value: number) => `${String(value)}%`;

function renderChart(points = POINTS) {
  render(<LineChart title="Scores" points={points} valueLabel="Score" formatValue={percent} />);
}

describe('LineChart', () => {
  it('draws one named, focusable point per value, in the order given', () => {
    renderChart();
    const points = screen.getAllByRole('img');
    expect(points).toHaveLength(3);
    expect(points[0]).toHaveAccessibleName('1 Oct 2026, 10:00 am: 40%');
    expect(points[2]).toHaveAccessibleName('15 Oct: 0%');
    for (const point of points) expect(point).toHaveAttribute('tabindex', '0');
  });

  it('shows the value of a point on hover and click, and clears it on leave', async () => {
    const user = userEvent.setup();
    renderChart();
    const readout = () => screen.getByText(/Select a point|: \d+%/, { selector: '[aria-live]' });
    expect(readout()).toHaveTextContent('Select a point to see its value');
    const [first, second] = screen.getAllByRole('img');
    await user.hover(first as Element);
    expect(readout()).toHaveTextContent('1 Oct 2026, 10:00 am: 40%');
    await user.unhover(first as Element);
    expect(readout()).toHaveTextContent('Select a point to see its value');
    await user.click(second as Element);
    expect(readout()).toHaveTextContent('8 Oct 2026, 10:00 am: 100%');
  });

  it('carries the same values as a table, in the same order, that anyone can open', async () => {
    const user = userEvent.setup();
    renderChart();
    const table = screen.getByRole('table', { name: 'Scores' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      '1 Oct 2026, 10:00 am40%',
      '8 Oct 2026, 10:00 am100%',
      '15 Oct0%',
    ]);
    const toggle = screen.getByRole('button', { name: 'Show data table' });
    await user.click(toggle);
    expect(toggle).toHaveTextContent('Hide data table');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('keeps a value outside the scale on the chart and draws a single point', () => {
    renderChart([{ key: 'only', label: 'Today', value: 250 }]);
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(screen.getByRole('img')).toHaveAccessibleName('Today: 250%');
  });
});
