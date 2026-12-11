import { Component, type ReactNode } from 'react';
import { clearPref } from '../../prefs';

export default class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  reload = () => {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('cache:'))
      .forEach((k) => localStorage.removeItem(k));

    (['queue', 'current', 'at'] as const).forEach(clearPref);

    location.reload();
  };

  override render() {
    if (!this.state.failed) return this.props.children;

    return (
      <div role="alert">
        Something went wrong.{' '}
        <button type="button" onClick={this.reload}>
          Reload
        </button>
      </div>
    );
  }
}
