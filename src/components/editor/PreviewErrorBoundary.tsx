import React from "react";

interface Props {
  children: React.ReactNode;
  documentKey: string;
  onEdit: () => void;
}

/** Keep one malformed preview from taking down the rest of the workspace. */
export class PreviewErrorBoundary extends React.Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("[OpenOnyx] Note preview failed", error.stack || error.message);
  }

  componentDidUpdate(previous: Props) {
    if (previous.documentKey !== this.props.documentKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="m-6 rounded-md border border-[var(--border-medium)] bg-[var(--bg-secondary)] p-4 text-[var(--text-primary)]">
        <p>Could not render this note. You can open it in Edit view.</p>
        <button type="button" className="mt-2 rounded border border-[var(--border-medium)] px-3 py-1" onClick={this.props.onEdit}>Open Edit view</button>
      </div>
    );
  }
}
