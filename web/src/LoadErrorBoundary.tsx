import { Component, type ReactNode } from "react";
import { t } from "./i18n";

interface Props { children: ReactNode; reload?: () => void }

/** a page that failed to load (offline, or a deploy removed its code twice in a row) offers a reload, not a blank screen */
export class LoadErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const reload = this.props.reload ?? (() => window.location.reload());
    return (
      <div className="page">
        <p className="muted">{t("ui.loadFailedReload")}</p>
        <button onClick={reload}>{t("ui.reload")}</button>
      </div>
    );
  }
}
