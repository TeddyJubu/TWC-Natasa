/**
 * What a page that can only wait says without JavaScript: its waiting line would wait for ever, so it wears `air-wait`
 * (hidden by `@media (scripting: none)`, twc-app.css) and this stands in its place.
 */
export const NeedsScript = () => <noscript><p className="ui-loading">This page needs JavaScript. Turn it on, then reload.</p></noscript>;
