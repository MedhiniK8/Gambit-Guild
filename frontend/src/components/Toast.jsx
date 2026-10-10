export default function Toast({ message, tone = 'error' }) { return message ? <div className={`toast toast-${tone}`} role="alert">{message}</div> : null; }
