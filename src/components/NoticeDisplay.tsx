import { CloseIcon } from "./CloseIcon";
import { InfoIcon } from "./InfoIcon";
import { LockIcon } from "./LockIcon";
import "./NoticeDisplay.css";

export interface NoticeDisplayProps {
  message: string;
  /** Placed at the right end of the line; wraps to its own line when narrow. */
  action?: React.ReactNode;
  /**
   * The mark before the message and its color: the lock in yellow for a PDF
   * waiting for its password, the "i" in blue for any other notice. Defaults
   * to the lock.
   */
  icon?: "lock" | "info";
  /** When set, shows a dismiss button matching ErrorDisplay's close control. */
  onDismiss?: () => void;
  dismissLabel?: string;
}

/**
 * Band for a state that is not an error: a PDF that opens once its password
 * is entered, or a notice informing the user (design §10.1, §10.3).
 */
export function NoticeDisplay({
  message,
  action,
  icon = "lock",
  onDismiss,
  dismissLabel,
}: NoticeDisplayProps) {
  return (
    <div
      role="status"
      className={`notice-display${icon === "info" ? " is-info" : ""}`}
    >
      {icon === "lock" ? (
        <LockIcon size={18} className="notice-display-icon" />
      ) : (
        <InfoIcon size={16} className="notice-display-icon" />
      )}
      <div className="notice-display-body">
        <span className="notice-display-message">{message}</span>
        {action !== undefined && (
          <div className="notice-display-action">{action}</div>
        )}
      </div>
      {onDismiss !== undefined && (
        <button
          type="button"
          className="icon-btn notice-display-dismiss"
          onClick={onDismiss}
          aria-label={dismissLabel}
        >
          <CloseIcon size={14} />
        </button>
      )}
    </div>
  );
}
