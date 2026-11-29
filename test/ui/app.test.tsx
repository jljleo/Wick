import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { App } from '../../src/renderer/App.tsx';

describe('WALLA placeholder shell', () => {
  test('renders WALLA heading', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'WALLA' })).toBeInTheDocument();
  });
});
