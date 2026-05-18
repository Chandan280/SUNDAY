import { render, screen } from '@testing-library/react';
import App from './App';

jest.mock('./component/Navbar/blob', () => () => <div data-testid="plasma-orb" />);

test('renders SUNDAY shell', () => {
  render(<App />);
  expect(screen.getByText(/SUNDAY/i)).toBeInTheDocument();
  expect(screen.getByTestId('plasma-orb')).toBeInTheDocument();
});
