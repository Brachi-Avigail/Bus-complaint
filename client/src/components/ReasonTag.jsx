import { reasonColors } from '../utils/reasons.js';

/** Complaint reason as a tag in the reason's fixed color. */
export function ReasonTag({ reason }) {
  if (!reason) return null;
  const { color, text } = reasonColors(reason.id);
  return (
    <span className="reason-tag" style={{ '--reason': color, '--reason-text': text }}>
      <i aria-hidden="true" />
      {reason.description}
    </span>
  );
}
