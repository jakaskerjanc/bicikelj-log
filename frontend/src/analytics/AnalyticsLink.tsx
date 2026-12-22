import { Icon } from '../controls/Icon';

/** The way to the Analytics page, beside the About button. Round on phones, labelled on desktop. */
export function AnalyticsLink() {
  return (
    <a className="analytics-link" href="#analytics" aria-label="Analytics" title="Analytics">
      <Icon name="chart" />
      <span>Analytics</span>
    </a>
  );
}
